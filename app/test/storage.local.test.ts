// Someone with no Actual server who keeps budgets in a folder: the engine
// signs in to Budgetier's own address, and every sync call stays in the
// folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ensureEngineCanSync, FOLDER_STORE, homeOf, startInFolder, type HomeDeps } from '../src/storage/budgetHome';
import { FolderStore } from '../src/storage/folderStore';
import type { StorageCommand } from '../src/storage/messages';
import { LOCAL_SERVER_URL, type StorageRouter } from '../src/storage/router';

import { startBackend } from './harness/backend';
import { NodeFolder } from './harness/nodeFolder';

type Lib = Awaited<ReturnType<typeof startBackend>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const send = (lib: Lib, name: string, args?: object) => lib.send(name as never, args as never) as Promise<any>;

let lib: Lib;
let dir: string;
let router: StorageRouter;
let deps: HomeDeps;

beforeAll(async () => {
  lib = await startBackend();
  await send(lib, 'subscribe-sign-out');
  await send(lib, 'set-server-url', { url: null, validate: false });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetier-local-'));
  router = (globalThis as unknown as { __budgetierStorage: StorageRouter }).__budgetierStorage;
  deps = {
    send: (name, args) => send(lib, name, args),
    storage: async (command: StorageCommand) => {
      if (command.op === 'add-folder-store') router.addStore(new FolderStore(command.storeId, new NodeFolder(dir), command.device));
      if (command.op === 'place-new-budgets') router.placeNewBudgets(command.storeId);
      if (command.op === 'owner-of') return router.ownerOf(command.fileId);
      return true;
    },
    currentFolder: async () => ({ picked: false }),
    pickFolder: async () => ({ picked: true, canUse: true, name: 'Budgets' }),
    device: 'Phone A',
  };
});

afterAll(() => {
  router.removeStore(FOLDER_STORE);
  router.placeNewBudgets(null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('starting in a folder signs the engine in to this app, not a server', async () => {
  expect(await startInFolder(deps)).toMatchObject({ picked: true });
  expect(await send(lib, 'get-server-url')).toBe(LOCAL_SERVER_URL);
  const user = await send(lib, 'subscribe-get-user');
  expect(user?.offline).toBeFalsy();
  // Running it again changes nothing.
  expect(await ensureEngineCanSync(deps)).toBe('local');
});

test('a new budget is saved to the folder and syncs there', async () => {
  await send(lib, 'create-budget', { budgetName: 'Folder only', testMode: false });
  await send(lib, 'account-create', { name: 'Wallet', balance: 20, offBudget: false });
  await send(lib, 'upload-budget');
  await send(lib, 'api/sync');

  const files = (await send(lib, 'get-remote-files')) as Array<{ name: string; fileId: string }>;
  const remote = files.find(f => f.name === 'Folder only')!;
  expect(remote).toBeTruthy();
  expect(await homeOf(deps, remote.fileId)).toBe('folder');

  const [fileDir] = fs.readdirSync(dir);
  const record = JSON.parse(fs.readFileSync(path.join(dir, fileDir, 'budget.json'), 'utf8'));
  expect(record.name).toBe('Folder only');
  expect(fs.readdirSync(path.join(dir, fileDir, 'changes', record.groupId))).toEqual(['Phone-A']);
});
