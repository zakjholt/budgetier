// One pass: read new receipt emails from Gmail, then link every receipt that
// isn't linked yet to the transaction it paid for.
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { Gmail, gmailTiming, NeedsSignIn, receiptQuery } from './gmail';
import { matchReceipts } from './match';
import type { MatchTx } from './match';
import { parseReceiptEmail } from './parse';
import type { Receipt } from './parse';
import { loadLinks, loadState, saveLink, saveState } from './store';

export type CheckResult = { read: number; found: number; linked: number };

/** How far a check has got, for the Receipts screen. */
export type CheckProgress = { read: number; total: number; waiting?: number };
let progressListener: ((p: CheckProgress | null) => void) | null = null;

export function onCheckProgress(listener: ((p: CheckProgress | null) => void) | null) {
  progressListener = listener;
}

let running: Promise<CheckResult> | null = null;

export function checkReceipts(options: { interactive?: boolean } = {}) {
  // One pass at a time, however many screens ask.
  running ??= run(options.interactive ?? false).finally(() => {
    running = null;
  });
  return running;
}

/** Connects Gmail (asking the person to choose an account and allow read-only access). */
export async function connectGmail() {
  const gmail = new Gmail(true);
  const { emailAddress } = await gmail.profile();
  saveState({ ...loadState(), connected: true, email: emailAddress });
  return checkReceipts({ interactive: true });
}

export function disconnectGmail() {
  saveState({ ...loadState(), connected: false, email: null, lastChecked: null });
}

function describeFailure(e: unknown) {
  const message =
    e instanceof NeedsSignIn
      ? 'Gmail needs you to connect it again.'
      : e instanceof Error
        ? e.message
        : String(e);
  return { message, at: Date.now() };
}

async function run(interactive: boolean): Promise<CheckResult> {
  let state = loadState();
  if (!state.connected) return { read: 0, found: 0, linked: 0 };
  const gmail = new Gmail(interactive);
  const startedAt = Date.now();
  // Look back two days past the last check, in case an email came in late.
  const after = state.lastChecked ? Math.floor(state.lastChecked / 1000) - 2 * 86400 : null;

  let ids: string[];
  try {
    ids = await gmail.search(receiptQuery(after));
  } catch (e) {
    saveState({ ...loadState(), lastError: describeFailure(e) });
    if (e instanceof NeedsSignIn && !interactive) return { read: 0, found: 0, linked: 0 };
    throw e;
  }
  const seen = new Set(state.seen);
  const fresh = ids.filter(id => !seen.has(id)).reverse();
  const found: Receipt[] = [];
  const read: string[] = [];
  let failure: unknown = null;
  gmail.onWait = seconds => progressListener?.({ read: read.length, total: fresh.length, waiting: seconds });
  progressListener?.({ read: 0, total: fresh.length });
  try {
    for (const id of fresh) {
      const started = Date.now();
      const email = await gmail.message(id);
      const receipt = parseReceiptEmail(email);
      if (receipt) found.push(receipt);
      read.push(id);
      progressListener?.({ read: read.length, total: fresh.length });
      const rest = gmailTiming.pace - (Date.now() - started);
      if (rest > 0) await new Promise(r => setTimeout(r, rest));
    }
  } catch (e) {
    failure = e;
  } finally {
    progressListener?.(null);
  }
  // Keep what was read, even if Gmail stopped part way. The check only
  // counts as done (moving the start of the next search) once all is read.
  state = saveState({
    ...state,
    seen: [...state.seen, ...read],
    receipts: [...state.receipts.filter(r => !found.some(f => f.messageId === r.messageId)), ...found],
    lastChecked: failure ? state.lastChecked : startedAt,
    // Kept so a failed automatic check shows on the Receipts screen.
    lastError: failure ? describeFailure(failure) : null,
  });
  if (failure) {
    await linkReceipts(state.receipts);
    throw failure;
  }

  const linked = await linkReceipts(state.receipts);
  return { read: read.length, found: found.length, linked };
}

export async function transactionsAround(receipts: Receipt[]): Promise<MatchTx[]> {
  if (receipts.length === 0) return [];
  const dates = receipts.map(r => r.date).sort();
  const from = shift(dates[0], -31);
  const to = shift(dates[dates.length - 1], 31);
  const { data } = (await aqlQuery(
    q('transactions')
      .filter({ date: { $gte: from, $lte: to }, is_child: false })
      .select(['id', 'date', 'amount', 'imported_payee', { payeeName: 'payee.name' }]),
  )) as { data: Array<{ id: string; date: string; amount: number; imported_payee: string | null; payeeName: string | null }> };
  return data.map(t => ({ id: t.id, date: t.date, amount: t.amount, payeeName: t.payeeName, importedPayee: t.imported_payee }));
}

/** Links the receipts that aren't linked yet; returns how many were linked. */
export async function linkReceipts(receipts: Receipt[]) {
  const { links, dismissed } = await loadLinks();
  const linkedMessages = new Set([...links.values()].map(l => l.messageId).concat([...dismissed]));
  const open = receipts.filter(r => !linkedMessages.has(r.messageId));
  if (open.length === 0) return 0;
  const txs = await transactionsAround(open);
  const pairs = matchReceipts(open, txs, new Set(links.keys()));
  for (const { receipt, tx } of pairs) await saveLink(tx.id, receipt);
  return pairs.length;
}

function shift(day: string, by: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}
