// The storage layer: every place a budget can live (an Actual server, a
// folder, Budgetier's hosting) is a store behind one interface. Actual's
// engine stays as it is and keeps talking its own sync protocol; the router
// (router.ts) sends each budget's sync calls to the store that holds it.
import type { MessageEnvelope, merkle } from '@actual-app/crdt';

export type StoreKind = 'actual-server' | 'folder' | 'google-drive' | 'hosted';

/** What a store can do beyond keeping a budget, for screens to ask. */
export type StoreAbilities = {
  bankSync: boolean;
  logins: boolean;
  encryption: boolean;
};

/**
 * One budget as a store records it: the same facts an Actual server keeps
 * for a file (FilesService), so the engine sees the same answers.
 */
export type BudgetRecord = {
  fileId: string;
  name: string;
  /** The current sync group. Null after a reset, until the next upload. */
  groupId: string | null;
  /** Actual's sync format version, sent with each upload. */
  syncVersion: number | null;
  /** The upload's encryption meta (JSON text), when the file is encrypted. */
  encryptMeta: string | null;
  encryptKeyId: string | null;
  encryptSalt: string | null;
  encryptTest: string | null;
  deleted: boolean;
};

export type TrieNode = merkle.TrieNode;

/** Why a store turned away a batch of change messages, as the server says it. */
export type RejectedReason = 'invalid-timestamp' | 'clock-drift';

export class RejectedMessageError extends Error {
  reason: RejectedReason;
  constructor(reason: RejectedReason) {
    super(reason);
    this.reason = reason;
  }
}

/**
 * A place that keeps budgets. The Actual server store is a pass-through and
 * doesn't implement these; every other store does, and localServer.ts turns
 * them into the answers an Actual server would give.
 */
export interface BudgetStore {
  readonly id: string;
  readonly kind: StoreKind;
  readonly can: StoreAbilities;

  list(): Promise<BudgetRecord[]>;
  get(fileId: string): Promise<BudgetRecord | null>;
  /** Saves the record (create or replace). */
  put(record: BudgetRecord): Promise<void>;

  /** The budget's latest uploaded file: a zip, encrypted when the budget is. */
  readSnapshot(fileId: string): Promise<Uint8Array | null>;
  writeSnapshot(fileId: string, data: Uint8Array): Promise<void>;

  /**
   * Stores `out` (this device's new change messages) in the group and
   * returns every message newer than `since` that the store already had,
   * plus the merkle tree of all of them, exactly as Actual's server does.
   * Throws RejectedMessageError for a message the server would refuse.
   */
  exchange(
    fileId: string,
    groupId: string,
    since: string,
    out: MessageEnvelope[],
  ): Promise<{ incoming: MessageEnvelope[]; merkle: TrieNode }>;
}
