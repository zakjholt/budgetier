// The folder check, and the path a folder call takes from the engine's
// worker to the app and back (remoteFolder.ts and bridge.ts), with a
// message channel standing in for the worker.
import { connectStorage } from '../src/storage/bridge';
import { checkFolder } from '../src/storage/check';
import { MemoryFolder } from '../src/storage/folder';
import { RemoteFolder } from '../src/storage/remoteFolder';

test('the check passes on a working folder, and two phones find each other', async () => {
  const folder = new MemoryFolder();
  let now = Date.UTC(2026, 11, 22, 12, 0, 0);
  const clock = () => now++;

  const first = await checkFolder(folder, 'iPhone-AB12', clock);
  expect(first.steps.filter(s => !s.ok)).toEqual([]);
  expect(first.ok).toBe(true);
  expect(first.otherDevices).toEqual([]);

  const second = await checkFolder(folder, 'Android-CD34', clock);
  expect(second.ok).toBe(true);
  expect(second.otherDevices).toEqual(['iPhone-AB12']);

  const again = await checkFolder(folder, 'iPhone-AB12', clock);
  expect(again.otherDevices).toEqual(['Android-CD34']);
  // Only the practice budget's folder was used.
  expect(await folder.listDirs('')).toEqual(['budgetier-folder-check']);
});

test('the check says which step failed', async () => {
  const folder = new MemoryFolder();
  folder.read = async () => null;
  const result = await checkFolder(folder, 'Phone');
  expect(result.ok).toBe(false);
  expect(result.steps.find(s => s.label === 'Read it back')).toMatchObject({ ok: false, detail: 'The file wasn’t there.' });
});

test('folder calls from the worker reach the app’s folder and come back', async () => {
  const { port1: worker, port2: app } = new MessageChannel();
  const picked = new MemoryFolder();
  connectStorage(app as unknown as Worker, new Map([['picked', picked]]));
  const remote = new RemoteFolder(worker as unknown as Worker, 'picked');
  worker.start();
  app.start();

  await remote.write('a/b.bin', new Uint8Array([1, 2, 3]));
  expect([...(await remote.read('a/b.bin'))!]).toEqual([1, 2, 3]);
  expect(await remote.list('a')).toEqual([{ name: 'b.bin', size: 3 }]);
  expect(await remote.listDirs('')).toEqual(['a']);
  expect(await remote.read('missing')).toBeNull();

  const result = await checkFolder(remote, 'Phone');
  expect(result.ok).toBe(true);

  const none = new RemoteFolder(worker as unknown as Worker, 'not-picked');
  await expect(none.read('x')).rejects.toThrow('No folder has been picked.');
  worker.close();
  app.close();
});
