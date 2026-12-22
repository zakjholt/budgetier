// Budgets in Google Drive (driveFolder.ts) against a stand-in for Drive's
// API: the folder calls, Drive's repeated names, signing in again, and two
// phones syncing one budget through it.
import {
  create,
  fromBinary,
  MessageEnvelopeSchema,
  SyncRequestSchema,
  SyncResponseSchema,
  Timestamp,
  toBinary,
} from '@actual-app/crdt';
import type { MessageEnvelope } from '@actual-app/crdt';

import { DriveFolder, DriveSignInNeeded } from '../src/storage/driveFolder';
import { FolderStore } from '../src/storage/folderStore';
import { StorageRouter } from '../src/storage/router';

import { FakeDrive } from './harness/fakeDrive';

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);

function folderOn(drive: FakeDrive, opts: { dirTtl?: number } = {}) {
  const tokens: Array<boolean> = [];
  const folder = new DriveFolder(
    async ({ fresh } = {}) => {
      tokens.push(Boolean(fresh));
      return fresh ? drive.validToken : 'token-1';
    },
    { fetch: drive.fetch, api: 'https://drive.example', retryDelay: 0, ...opts },
  );
  return { folder, tokens };
}

test('writes, reads and lists files in folders, inside one Budgetier folder', async () => {
  const drive = new FakeDrive();
  const { folder } = folderOn(drive);
  expect(await folder.list('')).toEqual([]);
  expect(await folder.read('b1/budget.json')).toBeNull();

  await folder.write('b1/budget.json', bytes('one'));
  await folder.write('b1/changes/g/Phone-A/1.msgs', bytes('m1'));
  await folder.write('b1/changes/g/Phone-A/2.msgs', bytes('m22'));
  await folder.write('b1/budget.json', bytes('two'));

  expect(text(await folder.read('b1/budget.json'))).toBe('two');
  expect(await folder.list('b1')).toEqual([{ name: 'budget.json', size: 3 }]);
  expect(await folder.listDirs('')).toEqual(['b1']);
  expect(await folder.listDirs('b1/changes/g')).toEqual(['Phone-A']);
  expect((await folder.list('b1/changes/g/Phone-A')).map(e => e.name)).toEqual(['1.msgs', '2.msgs']);
  // Rewriting a file changes it in place: Drive holds one copy.
  expect(drive.paths()).toEqual(['b1/budget.json', 'b1/changes/g/Phone-A/1.msgs', 'b1/changes/g/Phone-A/2.msgs']);
});

test('reads every page of a long folder', async () => {
  const drive = new FakeDrive();
  drive.pageSize = 2;
  const { folder } = folderOn(drive);
  for (let i = 0; i < 7; i++) await folder.write(`d/${i}.msgs`, bytes(String(i)));
  expect((await folder.list('d')).map(e => e.name)).toEqual(['0.msgs', '1.msgs', '2.msgs', '3.msgs', '4.msgs', '5.msgs', '6.msgs']);
});

test('two phones that made the same folder at once read both, and write to the older', async () => {
  const drive = new FakeDrive();
  const { folder: a } = folderOn(drive, { dirTtl: 0 });
  await a.write('b1/budget.json', bytes('x'));
  const [b1] = [...drive.files.values()].filter(f => f.name === 'b1');
  // Phone B made its own "changes" folder before it saw phone A's.
  const older = drive.add({ name: 'changes', parents: [b1.id], mimeType: 'application/vnd.google-apps.folder' });
  const newer = drive.add({ name: 'changes', parents: [b1.id], mimeType: 'application/vnd.google-apps.folder' });
  drive.add({ name: 'from-a.msgs', parents: [older.id] }, bytes('a'));
  drive.add({ name: 'from-b.msgs', parents: [newer.id] }, bytes('b'));

  expect(await a.listDirs('b1')).toEqual(['changes']);
  expect((await a.list('b1/changes')).map(e => e.name)).toEqual(['from-a.msgs', 'from-b.msgs']);
  expect(text(await a.read('b1/changes/from-b.msgs'))).toBe('b');

  await a.write('b1/changes/new.msgs', bytes('n'));
  const written = [...drive.files.values()].find(f => f.name === 'new.msgs')!;
  expect(written.parents).toEqual([older.id]);
});

test('a file written twice under one name is read from the newest', async () => {
  const drive = new FakeDrive();
  const { folder } = folderOn(drive);
  await folder.write('b1/budget.json', bytes('first'));
  const [b1] = [...drive.files.values()].filter(f => f.name === 'b1');
  drive.add({ name: 'budget.json', parents: [b1.id] }, bytes('second'));
  expect(text(await folder.read('b1/budget.json'))).toBe('second');
  expect(await folder.list('b1')).toEqual([{ name: 'budget.json', size: 6 }]);
});

test('asks for a new token once when Drive refuses one, then asks the person to sign in', async () => {
  const drive = new FakeDrive();
  drive.validToken = 'token-2';
  const { folder, tokens } = folderOn(drive);
  await folder.write('b1/budget.json', bytes('ok'));
  expect(tokens.slice(0, 2)).toEqual([false, true]);

  drive.validToken = 'token-3';
  const refusing = new DriveFolder(async () => 'token-1', { fetch: drive.fetch, api: 'https://drive.example', retryDelay: 0 });
  await expect(refusing.read('b1/budget.json')).rejects.toBeInstanceOf(DriveSignInNeeded);
});

test('waits and tries again when Drive is busy', async () => {
  const drive = new FakeDrive();
  const { folder } = folderOn(drive);
  drive.busyFor = 2;
  await folder.write('b1/budget.json', bytes('ok'));
  expect(text(await folder.read('b1/budget.json'))).toBe('ok');
});

// --- two phones syncing one budget through Drive ---

const SERVER = 'http://server.example/sync';
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const ts = (offsetMs: number, node: string) => new Timestamp(NOW + offsetMs, 0, node).toString();
const env = (timestamp: string): MessageEnvelope =>
  create(MessageEnvelopeSchema, { timestamp, isEncrypted: false, content: new TextEncoder().encode(timestamp) });

async function sync(router: StorageRouter, groupId: string, since: string, messages: MessageEnvelope[]) {
  const body = toBinary(SyncRequestSchema, create(SyncRequestSchema, { fileId: 'budget-1', groupId, since, messages }));
  const res = await router.fetch(`${SERVER}/sync`, { method: 'POST', body });
  expect(res.status).toBe(200);
  const decoded = fromBinary(SyncResponseSchema, new Uint8Array(await res.arrayBuffer()));
  return { timestamps: decoded.messages.map(m => m.timestamp), merkle: decoded.merkle };
}

test('two phones get each other\'s changes through Drive', async () => {
  const drive = new FakeDrive();
  const base = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response('no server', { status: 500 }));
  const routerA = new StorageRouter(base);
  routerA.addStore(new FolderStore('drive', folderOn(drive).folder, 'Phone A', () => NOW));
  const routerB = new StorageRouter(base);
  routerB.addStore(new FolderStore('drive', folderOn(drive, { dirTtl: 0 }).folder, 'Phone B', () => NOW));

  routerA.placeNewBudgets('drive');
  const up = await routerA.fetch(`${SERVER}/upload-user-file`, {
    method: 'POST',
    headers: { 'X-ACTUAL-FILE-ID': 'budget-1', 'X-ACTUAL-NAME': 'Household', 'X-ACTUAL-FORMAT': '2' },
    body: new Uint8Array([1, 2, 3]),
  });
  expect(up.status).toBe(200);
  const groupId = JSON.parse(await up.text()).groupId as string;
  const start = ts(-60_000, '000000000000000A');

  const a = [env(ts(1, '000000000000000A'))];
  expect((await sync(routerA, groupId, start, a)).timestamps).toEqual([]);
  const b = [env(ts(2, '000000000000000B'))];
  expect((await sync(routerB, groupId, start, b)).timestamps).toEqual(a.map(m => m.timestamp));
  const back = await sync(routerA, groupId, start, []);
  expect(back.timestamps).toEqual([...a, ...b].map(m => m.timestamp));
  expect((await sync(routerB, groupId, start, [])).merkle).toBe(back.merkle);
  expect(base).not.toHaveBeenCalled();
  expect(drive.paths().filter(p => p.includes('/changes/')).map(p => p.split('/')[3])).toEqual(['Phone-A', 'Phone-B']);
});
