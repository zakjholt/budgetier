// Where a budget lives, and moving a budget between homes:
// - device: a file in the app's own folder on this phone (no picking);
// - folder: a file in a folder the person picked, such as iCloud Drive;
// - drive: a file in a Budgetier folder in their Google Drive;
// - server: their Actual server;
// - phone: only in the app's browser storage (the web app, or a phone
//   budget from before the app's own folder, until it is saved there).
// A move is always a copy: the budget it starts from stays exactly as it
// was, so nothing is lost and the person can go back to it.
import type { StorageCommand } from './messages';
import type { PickedFolder } from './nativeFolder';
import { DEVICE_STORE_ID, isActualServer, LOCAL_SERVER_URL } from './router';

export type BudgetHome = 'phone' | 'device' | 'server' | 'folder' | 'drive';

export const FOLDER_STORE = 'folder';
export const DEVICE_STORE = DEVICE_STORE_ID;
export const DRIVE_STORE = 'drive';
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
  /** Google Drive, where this build has a Google sign-in set up. */
  drive?: DriveDeps;
};

export type DriveDeps = {
  /** Whether a Google account is connected for Drive (no network call). */
  connected(): boolean;
  /** Asks the person to sign in to Google; false if they cancel. */
  connect(): Promise<boolean>;
};

type ChosenStore = typeof FOLDER_STORE | typeof DRIVE_STORE;

/** Where they chose to keep new budgets, if not on this device: a folder or Google Drive. */
export function newBudgetsGoTo(): ChosenStore | null {
  try {
    const v = localStorage.getItem(NEW_BUDGETS_KEY);
    return v === FOLDER_STORE || v === DRIVE_STORE ? v : null;
  } catch {
    return null;
  }
}

/** Whether new budgets go into the picked folder (set when someone starts in one). */
export const newBudgetsInFolder = () => newBudgetsGoTo() === FOLDER_STORE;

function rememberNewBudgets(storeId: ChosenStore | null) {
  try {
    if (storeId) localStorage.setItem(NEW_BUDGETS_KEY, storeId);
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
  let storeId: string | null = newBudgetsGoTo();
  if (!storeId && deps.hasDeviceFolder) {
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
  const drive = deps.drive?.connected() ?? false;
  if (drive) await deps.storage({ op: 'add-folder-store', storeId: DRIVE_STORE, folder: 'drive', device: deps.device });
  const chosen = newBudgetsGoTo();
  if ((chosen === FOLDER_STORE && folder.picked && folder.canUse !== false) || (chosen === DRIVE_STORE && drive)) {
    await deps.storage({ op: 'place-new-budgets', storeId: chosen });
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
  if (owner === DRIVE_STORE) return 'drive';
  const url = (await deps.send('get-server-url')) as string | null;
  return isActualServer(url) ? 'server' : 'phone';
}

const PLACE_LABEL = / \((?:folder|Google Drive|this phone|this device|server)\)$/;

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

/** Signs in to Google Drive if needed and adds it as a store. False if they cancel. */
export async function connectDrive(deps: HomeDeps): Promise<boolean> {
  if (!deps.drive) throw new Error('Google Drive isn’t set up in this build.');
  if (!deps.drive.connected() && !(await deps.drive.connect())) return false;
  await deps.storage({ op: 'add-folder-store', storeId: DRIVE_STORE, folder: 'drive', device: deps.device });
  return true;
}

/** Duplicates a budget into the store `storeId`, opens the copy and uploads it there. */
async function copyInto(deps: HomeDeps, storeId: string, budget: { id: string; name: string }, label: string) {
  await ensureEngineCanSync(deps);
  const newName = await copyName(deps, budget.name, label);
  await deps.storage({ op: 'place-new-budgets', storeId });
  try {
    const newId = (await deps.send('duplicate-budget', { id: budget.id, newName, cloudSync: false, open: 'copy' })) as string;
    await uploadOpen(deps);
    return newId;
  } finally {
    await settlePlacement(deps);
  }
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
  return copyInto(deps, FOLDER_STORE, budget, label);
}

/** Copies a budget into Google Drive and opens the copy. The budget it came from stays as it was. */
export async function copyIntoDrive(
  deps: HomeDeps,
  budget: { id: string; name: string },
  { label = 'Google Drive' } = {},
): Promise<string | null> {
  if (!(await connectDrive(deps))) return null;
  return copyInto(deps, DRIVE_STORE, budget, label);
}

/**
 * Copies a budget to this phone, and opens the copy: into the app's own
 * folder on the phone apps, or the browser's storage on the web. The budget
 * it was copied from stays as it was.
 */
export async function copyToPhone(deps: HomeDeps, budget: { id: string; name: string }, { label = 'this phone' } = {}) {
  if (!deps.hasDeviceFolder) {
    const newName = await copyName(deps, budget.name, label);
    return (await deps.send('duplicate-budget', { id: budget.id, newName, cloudSync: false, open: 'copy' })) as string;
  }
  return copyInto(deps, DEVICE_STORE, budget, label);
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
  rememberNewBudgets(null);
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
  rememberNewBudgets(FOLDER_STORE);
  await deps.storage({ op: 'place-new-budgets', storeId: FOLDER_STORE });
  return folder;
}

/** Starts keeping budgets in Google Drive. False if they cancel the sign-in. */
export async function startInDrive(deps: HomeDeps) {
  if (!(await connectDrive(deps))) return false;
  await ensureEngineCanSync(deps);
  rememberNewBudgets(DRIVE_STORE);
  await deps.storage({ op: 'place-new-budgets', storeId: DRIVE_STORE });
  return true;
}

/** Makes the budgets in Google Drive show in the budget list. False if they cancel the sign-in. */
export async function openFromDrive(deps: HomeDeps) {
  if (!(await connectDrive(deps))) return false;
  await ensureEngineCanSync(deps);
  return true;
}

/** Makes the folder's budgets show in the budget list, to open on this phone. */
export async function openFromFolder(deps: HomeDeps) {
  const folder = await connectFolder(deps);
  if (!folder) return null;
  await ensureEngineCanSync(deps);
  return folder;
}
