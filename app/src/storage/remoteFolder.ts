// The worker's side of a picked folder: the engine's worker can't reach the
// phone's native code, so each call goes to the app (bridge.ts), which asks
// the native folder plugin and sends the answer back.
import type { Folder, FolderEntry } from './folder';
import type { FolderCall, FolderOp, FolderReply } from './messages';

type Port = {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
};

let nextId = 1;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const listening = new WeakSet<object>();

function listen(port: Port) {
  if (listening.has(port)) return;
  listening.add(port);
  port.addEventListener('message', event => {
    const msg = event.data as FolderReply;
    if (!msg || msg.type !== '__budgetier-folder-reply') return;
    const entry = waiting.get(msg.id);
    if (!entry) return;
    waiting.delete(msg.id);
    if (msg.error) entry.reject(new Error(msg.error));
    else entry.resolve(msg.result);
  });
}

export class RemoteFolder implements Folder {
  /** `folder` names the picked folder; `prefix` is a sub-folder inside it. */
  constructor(
    private readonly port: Port,
    private readonly folder: string,
    private readonly prefix = '',
  ) {
    listen(port);
  }

  private path(p: string) {
    return this.prefix ? (p ? `${this.prefix}/${p}` : this.prefix) : p;
  }

  private ask<T>(call: FolderOp): Promise<T> {
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      const msg: FolderCall = { type: '__budgetier-folder-call', id, folder: this.folder, call };
      this.port.postMessage(msg);
    });
  }

  list(dir: string) {
    return this.ask<FolderEntry[]>({ op: 'list', dir: this.path(dir) });
  }

  listDirs(dir: string) {
    return this.ask<string[]>({ op: 'listDirs', dir: this.path(dir) });
  }

  read(path: string) {
    return this.ask<Uint8Array | null>({ op: 'read', path: this.path(path) });
  }

  write(path: string, data: Uint8Array) {
    return this.ask<void>({ op: 'write', path: this.path(path), data });
  }
}
