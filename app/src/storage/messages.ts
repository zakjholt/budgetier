// Messages between the app and the engine's worker for the storage layer.
// Both of Actual's message handlers skip types that start with "__".
import type { FolderEntry } from './folder';

export type FolderOp =
  | { op: 'list'; dir: string }
  | { op: 'listDirs'; dir: string }
  | { op: 'read'; path: string }
  | { op: 'write'; path: string; data: Uint8Array };

/** Worker to app: do this in the picked folder. */
export type FolderCall = { type: '__budgetier-folder-call'; id: number; folder: string; call: FolderOp };

/** App to worker: the answer. */
export type FolderReply = {
  type: '__budgetier-folder-reply';
  id: number;
  result?: FolderEntry[] | string[] | Uint8Array | null;
  error?: string;
};

export type StorageCommand =
  | { op: 'add-folder-store'; storeId: string; folder: string; device: string }
  | { op: 'remove-store'; storeId: string }
  | { op: 'place-new-budgets'; storeId: string | null }
  | { op: 'check-folder'; folder: string; device: string }
  | { op: 'owner-of'; fileId: string };

/** App to worker. */
export type StorageRequest = { type: '__budgetier-storage'; id: number; command: StorageCommand };

/** Worker to app. */
export type StorageReply = { type: '__budgetier-storage-reply'; id: number; result?: unknown; error?: string };

/** Worker to app, once: the storage layer is loaded and takes commands. */
export type StorageReady = { type: '__budgetier-storage-ready' };
