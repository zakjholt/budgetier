// Recent changes: a record, kept on this phone, of each bulk change made
// here, with every value before and after, so it can be read back and
// undone later. Kept for 90 days, newest first.
import type { TransactionEntity } from '@actual-app/core/types/models';

import type { Cell } from './model';

export type ChangeSource = 'month-tools' | 'next-step' | 'cover' | 'group-menu' | 'category-menu' | 'transactions' | 'assistant' | 'undo' | 'reports' | 'bills' | 'goals' | 'receipts';

export type TxRow = {
  id: string;
  date?: string;
  payee?: string | null;
  account?: string;
  amount?: number;
  before: Partial<TransactionEntity>;
  after: Partial<TransactionEntity>;
};

export type BillLine = { key: string; label: string; before: string; after: string };

export type JournalEntry = {
  id: string;
  at: number;
  label: string;
  source: ChangeSource;
  month?: string;
  kind: 'budget' | 'transactions' | 'bill';
  /** The engine's cells, for budget and bill entries; undo writes them back. */
  cells?: Cell[];
  /** What a bill change did, in words (its cells are a bill's date and its payments). */
  bill?: { lines: BillLine[] };
  tx?: {
    kind: 'edit' | 'duplicate' | 'delete';
    field?: string;
    rows: TxRow[];
    /** Full copies of deleted transactions, to bring them back. */
    deleted?: TransactionEntity[];
  };
  /** Set on an entry that was undone, with when. */
  undoneAt?: number;
  /** Set on the entry that undid another, with that one's id. */
  undoOf?: string;
};

const DAYS = 90;
const MAX = 200;
const key = (budgetId: string) => `budgetier.changes.${budgetId}`;
const listeners = new Set<() => void>();

export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function readJournal(budgetId: string | undefined, now = Date.now()): JournalEntry[] {
  if (!budgetId) return [];
  try {
    const raw = localStorage.getItem(key(budgetId));
    const list = raw ? (JSON.parse(raw) as JournalEntry[]) : [];
    return list.filter(e => now - e.at < DAYS * 24 * 3600 * 1000);
  } catch {
    return [];
  }
}

function write(budgetId: string, list: JournalEntry[]) {
  let next = list.slice(0, MAX);
  // Keep under the storage limit by dropping the oldest entries.
  for (;;) {
    try {
      localStorage.setItem(key(budgetId), JSON.stringify(next));
      break;
    } catch (e) {
      if (next.length <= 1) throw e;
      next = next.slice(0, Math.floor(next.length * 0.75));
    }
  }
  for (const fn of listeners) fn();
}

export function addEntry(budgetId: string, entry: Omit<JournalEntry, 'id' | 'at'> & { at?: number }): JournalEntry {
  const full: JournalEntry = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now(), ...entry };
  write(budgetId, [full, ...readJournal(budgetId)]);
  return full;
}

export function markUndone(budgetId: string, id: string, at = Date.now()) {
  write(
    budgetId,
    readJournal(budgetId).map(e => (e.id === id ? { ...e, undoneAt: at } : e)),
  );
}

export function findEntry(budgetId: string | undefined, id: string) {
  return readJournal(budgetId).find(e => e.id === id);
}
