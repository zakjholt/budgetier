// One pass: read new receipt emails from Gmail, then link every receipt that
// isn't linked yet to the transaction it paid for.
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { Gmail, gmailTiming, helperFetch, NeedsSignIn, receiptQuery, usingHelper } from './gmail';
import { filterOpenReceipts, matchReceipts } from './match';
import type { MatchTx } from './match';
import { parseReceiptEmail } from './parse';
import type { Receipt } from './parse';
import { loadLinks, loadState, otherLoginsEmails, PARSER_VERSION, saveLink, saveState } from './store';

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
  if (usingHelper()) {
    // The server does Google's sign-in, then sends the browser back here
    // with ?gmail=<outcome> (see finishHelperConnect).
    const res = await helperFetch('/connect', { method: 'POST' });
    const body = (await res.json().catch(() => null)) as { url?: string; error?: { message?: string } } | null;
    if (!res.ok || !body?.url) throw new Error(body?.error?.message ?? `Your server answered ${res.status}`);
    location.assign(body.url);
    return { read: 0, found: 0, linked: 0 };
  }
  const gmail = new Gmail(true);
  const { emailAddress } = await gmail.profile();
  // Each login on the Actual server has its own Gmail. On a shared phone,
  // Google may hand back the account someone else already connected.
  if (otherLoginsEmails().includes(emailAddress.toLowerCase())) {
    throw new Error(
      `${emailAddress} is the Gmail another login uses on this phone. Choose your own Google account; if it isn't listed, add it in Android's settings first.`,
    );
  }
  saveState({ ...loadState(), connected: true, email: emailAddress });
  return checkReceipts({ interactive: true });
}

export function disconnectGmail() {
  if (usingHelper()) void helperFetch('/disconnect', { method: 'POST' }).catch(() => undefined);
  saveState({ ...loadState(), connected: false, email: null, lastChecked: null });
}

const RETURN_MESSAGES: Record<string, string> = {
  denied: 'Gmail wasn\'t connected, because access was declined on Google\'s screen.',
  scope: 'Google didn\'t give read access to Gmail. Connect again and tick the box that lets Budgetier read your email.',
  expired: 'The Gmail sign-in took too long. Connect Gmail again.',
  google: 'Google didn\'t finish connecting Gmail. Try again, and check your server\'s log if it keeps happening.',
};

/**
 * After the server's Google sign-in, the browser comes back with
 * ?gmail=<outcome>. Records the result and, once connected, checks for
 * receipts.
 */
export async function finishHelperConnect() {
  if (typeof location === 'undefined' || !usingHelper()) return;
  const params = new URLSearchParams(location.search);
  const outcome = params.get('gmail');
  if (!outcome) return;
  params.delete('gmail');
  const search = params.toString();
  history.replaceState(history.state, '', `${location.pathname}${search ? `?${search}` : ''}${location.hash}`);
  if (outcome !== 'connected') {
    saveState({ ...loadState(), lastError: { message: RETURN_MESSAGES[outcome] ?? RETURN_MESSAGES.google, at: Date.now() } });
    return;
  }
  const res = await helperFetch('/status');
  const body = (await res.json().catch(() => null)) as { connected?: boolean; email?: string | null } | null;
  if (!res.ok || !body?.connected) return;
  saveState({ ...loadState(), connected: true, email: body.email ?? null, lastError: null });
  await checkReceipts();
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
  const gmail = new Gmail(interactive, usingHelper() ? null : state.email);
  const startedAt = Date.now();
  // Look back two days past the last check, in case an email came in late.
  const after = state.lastChecked ? Math.floor(state.lastChecked / 1000) - 2 * 86400 : null;

  let ids: string[];
  try {
    // On the phone, read only the Gmail this login connected. (Through the
    // helper, the server already keeps each login to its own.)
    if (!usingHelper() && state.email) {
      const { emailAddress } = await gmail.profile();
      if (emailAddress.toLowerCase() !== state.email.toLowerCase()) {
        throw new NeedsSignIn(`Google gave ${emailAddress}, not ${state.email}. Connect Gmail again with your own account.`);
      }
    }
    ids = await gmail.search(receiptQuery(after));
  } catch (e) {
    saveState({ ...loadState(), lastError: describeFailure(e) });
    if (e instanceof NeedsSignIn && !interactive) return { read: 0, found: 0, linked: 0 };
    throw e;
  }
  const seen = new Set(state.seen);
  // A changed parser reads the saved emails again: it may now skip some (they
  // aren't charges) or total others differently. Links are kept in the budget,
  // so they stay. Paper receipts have no email to read.
  const reread = new Set(state.parserVersion === PARSER_VERSION ? [] : state.receipts.filter(r => r.source !== 'scan').map(r => r.messageId));
  const fresh = [...new Set([...ids.filter(id => !seen.has(id)).reverse(), ...reread])];
  const found: Receipt[] = [];
  const read: string[] = [];
  let failure: unknown = null;
  gmail.onWait = seconds => progressListener?.({ read: read.length, total: fresh.length, waiting: seconds });
  progressListener?.({ read: 0, total: fresh.length });
  try {
    for (const id of fresh) {
      const started = Date.now();
      const email = await gmail.message(id);
      let receipt: Receipt | null = null;
      try {
        receipt = parseReceiptEmail(email);
      } catch {
        // An email the parser can't make sense of isn't a receipt; carry on.
      }
      if (receipt) found.push(receipt);
      read.push(id);
      progressListener?.({ read: read.length, total: fresh.length });
      // Through the self-hosted helper, most emails are already on the server.
      const rest = (usingHelper() ? 0 : gmailTiming.pace) - (Date.now() - started);
      if (rest > 0) await new Promise(r => setTimeout(r, rest));
    }
  } catch (e) {
    failure = e;
  } finally {
    progressListener?.(null);
  }
  // Start from what's saved now, not from when the check began: Gmail may
  // have been disconnected, or a receipt hidden, while it ran.
  const now = loadState();
  if (!now.connected) return { read: 0, found: 0, linked: 0 };
  // Keep what was read, even if Gmail stopped part way. The check only
  // counts as done (moving the start of the next search) once all is read.
  state = saveState({
    ...now,
    seen: [...now.seen, ...read.filter(id => !now.seen.includes(id))],
    // What was read again replaces what was saved, or goes if it isn't a receipt now.
    receipts: [...now.receipts.filter(r => !read.includes(r.messageId) && !found.some(f => f.messageId === r.messageId)), ...found],
    lastChecked: failure ? now.lastChecked : startedAt,
    parserVersion: failure ? now.parserVersion : PARSER_VERSION,
    // Kept so a failed automatic check shows on the Receipts screen.
    lastError: failure ? describeFailure(failure) : null,
  });
  if (failure) {
    await linkReceipts(state.receipts);
    throw failure;
  }

  const linked = await linkReceipts(state.receipts);
  return { read: read.filter(id => !reread.has(id)).length, found: found.filter(f => !reread.has(f.messageId)).length, linked };
}

export async function transactionsAround(receipts: Receipt[]): Promise<MatchTx[]> {
  if (receipts.length === 0) return [];
  const dates = receipts.map(r => r.date).sort();
  const from = shift(dates[0], -31);
  const to = shift(dates[dates.length - 1], 31);
  const { data } = (await aqlQuery(
    q('transactions')
      .filter({ date: { $gte: from, $lte: to }, is_child: false })
      .select(['id', 'date', 'amount', 'account', 'imported_payee', { payeeName: 'payee.name' }]),
  )) as { data: Array<{ id: string; date: string; amount: number; account: string; imported_payee: string | null; payeeName: string | null }> };
  return data.map(t => ({ id: t.id, date: t.date, amount: t.amount, payeeName: t.payeeName, importedPayee: t.imported_payee, account: t.account }));
}

/** Links the receipts that aren't linked yet; returns how many were linked. */
export async function linkReceipts(receipts: Receipt[]) {
  const { links, dismissed } = await loadLinks();
  const open = filterOpenReceipts(receipts, links.values(), dismissed, new Set());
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
