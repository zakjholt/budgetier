// Where a budget lives (this phone only, an Actual server, or a folder), and
// moving a budget between them. A move is always a copy: the budget it
// starts from stays exactly as it was, so nothing is lost and the person
// can go back to it.
import type { StorageCommand } from './messages';
import type { PickedFolder } from './nativeFolder';
import { isActualServer, LOCAL_SERVER_URL } from './router';

export type BudgetHome = 'phone' | 'server' | 'folder';

export const FOLDER_STORE = 'folder';
const NEW_BUDGETS_KEY = 'budgetier.storage.newBudgets';

type Send = (name: string, args?: object) => Promise<unknown>;
type Reply = { error?: { reason?: string } | string } | null | undefined;

export type HomeDeps = {
  send: Send;
  storage: (command: StorageCommand) => Promise<unknown>;
  currentFolder: () => Promise<PickedFolder>;
  pickFolder: () => Promise<PickedFolder>;
  device: string;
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
 * At start-up: if a folder was picked and the phone still lets the app use
 * it, its budgets are reachable again. Runs before the engine first syncs.
 */
export async function reconnectFolder(deps: HomeDeps) {
  const folder = await deps.currentFolder().catch(() => ({ picked: false }) as PickedFolder);
  if (!folder.picked || folder.canUse === false) return folder;
  await deps.storage({ op: 'add-folder-store', storeId: FOLDER_STORE, folder: 'picked', device: deps.device });
  if (newBudgetsInFolder()) await deps.storage({ op: 'place-new-budgets', storeId: FOLDER_STORE });
  return folder;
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
  const url = (await deps.send('get-server-url')) as string | null;
  return isActualServer(url) ? 'server' : 'phone';
}

const PLACE_LABEL = / \((?:folder|this phone|server)\)$/;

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
    await deps.storage({ op: 'place-new-budgets', storeId: newBudgetsInFolder() ? FOLDER_STORE : null });
  }
}

/** Copies a folder budget to this phone only, and opens the copy. The folder keeps its budget. */
export async function copyToPhone(deps: HomeDeps, budget: { id: string; name: string }, { label = 'this phone' } = {}) {
  const newName = await copyName(deps, budget.name, label);
  return (await deps.send('duplicate-budget', { id: budget.id, newName, cloudSync: false, open: 'copy' })) as string;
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
    await deps.storage({ op: 'place-new-budgets', storeId: newBudgetsInFolder() ? FOLDER_STORE : null });
  }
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
