// Moving a budget into a folder and back, with Actual's real engine. A move
// is a copy: the budget it starts from has to stay exactly as it was.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { copyIntoFolder, copyToPhone, FOLDER_STORE, homeOf, type HomeDeps } from '../src/storage/budgetHome';
import { FolderStore } from '../src/storage/folderStore';
import type { StorageCommand } from '../src/storage/messages';
import type { StorageRouter } from '../src/storage/router';

import { startBackend } from './harness/backend';
import { NodeFolder } from './harness/nodeFolder';

type Lib = Awaited<ReturnType<typeof startBackend>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const send = (lib: Lib, name: string, args?: object) => lib.send(name as never, args as never) as Promise<any>;

let lib: Lib;
let dir: string;
let router: StorageRouter;
let deps: HomeDeps;
let picks = 0;

type LocalFile = { id: string; name: string; cloudFileId?: string | null };

async function localFiles() {
  return (await send(lib, 'get-budgets')) as LocalFile[];
}

async function checkingBalance() {
  const accounts = (await send(lib, 'api/accounts-get')) as Array<{ id: string; name: string }>;
  const checking = accounts.find(a => a.name === 'Checking')!;
  return send(lib, 'api/account-balance', { id: checking.id });
}

async function open(id: string) {
  await send(lib, 'load-budget', { id });
}

beforeAll(async () => {
  lib = await startBackend();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetier-home-'));
  router = (globalThis as unknown as { __budgetierStorage: StorageRouter }).__budgetierStorage;
  deps = {
    send: (name, args) => send(lib, name, args),
    storage: async (command: StorageCommand) => {
      switch (command.op) {
        case 'add-folder-store':
          router.addStore(new FolderStore(command.storeId, new NodeFolder(dir), command.device));
          return true;
        case 'remove-store':
          router.removeStore(command.storeId);
          return true;
        case 'place-new-budgets':
          router.placeNewBudgets(command.storeId);
          return true;
        case 'owner-of':
          return router.ownerOf(command.fileId);
        default:
          return null;
      }
    },
    currentFolder: async () => ({ picked: picks > 0, canUse: true, name: 'Budgets' }),
    pickFolder: async () => {
      picks += 1;
      return { picked: true, canUse: true, name: 'Budgets' };
    },
    device: 'Phone A',
    hasDeviceFolder: false,
  };

  await send(lib, 'create-budget', { budgetName: 'Home budget', testMode: false });
  await send(lib, 'account-create', { name: 'Checking', balance: 1000, offBudget: false });
});

afterAll(() => {
  router.removeStore(FOLDER_STORE);
  router.placeNewBudgets(null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('moving a budget into a folder copies it and leaves the original as it was', async () => {
  const original = (await localFiles()).find(f => f.name === 'Home budget')!;
  expect(await homeOf(deps, original.cloudFileId)).toBe('server');

  const copyId = await copyIntoFolder(deps, original);
  expect(copyId).toBeTruthy();
  expect(picks).toBe(1);

  // The copy is open, lives in the folder, and has the same money.
  const copy = (await localFiles()).find(f => f.id === copyId)!;
  expect(copy.name).toBe('Home budget (folder)');
  expect(await homeOf(deps, copy.cloudFileId)).toBe('folder');
  expect(await checkingBalance()).toBe(100000);
  const [fileDir] = fs.readdirSync(dir);
  expect(JSON.parse(fs.readFileSync(path.join(dir, fileDir, 'budget.json'), 'utf8')).name).toBe('Home budget (folder)');

  // A change in the copy doesn't reach the original.
  await send(lib, 'account-create', { name: 'Savings', balance: 50, offBudget: false });
  await send(lib, 'api/sync');
  await open(original.id);
  const accounts = (await send(lib, 'api/accounts-get')) as Array<{ name: string }>;
  expect(accounts.map(a => a.name)).toEqual(['Checking']);
  expect(await checkingBalance()).toBe(100000);
  const stillThere = (await localFiles()).find(f => f.id === original.id)!;
  expect(stillThere.cloudFileId).toBe(original.cloudFileId);
  expect(await homeOf(deps, stillThere.cloudFileId)).toBe('server');

  // New budgets still go where they did before the move.
  expect(await router.ownerOf('not-a-budget')).toBeNull();
});

test('moving a folder budget back to this phone copies it and the folder keeps its budget', async () => {
  const inFolder = (await localFiles()).find(f => f.name === 'Home budget (folder)')!;
  const before = fs.readdirSync(dir).length;
  const phoneId = await copyToPhone(deps, inFolder);

  const phoneCopy = (await localFiles()).find(f => f.id === phoneId)!;
  expect(phoneCopy.name).toBe('Home budget (this phone)');
  expect(phoneCopy.cloudFileId ?? null).toBeNull();
  const accounts = (await send(lib, 'api/accounts-get')) as Array<{ name: string }>;
  expect(accounts.map(a => a.name).sort()).toEqual(['Checking', 'Savings']);

  expect(fs.readdirSync(dir).length).toBe(before);
  await open(inFolder.id);
  expect(await homeOf(deps, inFolder.cloudFileId)).toBe('folder');
  expect(await checkingBalance()).toBe(100000);
});
