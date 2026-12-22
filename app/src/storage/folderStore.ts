// A budget kept as plain files in a folder the person picked. Each device
// writes only its own files, so iCloud Drive or Google Drive only ever copy
// new files and never have to choose between two versions of one file:
//
//   <fileId>/budget.json                          name, sync group, encryption salt and test
//   <fileId>/snapshots/<time>-<device>.zip         uploaded budget files (encrypted when the budget is)
//   <fileId>/changes/<groupId>/<device>/<time>.msgs  one file per sync: that device's new change messages
//
// Merging works like Actual's server: every device keeps an index of all the
// change messages in the folder with their merkle tree, and answers its own
// engine's sync calls from it. Files from other devices may arrive late or
// out of order; each message carries its own timestamp and device, so the
// engine's result is the same whenever they arrive.
import {
  create,
  fromBinary,
  merkle,
  SyncResponseSchema,
  Timestamp,
  toBinary,
} from '@actual-app/crdt';
import type { MessageEnvelope } from '@actual-app/crdt';

import { isHidden } from './folder';
import type { Folder } from './folder';
import { RejectedMessageError } from './types';
import type { BudgetRecord, BudgetStore, StoreAbilities, TrieNode } from './types';

// Matches the server and the client's Timestamp maxDrift.
const MAX_FUTURE_DRIFT_MS = 5 * 60 * 1000;
const FORMAT = 1;

type BudgetFile = BudgetRecord & { format: number; snapshot: string | null };

type GroupIndex = {
  /** Change files already read, by path. */
  seen: Set<string>;
  messages: Map<string, MessageEnvelope>;
  trie: TrieNode;
};

/** A safe name for this device's folder. */
export function deviceFolderName(device: string) {
  const cleaned = device.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'device';
}

const encode = (messages: MessageEnvelope[]) =>
  toBinary(SyncResponseSchema, create(SyncResponseSchema, { messages, merkle: '' }));

export class FolderStore implements BudgetStore {
  readonly kind = 'folder' as const;
  readonly can: StoreAbilities = { bankSync: false, logins: false, encryption: true };
  readonly device: string;

  private readonly indexes = new Map<string, GroupIndex>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private seq = 0;

  constructor(
    readonly id: string,
    private readonly folder: Folder,
    device: string,
    private readonly now: () => number = Date.now,
  ) {
    this.device = deviceFolderName(device);
  }

  // ---- records ----

  async list() {
    const dirs = await this.folder.listDirs('');
    const records: BudgetRecord[] = [];
    for (const dir of dirs) {
      const file = await this.readBudgetFile(dir);
      if (file) records.push(toRecord(file));
    }
    return records;
  }

  async get(fileId: string) {
    const file = await this.readBudgetFile(fileId);
    return file ? toRecord(file) : null;
  }

  put(record: BudgetRecord) {
    return this.serial(record.fileId, async () => {
      const current = await this.readBudgetFile(record.fileId);
      await this.writeBudgetFile({ ...record, format: FORMAT, snapshot: current?.snapshot ?? null });
    });
  }

  // ---- snapshots ----

  async readSnapshot(fileId: string) {
    const file = await this.readBudgetFile(fileId);
    if (!file?.snapshot) return null;
    return this.folder.read(`${fileId}/snapshots/${file.snapshot}`);
  }

  writeSnapshot(fileId: string, data: Uint8Array) {
    return this.serial(fileId, async () => {
      const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-');
      const name = `${stamp}-${this.device}.zip`;
      await this.folder.write(`${fileId}/snapshots/${name}`, data);
      const current = await this.readBudgetFile(fileId);
      // A brand-new budget gets its record right after this (see
      // localServer's upload), which keeps the snapshot name.
      await this.writeBudgetFile({ ...(current ?? emptyFile(fileId)), snapshot: name });
    });
  }

  // ---- change messages ----

  exchange(fileId: string, groupId: string, since: string, out: MessageEnvelope[]) {
    return this.serial(fileId, async () => {
      const index = await this.readChanges(fileId, groupId);

      // Like the server: answer with what the store already had, so this
      // device's own messages don't come back to it.
      const incoming = [...index.messages.values()]
        .filter(m => m.timestamp > since)
        .sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));

      const fresh: MessageEnvelope[] = [];
      const freshTimestamps: Timestamp[] = [];
      for (const msg of out) {
        if (index.messages.has(msg.timestamp) || fresh.some(m => m.timestamp === msg.timestamp)) continue;
        const timestamp = Timestamp.parse(msg.timestamp);
        if (!timestamp) throw new RejectedMessageError('invalid-timestamp');
        if (timestamp.millis() - this.now() > MAX_FUTURE_DRIFT_MS) {
          throw new RejectedMessageError('clock-drift');
        }
        fresh.push(msg);
        freshTimestamps.push(timestamp);
      }

      if (fresh.length > 0) {
        const name = `${String(this.now()).padStart(15, '0')}-${String(this.seq++).padStart(4, '0')}.msgs`;
        const path = `${fileId}/changes/${groupId}/${this.device}/${name}`;
        await this.folder.write(path, encode(fresh));
        index.seen.add(path);
        let trie = index.trie;
        fresh.forEach((msg, i) => {
          index.messages.set(msg.timestamp, msg);
          trie = merkle.insert(trie, freshTimestamps[i]);
        });
        index.trie = merkle.prune(trie);
      }

      return { incoming, merkle: index.trie };
    });
  }

  /** Reads every change file in the group not read yet, from every device. */
  private async readChanges(fileId: string, groupId: string) {
    const key = `${fileId}/${groupId}`;
    let index = this.indexes.get(key);
    if (!index) {
      index = { seen: new Set(), messages: new Map(), trie: {} as TrieNode };
      this.indexes.set(key, index);
    }

    const base = `${fileId}/changes/${groupId}`;
    let trie = index.trie;
    let added = false;
    for (const device of await this.folder.listDirs(base)) {
      for (const entry of await this.folder.list(`${base}/${device}`)) {
        const path = `${base}/${device}/${entry.name}`;
        if (index.seen.has(path) || isHidden(entry.name) || !entry.name.endsWith('.msgs')) continue;
        const data = await this.folder.read(path);
        if (!data) continue;
        let messages: MessageEnvelope[];
        try {
          messages = fromBinary(SyncResponseSchema, data).messages;
        } catch {
          // Not fully copied yet (a cloud drive still syncing it): try
          // again next time.
          continue;
        }
        index.seen.add(path);
        for (const msg of messages) {
          if (index.messages.has(msg.timestamp)) continue;
          const timestamp = Timestamp.parse(msg.timestamp);
          if (!timestamp) continue;
          index.messages.set(msg.timestamp, msg);
          trie = merkle.insert(trie, timestamp);
          added = true;
        }
      }
    }
    if (added) index.trie = merkle.prune(trie);
    return index;
  }

  // ---- helpers ----

  private async readBudgetFile(fileId: string): Promise<BudgetFile | null> {
    const data = await this.folder.read(`${fileId}/budget.json`);
    if (!data) return null;
    try {
      const file = JSON.parse(new TextDecoder().decode(data)) as BudgetFile;
      return file && file.fileId === fileId ? file : null;
    } catch {
      return null;
    }
  }

  private writeBudgetFile(file: BudgetFile) {
    return this.folder.write(
      `${file.fileId}/budget.json`,
      new TextEncoder().encode(JSON.stringify(file, null, 2) + '\n'),
    );
  }

  /** Runs one budget's operations one at a time. */
  private serial<T>(fileId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(fileId) ?? Promise.resolve();
    const next = previous.then(task, task);
    this.queues.set(
      fileId,
      next.catch(() => undefined),
    );
    return next;
  }
}

function emptyFile(fileId: string): BudgetFile {
  return {
    format: FORMAT,
    fileId,
    name: '',
    groupId: null,
    syncVersion: null,
    encryptMeta: null,
    encryptKeyId: null,
    encryptSalt: null,
    encryptTest: null,
    deleted: false,
    snapshot: null,
  };
}

function toRecord(file: BudgetFile): BudgetRecord {
  return {
    fileId: file.fileId,
    name: file.name,
    groupId: file.groupId,
    syncVersion: file.syncVersion,
    encryptMeta: file.encryptMeta,
    encryptKeyId: file.encryptKeyId,
    encryptSalt: file.encryptSalt,
    encryptTest: file.encryptTest,
    deleted: file.deleted,
  };
}
