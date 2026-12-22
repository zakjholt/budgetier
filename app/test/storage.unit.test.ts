// The storage layer without the engine: the router, and the folder store
// answering Actual's sync calls the way Actual's server does.
import {
  create,
  fromBinary,
  merkle,
  MessageEnvelopeSchema,
  SyncRequestSchema,
  SyncResponseSchema,
  Timestamp,
  toBinary,
} from '@actual-app/crdt';
import type { MessageEnvelope } from '@actual-app/crdt';

import { MemoryFolder } from '../src/storage/folder';
import { FolderStore } from '../src/storage/folderStore';
import { LOCAL_SERVER_URL, StorageRouter, syncEndpointOf } from '../src/storage/router';

const SERVER = 'http://server.example/sync';
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

const ts = (offsetMs: number, node: string, counter = 0) =>
  new Timestamp(NOW + offsetMs, counter, node).toString();
const env = (timestamp: string, text = timestamp): MessageEnvelope =>
  create(MessageEnvelopeSchema, { timestamp, isEncrypted: false, content: new TextEncoder().encode(text) });

function setup() {
  const folder = new MemoryFolder();
  const base = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
    new Response(JSON.stringify({ status: 'ok', data: [{ fileId: 'on-server', groupId: 'g', name: 'Server budget' }] }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  const routerA = new StorageRouter(base);
  const storeA = new FolderStore('folder', folder, 'Phone A', () => NOW);
  routerA.addStore(storeA);
  const routerB = new StorageRouter(base);
  routerB.addStore(new FolderStore('folder', folder, 'Phone B', () => NOW));
  return { folder, base, routerA, routerB, storeA };
}

async function upload(router: StorageRouter, fileId: string, opts: { groupId?: string; bytes?: number[] } = {}) {
  const res = await router.fetch(`${SERVER}/upload-user-file`, {
    method: 'POST',
    headers: {
      'X-ACTUAL-FILE-ID': fileId,
      'X-ACTUAL-NAME': encodeURIComponent('Household budget'),
      'X-ACTUAL-FORMAT': '2',
      ...(opts.groupId ? { 'X-ACTUAL-GROUP-ID': opts.groupId } : {}),
    },
    body: new Uint8Array(opts.bytes ?? [1, 2, 3]),
  });
  return { status: res.status, body: await res.text() };
}

async function sync(router: StorageRouter, fileId: string, groupId: string, since: string, messages: MessageEnvelope[]) {
  const body = toBinary(SyncRequestSchema, create(SyncRequestSchema, { fileId, groupId, since, messages }));
  const res = await router.fetch(`${SERVER}/sync`, { method: 'POST', body });
  if (res.status !== 200) return { status: res.status, error: await res.text() } as const;
  const decoded = fromBinary(SyncResponseSchema, new Uint8Array(await res.arrayBuffer()));
  return {
    status: 200,
    timestamps: decoded.messages.map(m => m.timestamp),
    merkle: JSON.parse(decoded.merkle) as merkle.TrieNode,
  } as const;
}

async function newBudget(router: StorageRouter) {
  router.placeNewBudgets('folder');
  const res = await upload(router, 'budget-1');
  expect(res.status).toBe(200);
  return JSON.parse(res.body).groupId as string;
}

describe('router', () => {
  test('recognises Actual sync calls only', () => {
    expect(syncEndpointOf('http://x/sync/sync')).toBe('sync');
    expect(syncEndpointOf('http://x/base/sync/upload-user-file')).toBe('upload-user-file');
    expect(syncEndpointOf('http://x/account/login')).toBeNull();
    expect(syncEndpointOf('http://x/simplefin/accounts')).toBeNull();
    expect(syncEndpointOf('http://x/sync/unknown')).toBeNull();
  });

  test('with no stores, sends every request on with the very same arguments', async () => {
    const base = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response('ok'));
    const router = new StorageRouter(base);
    const init = { method: 'POST', body: new Uint8Array([9]) };
    await router.fetch(`${SERVER}/sync`, init);
    await router.fetch('http://server.example/simplefin/accounts', undefined);
    expect(base.mock.calls[0][0]).toBe(`${SERVER}/sync`);
    expect(base.mock.calls[0][1]).toBe(init);
    expect(base.mock.calls[1][0]).toBe('http://server.example/simplefin/accounts');
  });

  test('sends a server budget to the server, untouched, even with a folder added', async () => {
    const { routerA, base } = setup();
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"fileId":"on-server"}' };
    await routerA.fetch(`${SERVER}/user-get-key`, init);
    expect(base).toHaveBeenCalledWith(`${SERVER}/user-get-key`, init);
  });

  test('lists the server budgets and the folder budgets together', async () => {
    const { routerA } = setup();
    await newBudget(routerA);
    const res = await routerA.fetch(`${SERVER}/list-user-files`);
    const names = (await res.json()).data.map((f: { name: string }) => f.name);
    expect(names).toEqual(['Server budget', 'Household budget']);
  });

  test('answers the local address itself and never sends it out', async () => {
    const { routerA, base } = setup();
    const res = await routerA.fetch(`${LOCAL_SERVER_URL}/sync/list-user-files`);
    expect((await res.json()).data).toEqual([]);
    const login = await routerA.fetch(`${LOCAL_SERVER_URL}/account/login`, { method: 'POST', body: '{}' });
    expect(login.status).toBe(200);
    expect((await login.json()).data.token).toBeTruthy();
    const other = await routerA.fetch(`${LOCAL_SERVER_URL}/simplefin/accounts`);
    expect(other.status).toBe(404);
    expect(base).not.toHaveBeenCalled();
  });
});

describe('folder store', () => {
  test('keeps a new budget as a file with its own sync group', async () => {
    const { routerA, folder } = setup();
    const groupId = await newBudget(routerA);
    expect(groupId).toMatch(/^[a-zA-Z0-9_-]+$/);
    const record = JSON.parse(new TextDecoder().decode(folder.files.get('budget-1/budget.json')!));
    expect(record).toMatchObject({ fileId: 'budget-1', name: 'Household budget', groupId, syncVersion: 2 });

    const info = await routerA.fetch(`${SERVER}/get-user-file-info`, { headers: { 'X-ACTUAL-FILE-ID': 'budget-1' } });
    expect((await info.json()).data).toMatchObject({ fileId: 'budget-1', groupId, deleted: 0, encryptMeta: null });
    const file = await routerA.fetch(`${SERVER}/download-user-file`, { headers: { 'X-ACTUAL-FILE-ID': 'budget-1' } });
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  test('two devices get each other\'s changes and never their own', async () => {
    const { routerA, routerB, folder } = setup();
    const groupId = await newBudget(routerA);
    const start = ts(-60_000, '000000000000000A');

    const a = [env(ts(1, '000000000000000A')), env(ts(2, '000000000000000A'))];
    const first = await sync(routerA, 'budget-1', groupId, start, a);
    expect(first.status).toBe(200);
    if (first.status !== 200) return;
    expect(first.timestamps).toEqual([]);

    const b = [env(ts(3, '000000000000000B'))];
    const second = await sync(routerB, 'budget-1', groupId, start, b);
    if (second.status !== 200) throw new Error(second.error);
    expect(second.timestamps).toEqual(a.map(m => m.timestamp));

    const third = await sync(routerA, 'budget-1', groupId, start, []);
    if (third.status !== 200) throw new Error(third.error);
    expect(third.timestamps).toEqual([...a, ...b].map(m => m.timestamp));
    // Both devices now agree on everything in the folder.
    const fourth = await sync(routerB, 'budget-1', groupId, start, []);
    if (fourth.status !== 200) throw new Error(fourth.error);
    expect(fourth.merkle.hash).toBe(third.merkle.hash);

    // Each device wrote only in its own folder.
    const changeFiles = [...folder.files.keys()].filter(p => p.includes('/changes/'));
    expect(changeFiles.some(p => p.includes(`/changes/${groupId}/Phone-A/`))).toBe(true);
    expect(changeFiles.some(p => p.includes(`/changes/${groupId}/Phone-B/`))).toBe(true);
    expect(changeFiles).toHaveLength(2);
  });

  test('a late file from another device still counts once it arrives', async () => {
    const { routerA, folder } = setup();
    const groupId = await newBudget(routerA);
    const before = await sync(routerA, 'budget-1', groupId, ts(10, '000000000000000A'), [env(ts(10, '000000000000000A'))]);
    if (before.status !== 200) throw new Error(before.error);

    // An older edit from phone B, copied in by iCloud after A synced, half
    // written first.
    const late = toBinary(
      SyncResponseSchema,
      create(SyncResponseSchema, { messages: [env(ts(5, '000000000000000B'))], merkle: '' }),
    );
    const path = `budget-1/changes/${groupId}/Phone-B/000000000000001-0000.msgs`;
    folder.files.set(path, late.slice(0, 5));
    const half = await sync(routerA, 'budget-1', groupId, ts(10, '000000000000000A'), []);
    if (half.status !== 200) throw new Error(half.error);
    expect(half.merkle.hash).toBe(before.merkle.hash);

    folder.files.set(path, late);
    const after = await sync(routerA, 'budget-1', groupId, ts(10, '000000000000000A'), []);
    if (after.status !== 200) throw new Error(after.error);
    // The tree changed, so the engine asks again from where it differs...
    expect(after.merkle.hash).not.toBe(before.merkle.hash);
    const from = merkle.diff(after.merkle, before.merkle)!;
    const again = await sync(routerA, 'budget-1', groupId, new Timestamp(from, 0, '0').toString(), []);
    if (again.status !== 200) throw new Error(again.error);
    // ...and gets the late edit.
    expect(again.timestamps).toContain(ts(5, '000000000000000B'));
  });

  test('turns away changes from a clock far ahead, like the server', async () => {
    const { routerA } = setup();
    const groupId = await newBudget(routerA);
    const res = await sync(routerA, 'budget-1', groupId, ts(0, 'A'), [env(ts(10 * 60_000, '000000000000000A'))]);
    expect(res).toMatchObject({ status: 400, error: 'clock-drift' });
  });

  test('a reset starts a new group, and old devices are told to download again', async () => {
    const { routerA } = setup();
    const oldGroup = await newBudget(routerA);
    await routerA.fetch(`${SERVER}/reset-user-file`, { method: 'POST', body: JSON.stringify({ fileId: 'budget-1' }) });
    expect(await sync(routerA, 'budget-1', oldGroup, ts(0, 'A'), [])).toMatchObject({ error: 'file-needs-upload' });

    const res = await upload(routerA, 'budget-1', { bytes: [7] });
    const newGroup = JSON.parse(res.body).groupId;
    expect(newGroup).not.toBe(oldGroup);
    expect(await sync(routerA, 'budget-1', oldGroup, ts(0, 'A'), [])).toMatchObject({ error: 'file-has-reset' });
    expect(await upload(routerA, 'budget-1', { groupId: oldGroup })).toMatchObject({ status: 400, body: 'file-has-reset' });
    const file = await routerA.fetch(`${SERVER}/download-user-file`, { headers: { 'X-ACTUAL-FILE-ID': 'budget-1' } });
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([7]);
  });

  test('keeps the encryption salt and test in the folder', async () => {
    const { routerA, routerB } = setup();
    await newBudget(routerA);
    const post = (r: StorageRouter, name: string, body: object) =>
      r.fetch(`${SERVER}/${name}`, { method: 'POST', body: JSON.stringify(body) });
    await post(routerA, 'user-create-key', { fileId: 'budget-1', keyId: 'k1', keySalt: 'salt', testContent: 'test' });
    const res = await post(routerB, 'user-get-key', { fileId: 'budget-1' });
    expect((await res.json()).data).toEqual({ id: 'k1', salt: 'salt', test: 'test' });
  });

  test('renames and deletes like the server', async () => {
    const { routerA, storeA } = setup();
    await newBudget(routerA);
    const post = (name: string, body: object) =>
      routerA.fetch(`${SERVER}/${name}`, { method: 'POST', body: JSON.stringify(body) });
    await post('update-user-filename', { fileId: 'budget-1', name: 'Our money' });
    expect((await storeA.get('budget-1'))?.name).toBe('Our money');
    await post('delete-user-file', { fileId: 'budget-1' });
    expect((await storeA.get('budget-1'))?.deleted).toBe(true);
  });
});
