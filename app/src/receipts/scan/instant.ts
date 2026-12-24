// Scanned receipts that go into the budget the day they're scanned.
//
// Saving a scan makes a real, uncleared transaction straight away, with the
// receipt linked to it, so its category moves that day. When bank sync later
// brings in the same charge:
//
// - At exactly the same amount, Actual's own sync merges the two: it keeps
//   this transaction's payee, category and notes and takes the bank's id,
//   payee text and cleared mark. Nothing here is needed.
// - With a tip, or a few cents off, Actual adds the charge as a second
//   transaction. `mergeWaiting` folds it in: the bank's id, payee text,
//   amount and cleared mark move onto the receipt's transaction, and the
//   bank's copy is deleted. Because the bank's id moved, the next sync matches
//   by id and doesn't bring the copy back. What it replaced is kept on the
//   receipt link, so "Not this charge" can put both back.
//
// A receipt whose charge never comes is asked about after 14 days, warned
// about at 25, and removed at 30 (see `cleanupStage`), on accounts that bank
// sync fills; elsewhere nothing is coming, so it is left alone.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { usualCategory } from '../../screens/budget/sortCharges';
import { days, nameScore } from '../match';
import type { MatchTx } from '../match';
import { loadLinks, NOTE_PREFIX, saveLink } from '../store';
import type { ReceiptLink } from '../store';

import { matchScans } from './matchScan';
import type { Scan } from './matchScan';
import { scanReceipt } from './scans';

/** Days after the receipt's date when one with no charge is asked about. */
export const ASK_DAYS = 14;
/** Days after which the question says when it will be removed. */
export const WARN_DAYS = 25;
/** Days after which an unanswered one is removed. */
export const REMOVE_DAYS = 30;

export function shiftDay(day: string, by: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}

// ---- Choosing the account, payee and category ----

export type AccountLite = { id: string; name: string; offbudget?: boolean | number; closed?: boolean | number; bank?: unknown; account_id?: unknown; account_sync_source?: unknown };

/** Whether bank sync fills this account, so a charge is on its way. */
export function isLinked(account: Pick<AccountLite, 'bank' | 'account_id' | 'account_sync_source'> | undefined | null) {
  return !!(account && (account.bank || account.account_id || account.account_sync_source));
}

export type PastScan = { merchant: string; account: string; linkedAt: number };

/**
 * The account a receipt from this store was most likely paid with: where
 * this store's last scanned receipt landed, then where the last scan of any
 * store landed, then the account with the most charges lately.
 */
export function suggestAccount(
  merchant: string,
  open: ReadonlyArray<Pick<AccountLite, 'id'>>,
  past: ReadonlyArray<PastScan>,
  chargeCounts: ReadonlyMap<string, number>,
): string | null {
  const ids = new Set(open.map(a => a.id));
  const recent = [...past].filter(p => ids.has(p.account)).sort((a, b) => b.linkedAt - a.linkedAt);
  const same = recent.find(p => nameScore({ merchant, domain: '' }, p.merchant) >= 0.5);
  if (same) return same.account;
  if (recent[0]) return recent[0].account;
  let best: string | null = null;
  let most = 0;
  for (const a of open) {
    const n = chargeCounts.get(a.id) ?? 0;
    if (n > most) {
      most = n;
      best = a.id;
    }
  }
  return best ?? open[0]?.id ?? null;
}

/** The existing payee that is this store, if one is close enough. */
export function findPayee(merchant: string, payees: ReadonlyArray<{ id: string; name: string; transfer_acct?: string | null }>) {
  let best: { id: string; score: number } | null = null;
  for (const p of payees) {
    if (p.transfer_acct || !p.name) continue;
    const score = nameScore({ merchant, domain: '' }, p.name);
    if (score >= 0.6 && (!best || score > best.score)) best = { id: p.id, score };
  }
  return best?.id ?? null;
}

/** Open accounts a receipt can go to: on budget first, then off budget. */
export async function receiptAccounts(): Promise<AccountLite[]> {
  const { data } = (await aqlQuery(
    q('accounts').filter({ closed: false }).select(['id', 'name', 'offbudget', 'closed', 'account_id', 'account_sync_source', 'sort_order']),
  )) as { data: Array<AccountLite & { sort_order: number }> };
  return [...data].sort((a, b) => Number(!!a.offbudget) - Number(!!b.offbudget) || a.sort_order - b.sort_order);
}

/** Where to put a new receipt, worked out from what's in the budget. */
export async function defaultsFor(merchant: string) {
  const accounts = await receiptAccounts();
  const onBudget = accounts.filter(a => !a.offbudget);
  const { links } = await loadLinks();
  const scanned = [...links.entries()].filter(([, l]) => l.source === 'scan');
  const past: PastScan[] = [];
  if (scanned.length) {
    const { data } = (await aqlQuery(
      q('transactions')
        .filter({ id: { $oneof: scanned.map(([id]) => id) } })
        .select(['id', 'account']),
    )) as { data: Array<{ id: string; account: string }> };
    const accountOf = new Map(data.map(d => [d.id, d.account]));
    for (const [id, l] of scanned) {
      const account = accountOf.get(id);
      if (account) past.push({ merchant: l.merchant, account, linkedAt: l.linkedAt });
    }
  }
  const since = shiftDay(new Date().toISOString().slice(0, 10), -30);
  const { data: recent } = (await aqlQuery(
    q('transactions')
      .filter({ date: { $gte: since }, amount: { $lt: 0 }, is_child: false })
      .select(['account']),
  )) as { data: Array<{ account: string }> };
  const counts = new Map<string, number>();
  for (const r of recent) counts.set(r.account, (counts.get(r.account) ?? 0) + 1);
  const account = suggestAccount(merchant, onBudget.length ? onBudget : accounts, past, counts);

  const payees = (await send('payees-get')) as Array<{ id: string; name: string; transfer_acct?: string | null }>;
  const payee = findPayee(merchant, payees);
  let category: string | null = null;
  if (payee) {
    const { data } = (await aqlQuery(
      q('transactions')
        .filter({ payee, category: { $ne: null } })
        .options({ splits: 'inline' })
        .orderBy({ date: 'desc' })
        .limit(12)
        .select(['category']),
    )) as { data: Array<{ category: string }> };
    category = usualCategory(data.map(r => r.category));
  }
  return { accounts, account, payee, category };
}

/**
 * What a rule would set on this charge, so a receipt lands where a typed-in
 * transaction would. Only the category is taken from it.
 */
export async function ruleCategory(tx: { account: string; date: string; amount: number; payee: string | null }) {
  try {
    const after = (await send('rules-run', { transaction: { ...tx, id: 'temp-receipt', category: null } } as never)) as { category?: string | null };
    return after?.category ?? null;
  } catch {
    return null;
  }
}

/**
 * Makes the transaction for a scan, links the receipt to it, and returns its
 * id. `payee` is an existing payee's id; with none, one is made from the
 * store's name. It stays uncleared until the bank's charge comes, unless
 * nothing is coming (an account bank sync doesn't fill).
 */
export async function addReceiptTransaction(
  scan: Scan,
  { account, category, payee, cleared }: { account: string; category: string | null; payee: string | null; cleared: boolean },
) {
  const payeeId = payee ?? ((await send('payee-create', { name: scan.merchant })) as string);
  const id = crypto.randomUUID();
  await send('transactions-batch-update', {
    added: [{ id, account, date: scan.date, amount: -scan.total, payee: payeeId, category, cleared }],
  } as never);
  await saveLink(id, { ...scanReceipt(scan), created: true });
  return id;
}

/** A scan that looks like one already in the budget: same total, close day, same store. */
export function looksScanned(scan: Pick<Scan, 'merchant' | 'date' | 'total'>, others: ReadonlyArray<Pick<Scan, 'merchant' | 'date' | 'total'>>) {
  return others.some(
    o => o.total === scan.total && Math.abs(days(o.date, scan.date)) <= 2 && (nameScore({ merchant: scan.merchant, domain: '' }, o.merchant) >= 0.5 || !o.merchant || !scan.merchant),
  );
}

// ---- Receipts waiting for the bank ----

export type ReceiptTx = {
  id: string;
  account: string;
  date: string;
  amount: number;
  cleared: boolean;
  reconciled: boolean;
  imported_id: string | null;
  imported_payee: string | null;
  is_parent: boolean;
  category: string | null;
  payee: string | null;
};

export type Waiting = { tx: ReceiptTx; link: ReceiptLink };

/** A receipt transaction that the bank hasn't confirmed yet. */
export function isWaiting(tx: Pick<ReceiptTx, 'cleared' | 'reconciled'>, link: ReceiptLink | null | undefined) {
  return !!link && link.source === 'scan' && !!link.created && !tx.cleared && !tx.reconciled;
}

/** The waiting receipt as a scan, for the scan matcher; its id is the transaction's. */
export function asScan(w: Waiting): Scan {
  return {
    id: w.tx.id,
    merchant: w.link.merchant,
    date: w.link.date,
    total: w.link.total,
    tip: w.link.tip ?? null,
    tipAdded: !!w.link.tipAdded,
    createdAt: w.link.scannedAt ?? 0,
    photo: !!w.link.photo,
    skip: w.link.skip,
  };
}

/** A bank transaction that could be a waiting receipt's charge. */
export type BankTx = MatchTx & {
  account: string;
  imported_id: string | null;
  cleared: boolean;
  category: string | null;
  payee: string | null;
  notes: string | null;
  is_parent: boolean;
  transfer_id: string | null;
};

/**
 * Which bank charges are which waiting receipts: each pair to merge now, and
 * for the rest, the charges that could be it. Only charges from the bank, in
 * the same account, not linked to another receipt, can be one.
 */
export function planMerges(waiting: ReadonlyArray<Waiting>, bank: ReadonlyArray<BankTx>, taken: ReadonlySet<string>) {
  const pairs: Array<{ waiting: Waiting; bank: BankTx }> = [];
  const choices = new Map<string, BankTx[]>();
  const usable = bank.filter(b => b.imported_id && !b.is_parent && !b.transfer_id && b.amount < 0);
  const byId = new Map(usable.map(b => [b.id, b]));
  const accounts = new Set(waiting.map(w => w.tx.account));
  for (const account of accounts) {
    const here = waiting.filter(w => w.tx.account === account);
    const txs = usable.filter(b => b.account === account && !here.some(w => w.tx.id === b.id));
    const result = matchScans(here.map(asScan), txs, taken);
    for (const { scan, tx } of result.pairs) {
      const w = here.find(x => x.tx.id === scan.id)!;
      pairs.push({ waiting: w, bank: byId.get(tx.id)! });
    }
    for (const [id, list] of result.choices) choices.set(id, list.map(t => byId.get(t.id)!));
  }
  return { pairs, choices };
}

/** Waiting receipt transactions, with the bank charges around them. */
export async function loadWaiting() {
  const { links } = await loadLinks();
  const created = [...links.entries()].filter(([, l]) => l.source === 'scan' && l.created);
  if (created.length === 0) return { waiting: [] as Waiting[], links };
  const { data } = (await aqlQuery(
    q('transactions')
      .filter({ id: { $oneof: created.map(([id]) => id) } })
      .select(['id', 'account', 'date', 'amount', 'cleared', 'reconciled', 'imported_id', 'imported_payee', 'is_parent', 'category', 'payee']),
  )) as { data: ReceiptTx[] };
  const waiting = data.filter(tx => isWaiting(tx, links.get(tx.id))).map(tx => ({ tx, link: links.get(tx.id)! }));
  return { waiting, links };
}

export async function bankChargesAround(waiting: ReadonlyArray<Waiting>): Promise<BankTx[]> {
  if (waiting.length === 0) return [];
  const dates = waiting.map(w => w.link.date).sort();
  const { data } = (await aqlQuery(
    q('transactions')
      .filter({
        date: { $gte: shiftDay(dates[0], -3), $lte: shiftDay(dates[dates.length - 1], 11) },
        account: { $oneof: [...new Set(waiting.map(w => w.tx.account))] },
        is_child: false,
        amount: { $lt: 0 },
      })
      .select(['id', 'date', 'amount', 'account', 'imported_id', 'imported_payee', 'cleared', 'category', 'payee', 'notes', 'is_parent', 'transfer_id', { payeeName: 'payee.name' }]),
  )) as {
    data: Array<Omit<BankTx, 'importedPayee'> & { imported_payee: string | null }>;
  };
  return data.map(d => ({ ...d, importedPayee: d.imported_payee }));
}

/**
 * Folds a bank charge into a waiting receipt's transaction: the bank's id,
 * payee text, amount and cleared mark move onto it, the copy is deleted, and
 * what was there before is kept on the link so it can be put back.
 */
export async function mergeInto(w: Waiting, bank: BankTx) {
  const diff = bank.amount - w.tx.amount;
  const updated: Array<Record<string, unknown>> = [
    {
      id: w.tx.id,
      amount: bank.amount,
      imported_id: bank.imported_id,
      imported_payee: bank.importedPayee,
      cleared: bank.cleared,
      ...(w.tx.category || !bank.category ? {} : { category: bank.category }),
    },
  ];
  if (w.tx.is_parent && diff !== 0) {
    // A split keeps adding up: the difference (a tip, say) goes to its biggest line.
    const { data } = (await aqlQuery(
      q('transactions').filter({ parent_id: w.tx.id }).options({ splits: 'all' }).select(['id', 'amount']),
    )) as { data: Array<{ id: string; amount: number }> };
    const biggest = [...data].sort((a, b) => a.amount - b.amount)[0];
    if (biggest) updated.push({ id: biggest.id, amount: biggest.amount + diff });
  }
  await send('transactions-batch-update', { updated, deleted: [{ id: bank.id }] } as never);
  const link: ReceiptLink = {
    ...w.link,
    ...(-bank.amount !== w.link.total ? { charged: -bank.amount } : {}),
    merged: {
      before: { amount: w.tx.amount, imported_id: w.tx.imported_id, imported_payee: w.tx.imported_payee, cleared: w.tx.cleared, category: w.tx.category },
      bank: {
        account: bank.account,
        date: bank.date,
        amount: bank.amount,
        payee: bank.payee,
        imported_id: bank.imported_id,
        imported_payee: bank.importedPayee,
        cleared: bank.cleared,
        category: bank.category,
        notes: bank.notes,
      },
    },
  };
  await send('notes-save', { id: `${NOTE_PREFIX}${w.tx.id}`, note: JSON.stringify(link) });
}

let merging: Promise<number> | null = null;

/** Merges every waiting receipt whose bank charge clearly arrived; returns how many. */
export function mergeWaiting(): Promise<number> {
  merging ??= (async () => {
    const { waiting, links } = await loadWaiting();
    if (waiting.length === 0) return 0;
    const bank = await bankChargesAround(waiting);
    const { pairs } = planMerges(waiting, bank, new Set(links.keys()));
    for (const { waiting: w, bank: b } of pairs) await mergeInto(w, b);
    return pairs.length;
  })().finally(() => {
    merging = null;
  });
  return merging;
}

/**
 * Undoes a merge: the receipt's transaction gets back what it had, the bank's
 * charge comes back on its own, and that charge isn't merged into it again.
 */
export async function unmerge(transactionId: string, link: ReceiptLink) {
  const merged = link.merged;
  if (!merged) return;
  const copy = crypto.randomUUID();
  await send('transactions-batch-update', {
    updated: [{ id: transactionId, ...merged.before }],
    added: [{ id: copy, ...merged.bank }],
  } as never);
  const { merged: _gone, charged: _charged, ...rest } = link;
  await saveLink(transactionId, { ...rest, skip: [...(link.skip ?? []), copy] }, link.manual);
}

/** Merges a waiting receipt with a charge the person picked. */
export async function mergeWith(w: Waiting, bank: BankTx) {
  await mergeInto(w, bank);
}

// ---- Receipts that never get a charge ----

export type Stage = 'ask' | 'warn' | 'remove' | null;

/** How long a waiting receipt has gone without its charge, on a linked account. */
export function cleanupStage(receiptDate: string, today: string, { linked, kept }: { linked: boolean; kept: boolean }): Stage {
  if (!linked || kept) return null;
  const age = days(receiptDate, today);
  if (age >= REMOVE_DAYS) return 'remove';
  if (age >= WARN_DAYS) return 'warn';
  if (age >= ASK_DAYS) return 'ask';
  return null;
}

/** The day an unanswered receipt is removed. */
export function removalDay(receiptDate: string) {
  return shiftDay(receiptDate, REMOVE_DAYS);
}

/** "Keep it": the charge may still come, but don't ask again or remove it. */
export async function keepWaiting(transactionId: string, link: ReceiptLink) {
  await saveLink(transactionId, { ...link, kept: true }, link.manual);
}

/** "Paid cash": moves it to the account it was paid from, where nothing more is coming. */
export async function paidFrom(transactionId: string, link: ReceiptLink, account: string) {
  await send('transactions-batch-update', { updated: [{ id: transactionId, account, cleared: true }] } as never);
  await saveLink(transactionId, { ...link, kept: true }, link.manual);
}

/** The note a removed receipt leaves, so undoing the removal can bring the link back. */
export function removedNote(link: ReceiptLink) {
  return JSON.stringify({ removed: true, link });
}

export function parseRemoved(note: string | null | undefined): ReceiptLink | null {
  try {
    const value = note ? (JSON.parse(note) as { removed?: boolean; link?: ReceiptLink }) : null;
    return value?.removed && value.link ? value.link : null;
  } catch {
    return null;
  }
}

/** Removes receipt transactions that never got a charge; returns what was removed, for Recent changes. */
export async function removeWaiting(list: ReadonlyArray<Waiting>) {
  if (list.length === 0) return [];
  const ids = list.map(w => w.tx.id);
  const { data } = (await aqlQuery(q('transactions').filter({ id: { $oneof: ids } }).options({ splits: 'all' }).select('*'))) as {
    data: Array<Record<string, unknown> & { id: string; parent_id?: string | null }>;
  };
  const rows = data.filter(d => ids.includes(d.id) || (d.parent_id && ids.includes(d.parent_id)));
  await send('transactions-batch-update', { deleted: ids.map(id => ({ id })) } as never);
  for (const w of list) await send('notes-save', { id: `${NOTE_PREFIX}${w.tx.id}`, note: removedNote(w.link) });
  return rows;
}
