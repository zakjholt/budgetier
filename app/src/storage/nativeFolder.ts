// The phone's folder plugin (FolderPlugin on Android and iPhone): the one
// folder the person picked for budget files, kept across restarts.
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

type FolderPlugin = {
  pick(): Promise<PickedFolder>;
  current(): Promise<PickedFolder>;
  forget(): Promise<void>;
  list(args: { dir: string }): Promise<{ entries: FolderEntry[] }>;
  listDirs(args: { dir: string }): Promise<{ entries: string[] }>;
  read(args: { path: string }): Promise<{ found: boolean; data?: string }>;
  write(args: { path: string; data: string }): Promise<void>;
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

/** The picked folder's files, through the plugin. */
export const nativeFolder: Folder = {
  async list(dir) {
    return (await Native.list({ dir })).entries;
  },
  async listDirs(dir) {
    return (await Native.listDirs({ dir })).entries;
  },
  async read(path) {
    const res = await Native.read({ path });
    return res.found && res.data != null ? fromBase64(res.data) : null;
  },
  async write(path, data) {
    await Native.write({ path, data: toBase64(data) });
  },
};
