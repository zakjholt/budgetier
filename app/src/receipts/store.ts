// Where receipts live.
//
// - A link between a receipt and a transaction is saved in the budget, as an
//   Actual note with the id `receipt:<transaction id>`. Notes sync like the
//   rest of the budget (and are end-to-end encrypted when the budget is), so
//   every device sees the link. Desktop Actual keeps these notes but doesn't
//   show them.
// - What this phone has read from Gmail (the receipts, which emails it has
//   already looked at, when it last looked) stays on this phone only.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import type { Receipt } from './parse';

export const NOTE_PREFIX = 'receipt:';

export type ReceiptLink = Receipt & { linkedAt: number; manual?: boolean };

export function parseLink(note: string | null | undefined): ReceiptLink | null {
  if (!note) return null;
  try {
    const value = JSON.parse(note) as ReceiptLink;
    return value && typeof value.total === 'number' && typeof value.merchant === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** Links on transactions, and the receipts someone unlinked (so they aren't linked again). */
export async function loadLinks() {
  // Ids can't be filtered with $like, and the notes table is small.
  const { data: all } = (await aqlQuery(q('notes').select(['id', 'note']))) as { data: Array<{ id: string; note: string | null }> };
  const data = all.filter(row => row.id.startsWith(NOTE_PREFIX));
  const links = new Map<string, ReceiptLink>();
  const dismissed = new Set<string>();
  for (const row of data) {
    const link = parseLink(row.note);
    if (link) links.set(row.id.slice(NOTE_PREFIX.length), link);
    else {
      const gone = parseDismissed(row.note);
      if (gone) dismissed.add(gone);
    }
  }
  return { links, dismissed };
}

function parseDismissed(note: string | null) {
  try {
    const value = note ? (JSON.parse(note) as { dismissed?: boolean; messageId?: string }) : null;
    return value?.dismissed && value.messageId ? value.messageId : null;
  } catch {
    return null;
  }
}

export async function saveLink(transactionId: string, receipt: Receipt, manual = false) {
  const link: ReceiptLink = { ...receipt, linkedAt: Date.now(), ...(manual ? { manual: true } : {}) };
  await send('notes-save', { id: `${NOTE_PREFIX}${transactionId}`, note: JSON.stringify(link) });
}

/** Unlinks; the receipt is remembered as unlinked so it isn't matched again. */
export async function removeLink(transactionId: string, messageId: string) {
  await send('notes-save', { id: `${NOTE_PREFIX}${transactionId}`, note: JSON.stringify({ dismissed: true, messageId }) });
}

// ---- This phone's own state ----

export type DeviceState = {
  connected: boolean;
  email: string | null;
  lastChecked: number | null;
  /** Gmail message ids already read, newest last. */
  seen: string[];
  receipts: Receipt[];
  /** Receipts the person chose to hide from "not matched". */
  hidden: string[];
  /** Why the last check stopped, if it did. Cleared by the next full check. */
  lastError?: { message: string; at: number } | null;
  /** Which reading of the emails made `receipts`; a check re-reads them when the parser has changed. */
  parserVersion?: number;
};

const KEY = 'budgetier.receipts';
const KEEP_DAYS = 120;
/** Raise it when parse.ts changes what it makes of an email. */
export const PARSER_VERSION = 2;

export function emptyState(): DeviceState {
  return { connected: false, email: null, lastChecked: null, seen: [], receipts: [], hidden: [], parserVersion: PARSER_VERSION };
}

export function loadState(): DeviceState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyState();
    // What was saved by an older version has no parser version: it needs re-reading.
    const saved = JSON.parse(raw) as Partial<DeviceState>;
    return { ...emptyState(), ...saved, parserVersion: saved.parserVersion };
  } catch {
    return emptyState();
  }
}

const listeners = new Set<() => void>();

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function saveState(state: DeviceState) {
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  const trimmed: DeviceState = {
    ...state,
    seen: state.seen.slice(-5000),
    receipts: state.receipts.filter(r => r.date >= cutoff),
    hidden: state.hidden.slice(-1000),
  };
  localStorage.setItem(KEY, JSON.stringify(trimmed));
  listeners.forEach(l => l());
  return trimmed;
}
