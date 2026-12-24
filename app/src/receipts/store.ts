// Where receipts live.
//
// - A link between a receipt and a transaction is saved in the budget, as an
//   Actual note with the id `receipt:<transaction id>`. Notes sync like the
//   rest of the budget (and are end-to-end encrypted when the budget is), so
//   every device sees the link. Desktop Actual keeps these notes but doesn't
//   show them.
// - What this phone has read from Gmail (the receipts, which emails it has
//   already looked at, when it last looked) stays on this phone only, kept
//   apart for each login on the Actual server: two people who share a phone
//   or a browser each have their own Gmail and their own list.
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

/**
 * Moves a receipt from a transaction to the copy that took its place (a
 * deleted transaction brought back by Undo), including one that was
 * removed along with its transaction.
 */
export async function moveReceiptLink(fromId: string, toId: string) {
  const { data } = (await aqlQuery(q('notes').filter({ id: `${NOTE_PREFIX}${fromId}` }).select('note'))) as { data: Array<{ note: string | null }> };
  const note = data[0]?.note;
  if (!note) return;
  let link: ReceiptLink | null = parseLink(note);
  if (!link) {
    try {
      const value = JSON.parse(note) as { removed?: boolean; link?: ReceiptLink };
      link = value?.removed && value.link ? value.link : null;
    } catch {
      link = null;
    }
  }
  if (!link) return;
  await send('notes-save', { id: `${NOTE_PREFIX}${toId}`, note: JSON.stringify(link) });
  await send('notes-save', { id: `${NOTE_PREFIX}${fromId}`, note: '' });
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
/** The last login this phone knew, for when the Actual server can't be reached. */
const LOGIN_KEY = 'budgetier.receipts.login';
/** Set once the state saved before logins had their own has gone to a login. */
const MOVED_KEY = 'budgetier.receipts.moved';
const KEEP_DAYS = 120;
/** Raise it when parse.ts changes what it makes of an email. */
export const PARSER_VERSION = 2;

let login: string | null = readLogin();

function readLogin() {
  try {
    return localStorage.getItem(LOGIN_KEY);
  } catch {
    return null;
  }
}

/** Where the signed-in login's state is kept. A budget with no server has no logins. */
function stateKey(forLogin = login) {
  return forLogin ? `${KEY}:${forLogin}` : KEY;
}

type UserData = { offline?: boolean; userId?: string | null } | null | undefined;

/**
 * Says whose receipts state to use, from Actual's user data. Offline, the
 * last login stays. The state saved before each login had its own goes to
 * the first login this phone sees, which is nearly always its owner.
 */
export function setReceiptsLogin(user: UserData) {
  let next: string | null;
  if (user?.userId) next = user.userId;
  else if (user && !user.offline) next = null; // No server: no logins.
  else return; // Offline or not known yet: keep the last one.
  if (next === login) return;
  login = next;
  try {
    if (next) {
      localStorage.setItem(LOGIN_KEY, next);
      const old = localStorage.getItem(KEY);
      if (old && !localStorage.getItem(MOVED_KEY) && !localStorage.getItem(stateKey(next))) {
        localStorage.setItem(stateKey(next), old);
        localStorage.removeItem(KEY);
      }
      localStorage.setItem(MOVED_KEY, '1');
    } else {
      localStorage.removeItem(LOGIN_KEY);
    }
  } catch {
    // Storage is full or off; the state just isn't kept.
  }
  // Screens reading the old login's state read this one's (after this render).
  queueMicrotask(() => listeners.forEach(l => l()));
}

/** The Gmail addresses other logins on this phone have connected. */
export function otherLoginsEmails() {
  const emails: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (!name || name === stateKey() || !name.startsWith(`${KEY}:`)) continue;
      const other = JSON.parse(localStorage.getItem(name) ?? 'null') as Partial<DeviceState> | null;
      if (other?.connected && other.email) emails.push(other.email.toLowerCase());
    }
  } catch {
    // Nothing readable.
  }
  return emails;
}

export function emptyState(): DeviceState {
  return { connected: false, email: null, lastChecked: null, seen: [], receipts: [], hidden: [], parserVersion: PARSER_VERSION };
}

export function loadState(): DeviceState {
  try {
    const raw = localStorage.getItem(stateKey());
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
  localStorage.setItem(stateKey(), JSON.stringify(trimmed));
  listeners.forEach(l => l());
  return trimmed;
}
