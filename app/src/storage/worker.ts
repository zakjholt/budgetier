// Loaded into the engine's web worker before Actual's engine (see
// platform/backend-worker.js), so the engine's fetch goes through the
// storage router. With no Budgetier stores added the router sends every
// request on untouched.
//
// The app adds and removes stores with messages (bridge.ts); a folder
// store's files are read and written by the app, which can reach the
// phone's native folder plugin.
import { checkFolder } from './check';
import { FolderStore } from './folderStore';
import type { StorageReady, StorageReply, StorageRequest } from './messages';
import { RemoteFolder } from './remoteFolder';
import { StorageRouter } from './router';

type WorkerScope = {
  fetch: typeof fetch;
  __budgetierStorage?: StorageRouter;
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
};

const scope = globalThis as unknown as WorkerScope;

async function run(router: StorageRouter, { command }: StorageRequest): Promise<unknown> {
  switch (command.op) {
    case 'add-folder-store':
      router.addStore(new FolderStore(command.storeId, new RemoteFolder(scope, command.folder), command.device));
      return true;
    case 'remove-store':
      router.removeStore(command.storeId);
      return true;
    case 'place-new-budgets':
      router.placeNewBudgets(command.storeId);
      return true;
    case 'check-folder':
      return checkFolder(new RemoteFolder(scope, command.folder), command.device);
    case 'owner-of':
      return router.ownerOf(command.fileId);
  }
}

if (!scope.__budgetierStorage) {
  const router = new StorageRouter(scope.fetch.bind(globalThis));
  scope.fetch = router.fetch as typeof fetch;
  scope.__budgetierStorage = router;

  scope.addEventListener('message', event => {
    const msg = event.data as StorageRequest;
    if (!msg || msg.type !== '__budgetier-storage') return;
    void run(router, msg).then(
      result => scope.postMessage({ type: '__budgetier-storage-reply', id: msg.id, result } satisfies StorageReply),
      error =>
        scope.postMessage({
          type: '__budgetier-storage-reply',
          id: msg.id,
          error: error instanceof Error ? error.message : String(error),
        } satisfies StorageReply),
    );
  });
  scope.postMessage({ type: '__budgetier-storage-ready' } satisfies StorageReady);
}
