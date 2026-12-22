// The app's side of the storage layer: answers the engine worker's folder
// calls with the phone's folder plugin, and sends the worker its storage
// commands (add a folder store, run a folder check).
import type { CheckResult } from './check';
import type { Folder } from './folder';
import type { FolderCall, FolderReply, StorageCommand, StorageReady, StorageReply, StorageRequest } from './messages';
import { driveToken } from './driveAuth';
import { DriveFolder } from './driveFolder';
import { deviceFolder, nativeFolder } from './nativeFolder';

type Port = {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
};

/** The folders the worker may ask for, by name. */
const folders = new Map<string, Folder>([
  ['picked', nativeFolder],
  ['device', deviceFolder],
  ['drive', new DriveFolder(driveToken)],
]);

let port: Port | null = null;
let ready = false;
/** Commands sent before the worker's storage layer loaded. */
let queued: StorageRequest[] = [];
let nextId = 1;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

async function answer(call: FolderCall['call'], folder: Folder) {
  switch (call.op) {
    case 'list':
      return folder.list(call.dir);
    case 'listDirs':
      return folder.listDirs(call.dir);
    case 'read':
      return folder.read(call.path);
    case 'write':
      await folder.write(call.path, call.data);
      return null;
  }
}

/** Connects to the engine's worker once, at start-up (platform/preload.ts). */
export function connectStorage(worker: Port, extraFolders?: Map<string, Folder>, { alreadyReady = false } = {}) {
  port = worker;
  ready = alreadyReady;
  if (extraFolders) for (const [name, f] of extraFolders) folders.set(name, f);
  worker.addEventListener('message', event => {
    const msg = event.data as FolderCall | StorageReply | StorageReady;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === '__budgetier-storage-ready') {
      ready = true;
      for (const request of queued) worker.postMessage(request);
      queued = [];
    } else if (msg.type === '__budgetier-folder-call') {
      const folder = folders.get(msg.folder);
      const reply = (r: Omit<FolderReply, 'type' | 'id'>) =>
        worker.postMessage({ type: '__budgetier-folder-reply', id: msg.id, ...r } satisfies FolderReply);
      if (!folder) {
        reply({ error: 'No folder has been picked.' });
        return;
      }
      answer(msg.call, folder).then(
        result => reply({ result }),
        error => reply({ error: error instanceof Error ? error.message : String(error) }),
      );
    } else if (msg.type === '__budgetier-storage-reply') {
      const entry = waiting.get(msg.id);
      if (!entry) return;
      waiting.delete(msg.id);
      if (msg.error) entry.reject(new Error(msg.error));
      else entry.resolve(msg.result);
    }
  });
}

export function storageCommand<T = unknown>(command: StorageCommand): Promise<T> {
  if (!port) return Promise.reject(new Error('The storage layer isn’t running.'));
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    const request: StorageRequest = { type: '__budgetier-storage', id, command };
    if (ready) port!.postMessage(request);
    else queued.push(request);
  });
}

/** Runs the folder check on the picked folder, in the engine's worker. */
export function checkPickedFolder(device: string) {
  return storageCommand<CheckResult>({ op: 'check-folder', folder: 'picked', device });
}
