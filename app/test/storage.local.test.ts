// The phone apps with no Actual server: budgets are files in the app's own
// folder (or one the person picks), and the engine signs in to Budgetier's
// own address, so every sync call stays in the folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  copyIntoDrive,
  DEVICE_STORE,
  DRIVE_STORE,
  ensureEngineCanSync,
  FOLDER_STORE,
  homeOf,
  keepOnDevice,
  startInFolder,
  startOnDevice,
  startStorage,
  type HomeDeps,
} from '../src/storage/budgetHome';
import { DriveFolder } from '../src/storage/driveFolder';
import { FolderStore } from '../src/storage/folderStore';
import type { StorageCommand } from '../src/storage/messages';
import { LOCAL_SERVER_URL, type StorageRouter } from '../src/storage/router';

import { startBackend } from './harness/backend';
import { FakeDrive } from './harness/fakeDrive';
import { NodeFolder } from './harness/nodeFolder';

type Lib = Awaited<ReturnType<typeof startBackend>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const send = (lib: Lib, name: string, args?: object) => lib.send(name as never, args as never) as Promise<any>;

let lib: Lib;
let deviceDir: string;
let pickedDir: string;
let router: StorageRouter;
let deps: HomeDeps;
let picked = false;
let driveOn = false;
const drive = new FakeDrive();

function recordIn(dir: string, name: string) {
  for (const fileDir of fs.readdirSync(dir)) {
    const file = path.join(dir, fileDir, 'budget.json');
    if (!fs.existsSync(file)) continue;
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (record.name === name) return record;
  }
  return null;
}

async function budgetNamed(name: string) {
  const files = (await send(lib, 'get-budgets')) as Array<{ id: string; name: string; cloudFileId?: string | null }>;
  return files.find(f => f.name === name)!;
}

beforeAll(async () => {
  lib = await startBackend();
  await send(lib, 'subscribe-sign-out');
  await send(lib, 'set-server-url', { url: null, validate: false });
  deviceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetier-device-'));
  pickedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetier-picked-'));
  router = (globalThis as unknown as { __budgetierStorage: StorageRouter }).__budgetierStorage;
  deps = {
    send: (name, args) => send(lib, name, args),
    storage: async (command: StorageCommand) => {
      if (command.op === 'add-folder-store') {
        const folder =
          command.folder === 'drive'
            ? new DriveFolder(async () => drive.validToken, { fetch: drive.fetch, api: 'https://drive.example' })
            : new NodeFolder(command.folder === 'device' ? deviceDir : pickedDir);
        router.addStore(new FolderStore(command.storeId, folder, command.device));
      }
      if (command.op === 'place-new-budgets') router.placeNewBudgets(command.storeId);
      if (command.op === 'owner-of') return router.ownerOf(command.fileId);
      return true;
    },
    currentFolder: async () => (picked ? { picked: true, canUse: true, name: 'Budgets' } : { picked: false }),
    pickFolder: async () => {
      picked = true;
      return { picked: true, canUse: true, name: 'Budgets' };
    },
    device: 'Phone A',
    hasDeviceFolder: true,
    drive: {
      connected: () => driveOn,
      connect: async () => (driveOn = true),
    },
  };
});

afterAll(() => {
  router.removeStore(DEVICE_STORE);
  router.removeStore(FOLDER_STORE);
  router.removeStore(DRIVE_STORE);
  router.placeNewBudgets(null);
  localStorage.clear();
  fs.rmSync(deviceDir, { recursive: true, force: true });
  fs.rmSync(pickedDir, { recursive: true, force: true });
});

test('a budget from before the app had its own folder is saved there, unchanged, when it opens', async () => {
  // As on a phone today: a budget only in the app's storage, no server.
  await send(lib, 'create-budget', { budgetName: 'Old phone budget', testMode: false });
  const wallet = await send(lib, 'account-create', { name: 'Wallet', balance: 20, offBudget: false });
  const before = await budgetNamed('Old phone budget');
  expect(before.cloudFileId ?? null).toBeNull();

  await startStorage(deps);
  expect(await keepOnDevice(deps, { cloudFileId: null })).toBe(true);

  // The same budget, with the same name and money, now synced to the folder.
  const after = await budgetNamed('Old phone budget');
  expect(after.id).toBe(before.id);
  expect(after.name).toBe('Old phone budget');
  expect(after.cloudFileId).toBeTruthy();
  expect(await homeOf(deps, after.cloudFileId)).toBe('device');
  expect(await send(lib, 'api/account-balance', { id: wallet })).toBe(2000);
  expect(await send(lib, 'get-server-url')).toBe(LOCAL_SERVER_URL);
  const record = recordIn(deviceDir, 'Old phone budget');
  expect(record).toBeTruthy();
  expect(fs.readdirSync(path.join(deviceDir, record.fileId, 'snapshots')).length).toBeGreaterThan(0);

  // Opening it again changes nothing.
  expect(await keepOnDevice(deps, { cloudFileId: after.cloudFileId })).toBe(false);
});

test('starting on this device signs the engine in to this app and finds budgets already there', async () => {
  expect(await startOnDevice(deps)).toEqual({ existing: true });
  expect(await send(lib, 'get-server-url')).toBe(LOCAL_SERVER_URL);
  const user = await send(lib, 'subscribe-get-user');
  expect(user?.offline).toBeFalsy();
  expect(await ensureEngineCanSync(deps)).toBe('local');
});

test('a new budget on this device is saved to the app\'s folder and syncs there', async () => {
  await send(lib, 'create-budget', { budgetName: 'New on device', testMode: false });
  await send(lib, 'account-create', { name: 'Cash', balance: 5, offBudget: false });
  await send(lib, 'api/sync');
  const record = recordIn(deviceDir, 'New on device');
  expect(record).toBeTruthy();
  expect(fs.readdirSync(path.join(deviceDir, record.fileId, 'changes', record.groupId))).toEqual(['Phone-A']);
  expect(recordIn(pickedDir, 'New on device')).toBeNull();
});

test('after a restart, a budget made before any budget opens is still saved to the app\'s folder', async () => {
  // As when the app starts: its own folder is added, but nothing has said
  // where new budgets go yet.
  router.placeNewBudgets(null);
  await send(lib, 'create-budget', { budgetName: 'Made after restart', testMode: false });
  const made = (await send(lib, 'get-budgets')).find((f: { name: string }) => f.name === 'Made after restart');
  expect(made.cloudFileId).toBeTruthy();
  expect(recordIn(deviceDir, 'Made after restart')).toBeTruthy();
  await send(lib, 'api/sync');
});

test('after picking a folder, new budgets go to that folder instead', async () => {
  expect(await startInFolder(deps)).toMatchObject({ picked: true });
  await send(lib, 'create-budget', { budgetName: 'In my folder', testMode: false });
  await send(lib, 'upload-budget');
  expect(recordIn(pickedDir, 'In my folder')).toBeTruthy();
  expect(recordIn(deviceDir, 'In my folder')).toBeNull();
  const files = (await send(lib, 'get-remote-files')) as Array<{ name: string }>;
  expect(files.map(f => f.name).sort()).toEqual(['In my folder', 'Made after restart', 'New on device', 'Old phone budget']);
});

test('copying a budget to Google Drive leaves the one in the folder as it was', async () => {
  const original = (await send(lib, 'get-budgets')).find((f: { name: string }) => f.name === 'In my folder');
  const copyId = await copyIntoDrive(deps, original);
  expect(copyId).toBeTruthy();
  const copy = (await send(lib, 'get-budgets')).find((f: { id: string }) => f.id === copyId);
  expect(copy.name).toBe('In my folder (Google Drive)');
  expect(await homeOf(deps, copy.cloudFileId)).toBe('drive');
  expect(drive.paths().some(p => p.endsWith('/budget.json'))).toBe(true);
  expect(await homeOf(deps, original.cloudFileId)).toBe('folder');
  expect(recordIn(pickedDir, 'In my folder')).toBeTruthy();
  // New budgets still go to the folder they chose.
  expect(localStorage.getItem('budgetier.storage.newBudgets')).toBe('folder');
});
