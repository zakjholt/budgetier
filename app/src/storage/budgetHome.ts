// Where a budget lives, and moving a budget between homes:
// - device: a file in the app's own folder on this phone (no picking);
// - folder: a file in a folder the person picked, such as iCloud Drive;
// - server: their Actual server;
// - phone: only in the app's browser storage (the web app, or a phone
//   budget from before the app's own folder, until it is saved there).
// A move is always a copy: the budget it starts from stays exactly as it
// was, so nothing is lost and the person can go back to it.
import type { StorageCommand } from './messages';
import type { PickedFolder } from './nativeFolder';
import { isActualServer, LOCAL_SERVER_URL } from './router';

export type BudgetHome = 'phone' | 'device' | 'server' | 'folder';

export const FOLDER_STORE = 'folder';
export const DEVICE_STORE = 'device';
const NEW_BUDGETS_KEY = 'budgetier.storage.newBudgets';

type Send = (name: string, args?: object) => Promise<unknown>;
type Reply = { error?: { reason?: string } | string } | null | undefined;

export type HomeDeps = {
  send: Send;
  storage: (command: StorageCommand) => Promise<unknown>;
  currentFolder: () => Promise<PickedFolder>;
  pickFolder: () => Promise<PickedFolder>;
  device: string;
  /** Whether this phone has the app's own folder (the phone apps, not the web). */
  hasDeviceFolder: boolean;
};

/** Whether new budgets go into the folder (set when someone starts in one). */
export function newBudgetsInFolder(): boolean {
  try {
    return localStorage.getItem(NEW_BUDGETS_KEY) === FOLDER_STORE;
  } catch {
    return false;
  }
}

function rememberNewBudgets(inFolder: boolean) {
  try {
    if (inFolder) localStorage.setItem(NEW_BUDGETS_KEY, FOLDER_STORE);
    else localStorage.removeItem(NEW_BUDGETS_KEY);
  } catch {
    // Only a default; the person can still move a budget later.
  }
}

/**
 * Where the engine's new budgets go: the picked folder if they chose one,
 * otherwise the app's own folder, unless an Actual server holds them.
 */
async function settlePlacement(deps: HomeDeps, { server }: { server?: boolean } = {}) {
  let storeId: string | null = null;
  if (newBudgetsInFolder()) storeId = FOLDER_STORE;
  else if (deps.hasDeviceFolder) {
    const onServer = server ?? isActualServer((await deps.send('get-server-url')) as string | null);
    storeId = onServer ? null : DEVICE_STORE;
  }
  await deps.storage({ op: 'place-new-budgets', storeId });
}

/**
 * At start-up, before the engine first syncs: the app's own folder, and the
 * picked folder if the phone still lets the app use it. New budgets go to
 * the folder until the engine says an Actual server holds them
 * (keepOnDevice runs once it has).
 */
export async function startStorage(deps: HomeDeps) {
  if (deps.hasDeviceFolder) {
    await deps.storage({ op: 'add-folder-store', storeId: DEVICE_STORE, folder: 'device', device: deps.device });
  }
  const folder = await deps.currentFolder().catch(() => ({ picked: false }) as PickedFolder);
  if (folder.picked && folder.canUse !== false) {
    await deps.storage({ op: 'add-folder-store', storeId: FOLDER_STORE, folder: 'picked', device: deps.device });
  }
  if (newBudgetsInFolder() && folder.picked && folder.canUse !== false) {
    await deps.storage({ op: 'place-new-budgets', storeId: FOLDER_STORE });
  }
  return folder;
}

/**
 * Saves the open budget in the app's own folder if it is only in the app's
 * browser storage, which iOS can clear when space is low. The budget stays
 * the same budget, with the same name and everything in it: the app's own
 * folder becomes where it syncs, and keeps a full copy. Runs whenever a
 * budget opens; does nothing for a budget that already has a home.
 * Returns true when it saved one.
 */
export async function keepOnDevice(deps: HomeDeps, budget: { cloudFileId?: string | null }) {
  const url = (await deps.send('get-server-url')) as string | null;
  const server = isActualServer(url);
  if (!deps.hasDeviceFolder || budget.cloudFileId) {
    await settlePlacement(deps, { server });
    return false;
  }
  await ensureEngineCanSync(deps);
  await deps.storage({ op: 'place-new-budgets', storeId: DEVICE_STORE });
  try {
    await uploadOpen(deps);
    return true;
  } finally {
    await settlePlacement(deps, { server });
  }
}

/** Uses the picked folder, asking for one if there is none or access is gone. Null if they cancel. */
export async function connectFolder(deps: HomeDeps, { pickAnother = false } = {}): Promise<PickedFolder | null> {
  let folder = pickAnother ? null : await deps.currentFolder();
  if (!folder?.picked || folder.canUse === false) {
    folder = await deps.pickFolder();
    if (!folder.picked) return null;
  }
  await deps.storage({ op: 'add-folder-store', storeId: FOLDER_STORE, folder: 'picked', device: deps.device });
  return folder;
}

/**
 * The engine only syncs with a server it is signed in to. With no Actual
 * server, that is this app's own (router.ts answers for it).
 */
export async function ensureEngineCanSync(deps: HomeDeps) {
  const url = (await deps.send('get-server-url')) as string | null;
  if (isActualServer(url)) return 'server' as const;
  if (url !== LOCAL_SERVER_URL) {
    const res = (await deps.send('set-server-url', { url: LOCAL_SERVER_URL, validate: false })) as Reply;
    if (res?.error) throw new Error(String(res.error));
  }
  const signedIn = (await deps.send('subscribe-sign-in', { password: 'local', loginMethod: 'password' })) as Reply;
  if (signedIn?.error) throw new Error(String(signedIn.error));
  return 'local' as const;
}

export async function homeOf(deps: HomeDeps, cloudFileId: string | null | undefined): Promise<BudgetHome> {
  if (!cloudFileId) return 'phone';
  const owner = await deps.storage({ op: 'owner-of', fileId: cloudFileId });
  if (owner === FOLDER_STORE) return 'folder';
  if (owner === DEVICE_STORE) return 'device';
  const url = (await deps.send('get-server-url')) as string | null;
  return isActualServer(url) ? 'server' : 'phone';
}

const PLACE_LABEL = / \((?:folder|this phone|this device|server)\)$/;

/** "Rent (folder)" moved to the phone is "Rent (this phone)", not "Rent (folder) (this phone)". */
export function copyNameFor(name: string, where: string) {
  return `${name.replace(PLACE_LABEL, '')} (${where})`;
}

async function copyName(deps: HomeDeps, name: string, where: string) {
  const wanted = copyNameFor(name, where);
  const res = await deps.send('unique-budget-name', { name: wanted });
  return typeof res === 'string' ? res : wanted;
}

/** Sends the open copy up to the store new budgets go to; throws if it didn't. */
async function uploadOpen(deps: HomeDeps) {
  const res = (await deps.send('upload-budget')) as Reply;
  if (res?.error) throw new Error(typeof res.error === 'string' ? res.error : (res.error.reason ?? 'upload-failed'));
}

/**
 * Copies a budget into the folder and opens the copy. The budget it was
 * copied from stays as it was, on this phone or on the server.
 */
export async function copyIntoFolder(
  deps: HomeDeps,
  budget: { id: string; name: string },
  { label = 'folder' } = {},
): Promise<string | null> {
  const folder = await connectFolder(deps);
  if (!folder) return null;
  await ensureEngineCanSync(deps);
  const newName = await copyName(deps, budget.name, label);
  await deps.storage({ op: 'place-new-budgets', storeId: FOLDER_STORE });
  try {
    const newId = (await deps.send('duplicate-budget', { id: budget.id, newName, cloudSync: false, open: 'copy' })) as string;
    await uploadOpen(deps);
    return newId;
  } finally {
    await settlePlacement(deps);
  }
}

/**
 * Copies a budget to this phone, and opens the copy: into the app's own
 * folder on the phone apps, or the browser's storage on the web. The budget
 * it was copied from stays as it was.
 */
export async function copyToPhone(deps: HomeDeps, budget: { id: string; name: string }, { label = 'this phone' } = {}) {
  const newName = await copyName(deps, budget.name, label);
  if (!deps.hasDeviceFolder) {
    return (await deps.send('duplicate-budget', { id: budget.id, newName, cloudSync: false, open: 'copy' })) as string;
  }
  await ensureEngineCanSync(deps);
  await deps.storage({ op: 'place-new-budgets', storeId: DEVICE_STORE });
  try {
    const newId = (await deps.send('duplicate-budget', { id: budget.id, newName, cloudSync: false, open: 'copy' })) as string;
    await uploadOpen(deps);
    return newId;
  } finally {
    await settlePlacement(deps);
  }
}

/** Copies a folder budget to the Actual server, and opens the copy. The folder keeps its budget. */
export async function copyToServer(deps: HomeDeps, budget: { id: string; name: string }, { label = 'server' } = {}) {
  const url = (await deps.send('get-server-url')) as string | null;
  if (!isActualServer(url)) throw new Error('No Actual server is connected.');
  const newName = await copyName(deps, budget.name, label);
  await deps.storage({ op: 'place-new-budgets', storeId: null });
  try {
    const newId = (await deps.send('duplicate-budget', { id: budget.id, newName, cloudSync: false, open: 'copy' })) as string;
    await uploadOpen(deps);
    return newId;
  } finally {
    await settlePlacement(deps);
  }
}

/**
 * Starts with budgets on this device: in the app's own folder on the phone
 * apps (signing the engine in to this app's own address), or the browser's
 * storage on the web. Returns whether the app's folder already holds
 * budgets, as after the app's storage was cleared, so the budget list can
 * show them rather than starting a new one.
 */
export async function startOnDevice(deps: HomeDeps) {
  rememberNewBudgets(false);
  if (!deps.hasDeviceFolder) return { existing: false };
  await deps.storage({ op: 'add-folder-store', storeId: DEVICE_STORE, folder: 'device', device: deps.device });
  await ensureEngineCanSync(deps);
  await deps.storage({ op: 'place-new-budgets', storeId: DEVICE_STORE });
  const files = (await deps.send('get-remote-files')) as Array<{ deleted?: boolean }> | null;
  return { existing: Boolean(files?.some(f => !f.deleted)) };
}

/**
 * Starts keeping budgets in a folder: with no Actual server, signs the
 * engine in to this app's own, and sends new budgets to the folder. Null if
 * they cancel the picker.
 */
export async function startInFolder(deps: HomeDeps) {
  const folder = await connectFolder(deps);
  if (!folder) return null;
  await ensureEngineCanSync(deps);
  rememberNewBudgets(true);
  await deps.storage({ op: 'place-new-budgets', storeId: FOLDER_STORE });
  return folder;
}

/** Makes the folder's budgets show in the budget list, to open on this phone. */
export async function openFromFolder(deps: HomeDeps) {
  const folder = await connectFolder(deps);
  if (!folder) return null;
  await ensureEngineCanSync(deps);
  return folder;
}
