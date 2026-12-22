// Folder check: tries everything a folder budget needs from a picked folder,
// on the phone itself, and says what worked. Run on two phones that share a
// folder (iCloud Drive, for example), each one finds the other's changes.
//
// It keeps a small practice budget in "budgetier-folder-check" inside the
// folder and never touches anything else there.
import { create, MessageEnvelopeSchema, Timestamp } from '@actual-app/crdt';

import type { Folder } from './folder';
import { deviceFolderName, FolderStore } from './folderStore';

export const CHECK_FILE_ID = 'budgetier-folder-check';
const CHECK_GROUP = 'check';

export type CheckStep = { label: string; ok: boolean; detail?: string };
export type CheckResult = { ok: boolean; steps: CheckStep[]; otherDevices: string[] };

/** A 16-character clock id for this device, like the engine's own. */
function nodeId(device: string) {
  let hash = 0x811c9dc5;
  for (const ch of device) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return ('0000000000000000' + hash.toString(16).toUpperCase()).slice(-16);
}

export async function checkFolder(folder: Folder, device: string, now: () => number = Date.now): Promise<CheckResult> {
  const steps: CheckStep[] = [];
  const me = deviceFolderName(device);
  const step = async (label: string, run: () => Promise<string | void>) => {
    const started = now();
    try {
      const detail = await run();
      steps.push({ label, ok: true, detail: detail ? `${detail} (${now() - started} ms)` : `${now() - started} ms` });
      return true;
    } catch (error) {
      steps.push({ label, ok: false, detail: error instanceof Error ? error.message : String(error) });
      return false;
    }
  };

  const probe = `${CHECK_FILE_ID}/probe-${me}.txt`;
  const text = `Budgetier folder check from ${device} at ${new Date(now()).toISOString()}`;

  const wrote = await step('Write a file', async () => {
    await folder.write(probe, new TextEncoder().encode(text));
  });
  if (wrote) {
    await step('Read it back', async () => {
      const back = await folder.read(probe);
      if (!back) throw new Error('The file wasn’t there.');
      if (new TextDecoder().decode(back) !== text) throw new Error('The file came back different.');
    });
    await step('See it in the folder', async () => {
      const files = await folder.list(CHECK_FILE_ID);
      if (!files.some(f => f.name === `probe-${me}.txt`)) throw new Error('The folder list left it out.');
      const dirs = await folder.listDirs('');
      if (!dirs.includes(CHECK_FILE_ID)) throw new Error('The folder list left out its folder.');
      return `${files.length} files`;
    });
  }

  // The practice budget: written the way a real folder budget is.
  const store = new FolderStore('check', folder, device, now);
  let otherDevices: string[] = [];
  await step('Save a practice budget', async () => {
    const existing = await store.get(CHECK_FILE_ID);
    if (!existing) {
      await store.writeSnapshot(CHECK_FILE_ID, new Uint8Array([1]));
      await store.put({
        fileId: CHECK_FILE_ID,
        name: 'Folder check',
        groupId: CHECK_GROUP,
        syncVersion: 2,
        encryptMeta: null,
        encryptKeyId: null,
        encryptSalt: null,
        encryptTest: null,
        deleted: false,
      });
    }
    const record = await store.get(CHECK_FILE_ID);
    if (record?.groupId !== CHECK_GROUP) throw new Error('The budget’s record didn’t read back.');
  });

  await step('Sync a change', async () => {
    const content = new TextEncoder().encode(JSON.stringify({ device, at: now() }));
    const msg = create(MessageEnvelopeSchema, {
      timestamp: new Timestamp(now(), 0, nodeId(device)).toString(),
      isEncrypted: false,
      content,
    });
    const since = new Timestamp(0, 0, '0000000000000000').toString();
    await store.exchange(CHECK_FILE_ID, CHECK_GROUP, since, [msg]);

    // A second reader, as another phone would be, finds it in the folder.
    const reader = new FolderStore('check-reader', folder, `${device} reader`, now);
    const seen = await reader.exchange(CHECK_FILE_ID, CHECK_GROUP, since, []);
    if (!seen.incoming.some(m => m.timestamp === msg.timestamp)) throw new Error('Another reader couldn’t find the change.');

    const dirs = await folder.listDirs(`${CHECK_FILE_ID}/changes/${CHECK_GROUP}`);
    otherDevices = dirs.filter(d => d !== me);
    return `${seen.incoming.length} changes in the folder`;
  });

  return { ok: steps.every(s => s.ok), steps, otherDevices };
}
