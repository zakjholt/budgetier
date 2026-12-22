// The phone's folder plugin (FolderPlugin on Android and iPhone): the one
// folder the person picked for budget files, kept across restarts, and the
// app's own folder ("device"), which it uses without asking.
import { Capacitor, registerPlugin } from '@capacitor/core';

import { fromBase64, toBase64 } from './bytes';
import type { Folder, FolderEntry } from './folder';

export type PickedFolder = {
  picked: boolean;
  /** False when the phone no longer lets the app use it: pick it again. */
  canUse?: boolean;
  name?: string;
  cancelled?: boolean;
};

type Where = 'picked' | 'device';

type FolderPlugin = {
  pick(): Promise<PickedFolder>;
  current(): Promise<PickedFolder>;
  forget(): Promise<void>;
  list(args: { dir: string; where: Where }): Promise<{ entries: FolderEntry[] }>;
  listDirs(args: { dir: string; where: Where }): Promise<{ entries: string[] }>;
  read(args: { path: string; where: Where }): Promise<{ found: boolean; data?: string }>;
  write(args: { path: string; data: string; where: Where }): Promise<void>;
};

const Native = registerPlugin<FolderPlugin>('BudgetierFolder');

/** Whether this device can keep a budget in a folder it picks. */
export function canPickFolder() {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('BudgetierFolder');
}

export const pickFolder = () => Native.pick();
export const currentFolder = (): Promise<PickedFolder> =>
  canPickFolder() ? Native.current() : Promise.resolve({ picked: false });
export const forgetFolder = () => Native.forget();

function folderAt(where: Where): Folder {
  return {
    async list(dir) {
      return (await Native.list({ dir, where })).entries;
    },
    async listDirs(dir) {
      return (await Native.listDirs({ dir, where })).entries;
    },
    async read(path) {
      const res = await Native.read({ path, where });
      return res.found && res.data != null ? fromBase64(res.data) : null;
    },
    async write(path, data) {
      await Native.write({ path, data: toBase64(data), where });
    },
  };
}

/** The picked folder's files, through the plugin. */
export const nativeFolder: Folder = folderAt('picked');

/** The app's own folder on this phone, which needs no picking. */
export const deviceFolder: Folder = folderAt('device');
