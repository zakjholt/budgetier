// Two phones sharing one budget through a folder, with no Actual server
// holding it: phone A is Actual's engine in this process, going through the
// storage router as it does in the app; phone B is desktop Actual's engine
// in another process (harness/desktop-peer.cjs), reaching its own folder
// store through a small local address. Both stores share one folder on disk,
// as two phones share an iCloud Drive folder. The Actual server only signs
// the devices in.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import * as monthUtils from '@actual-app/core/shared/months';

import { FolderStore } from '../src/storage/folderStore';
import { handleSyncCall } from '../src/storage/localServer';
import { StorageRouter, syncEndpointOf } from '../src/storage/router';

import { SERVER_PASSWORD, SERVER_URL, startBackend } from './harness/backend';
import { NodeFolder } from './harness/nodeFolder';
import { desktop } from './harness/peer';

type Lib = Awaited<ReturnType<typeof startBackend>>;
const send = (lib: Lib, name: string, args?: object) => lib.send(name as never, args as never) as Promise<any>;

let lib: Lib;
let dir: string;
let router: StorageRouter;
let phoneB: http.Server;
let phoneBURL: string;
let groupId: string;
let checking: string;
let food: { id: string; name: string };
const month = monthUtils.currentMonth();

/** Phone B's store behind a local address; other calls go to the real server. */
function serve(store: FolderStore) {
  return new Promise<http.Server>(resolve => {
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = new Uint8Array(Buffer.concat(chunks));
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const url = `http://local${req.url}`;
      const endpoint = syncEndpointOf(url);
      let response: Response;
      if (endpoint) {
        response = await handleSyncCall(store, endpoint, { method: req.method ?? 'GET', headers, body });
      } else {
        headers.delete('host');
        headers.delete('content-length');
        response = await fetch(`${SERVER_URL}${req.url}`, {
          method: req.method,
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.from(body),
        });
      }
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** A request to the real server that doesn't go through the router. */
function direct(method: string, pathname: string, headers: Record<string, string>, body?: string) {
  return new Promise<string>((resolve, reject) => {
    const req = http.request(
      `${SERVER_URL}${pathname}`,
      { method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) } },
      res => {
        let text = '';
        res.on('data', chunk => (text += chunk));
        res.on('end', () => resolve(text));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

async function balance(id: string) {
  return send(lib, 'api/account-balance', { id });
}

async function budgeted(categoryId: string) {
  const m = await send(lib, 'api/budget-month', { month });
  for (const g of m.categoryGroups) for (const c of g.categories) if (c.id === categoryId) return c.budgeted;
  return null;
}

beforeAll(async () => {
  lib = await startBackend();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetier-folder-'));
  router = (globalThis as unknown as { __budgetierStorage: StorageRouter }).__budgetierStorage;
  router.addStore(new FolderStore('folder', new NodeFolder(dir), 'Phone A'));
  router.placeNewBudgets('folder');

  phoneB = await serve(new FolderStore('folder', new NodeFolder(dir), 'Phone B'));
  phoneBURL = `http://127.0.0.1:${(phoneB.address() as AddressInfo).port}`;

  await send(lib, 'create-budget', { budgetName: 'Folder budget', testMode: false });
  checking = await send(lib, 'account-create', { name: 'Checking', balance: 1000, offBudget: false });
  const categories = (await send(lib, 'api/categories-get', { grouped: false })) as Array<{ id: string; name: string; is_income?: boolean }>;
  food = categories.find(c => !c.is_income)!;
  await send(lib, 'upload-budget');
  const files = (await send(lib, 'get-remote-files')) as Array<{ name: string; groupId: string; fileId: string }>;
  groupId = files.find(f => f.name === 'Folder budget')!.groupId;
});

afterAll(async () => {
  router.removeStore('folder');
  await new Promise(r => phoneB.close(r));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a new budget is kept in the folder, not on the server', async () => {
  const [fileDir] = fs.readdirSync(dir);
  const record = JSON.parse(fs.readFileSync(path.join(dir, fileDir, 'budget.json'), 'utf8'));
  expect(record).toMatchObject({ name: 'Folder budget', groupId, syncVersion: 2 });
  expect(fs.readdirSync(path.join(dir, fileDir, 'snapshots')).length).toBeGreaterThan(0);

  // Asked directly, around the router, the server has never heard of it.
  const login = JSON.parse(await direct('POST', '/account/login', {}, JSON.stringify({ password: SERVER_PASSWORD })));
  const list = JSON.parse(await direct('GET', '/sync/list-user-files', { 'X-ACTUAL-TOKEN': login.data.token }));
  expect(list.status).toBe('ok');
  expect(list.data.some((f: { fileId: string }) => f.fileId === record.fileId)).toBe(false);
});

test('a second phone opens the budget from the folder and its changes come back', async () => {
  const peer = await desktop(groupId, {
    serverURL: phoneBURL,
    write: { account: 'Checking', amount: -2500, payee: 'Grocer', category: food.name, budget: 30000 },
  });
  expect(peer.accounts).toEqual([{ name: 'Checking', balance: 97500 }]);

  await send(lib, 'api/sync');
  expect(await balance(checking)).toBe(97500);
  expect(await budgeted(food.id)).toBe(30000);
});

test('changes made on the first phone reach a phone that opens the budget fresh', async () => {
  await send(lib, 'api/budget-set-amount', { month, categoryId: food.id, amount: 45000 });
  await send(lib, 'api/sync');
  const peer = await desktop(groupId, { serverURL: phoneBURL });
  expect(peer.categories.find(c => c.name === food.name)?.budgeted).toBe(45000);
  expect(peer.accounts).toEqual([{ name: 'Checking', balance: 97500 }]);

  // Each phone wrote its changes in its own folder.
  const [fileDir] = fs.readdirSync(dir);
  expect(fs.readdirSync(path.join(dir, fileDir, 'changes', groupId)).sort()).toEqual(['Phone-A', 'Phone-B']);
});

test('an encrypted folder budget works without a server keeping the key', async () => {
  await send(lib, 'key-make', { password: 'folder-secret' });
  const files = (await send(lib, 'get-remote-files')) as Array<{ name: string; groupId: string; encryptKeyId: string | null }>;
  const file = files.find(f => f.name === 'Folder budget')!;
  expect(file.encryptKeyId).toBeTruthy();
  expect(file.groupId).not.toBe(groupId);

  const [fileDir] = fs.readdirSync(dir);
  const record = JSON.parse(fs.readFileSync(path.join(dir, fileDir, 'budget.json'), 'utf8'));
  expect(record.encryptSalt).toBeTruthy();

  const peer = await desktop(file.groupId, {
    serverURL: phoneBURL,
    e2ePassword: 'folder-secret',
    write: { account: 'Checking', amount: -1000, payee: 'Cafe', category: food.name, budget: 45000 },
  });
  expect(peer.accounts).toEqual([{ name: 'Checking', balance: 96500 }]);

  await send(lib, 'api/sync');
  expect(await balance(checking)).toBe(96500);

  // What the folder holds can't be read without the password.
  const changes = path.join(dir, fileDir, 'changes', file.groupId, 'Phone-B');
  const [first] = fs.readdirSync(changes);
  expect(fs.readFileSync(path.join(changes, first)).includes(Buffer.from('Cafe'))).toBe(false);
});
