// Pairs receipts with bank transactions. A pair needs the exact amount (a
// charge for an order, money back for a refund), a date close to the email's
// and a payee that looks like the store. Each receipt and each transaction is
// used at most once; the closest dates win.
import type { Receipt } from './parse';

export type MatchTx = {
  id: string;
  date: string;
  /** Actual's integer amount: cents, negative for money out. */
  amount: number;
  payeeName: string | null;
  importedPayee: string | null;
  account?: string;
};

const DAY = 86400000;

export function days(from: string, to: string) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);
}

// Words that say nothing about which store it was.
const STOP = new Set([
  'com', 'www', 'inc', 'llc', 'ltd', 'co', 'corp', 'the', 'and', 'store', 'stores', 'shop', 'online', 'order', 'orders',
  'payment', 'payments', 'purchase', 'pos', 'debit', 'credit', 'card', 'visa', 'mastercard', 'ach', 'web', 'mobile',
  'us', 'usa', 'na', 'mktp', 'marketplace', 'digital', 'services', 'service', 'pay', 'paypal', 'sq', 'tst', 'help',
]);

// Bank descriptions shorten some stores' names.
const ALIASES: Record<string, string[]> = {
  amazon: ['amzn', 'amazon', 'prime'],
  walmart: ['wal-mart', 'walmart', 'wm supercenter', 'wmt'],
  target: ['target', 'tgt'],
  apple: ['apple', 'itunes'],
  google: ['google'],
  uber: ['uber'],
  doordash: ['doordash', 'dd doordash', 'dd *'],
  costco: ['costco'],
  bestbuy: ['best buy', 'bestbuy', 'bby'],
  homedepot: ['home depot', 'homedepot', 'the home depot'],
  lowes: ["lowe's", 'lowes'],
};

export function words(s: string | null | undefined) {
  return (s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(w => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));
}

/** How well a payee looks like the store: 0 (not at all) to 1. */
export function nameScore(receipt: Pick<Receipt, 'merchant' | 'domain'>, payee: string) {
  const text = payee.toLowerCase();
  const squashed = text.replace(/[^a-z0-9]+/g, '');
  const stem = receipt.domain.split('.')[0] ?? '';
  const aliases = ALIASES[stem] ?? [];
  if (aliases.some(a => text.includes(a))) return 1;
  if (stem.length >= 3 && squashed.includes(stem)) return 1;
  const merchant = words(receipt.merchant);
  const joined = merchant.join('');
  if (joined.length >= 4 && squashed.includes(joined)) return 1;
  const payeeList = words(payee);
  // Banks cut long names short: "Stayhomeclu St" for stayhomeclub.com.
  for (const w of payeeList) {
    if (w.length >= 6 && ((stem.length > w.length && stem.startsWith(w)) || (joined.length > w.length && joined.startsWith(w)))) return 1;
  }
  const payeeWords = new Set(payeeList);
  if (merchant.length === 0 || payeeWords.size === 0) return 0;
  const shared = merchant.filter(w => payeeWords.has(w) || [...payeeWords].some(p => p.length >= 4 && (p.startsWith(w) || w.startsWith(p))));
  return shared.length / merchant.length;
}

export type Pairing = { receipt: Receipt; tx: MatchTx; score: number };

const PAY_IN_4 = /\bpay\s*in\s*4\b|\bpayin4\b/i;

function payeeScore(receipt: Receipt, tx: MatchTx) {
  return Math.max(nameScore(receipt, tx.payeeName ?? ''), nameScore(receipt, tx.importedPayee ?? ''));
}

export function windowFor(kind: Receipt['kind']) {
  // Stores often charge when the order ships, days after the email; banks
  // can also post a day or two before the email arrives.
  return kind === 'refund' ? { before: 3, after: 14 } : { before: 3, after: 21 };
}

export function matchReceipts(receipts: Receipt[], txs: MatchTx[], taken: Set<string> = new Set()): Pairing[] {
  const options: Pairing[] = [];
  for (const receipt of receipts) {
    const sign = receipt.kind === 'refund' ? 1 : -1;
    const { before, after } = windowFor(receipt.kind);
    for (const tx of txs) {
      if (taken.has(tx.id) || tx.amount !== sign * receipt.total) continue;
      const gap = days(receipt.date, tx.date);
      if (gap < -before || gap > after) continue;
      const name = Math.max(nameScore(receipt, tx.payeeName ?? ''), nameScore(receipt, tx.importedPayee ?? ''));
      if (name < 0.5) continue;
      options.push({ receipt, tx, score: name * 10 - Math.abs(gap) * 0.25 });
    }
  }
  options.sort((a, b) => b.score - a.score);
  const usedTx = new Set<string>();
  const usedReceipt = new Set<string>();
  const pairs: Pairing[] = [];
  for (const option of options) {
    if (usedTx.has(option.tx.id) || usedReceipt.has(option.receipt.messageId)) continue;
    usedTx.add(option.tx.id);
    usedReceipt.add(option.receipt.messageId);
    pairs.push(option);
  }

  // Pass 2, on what is left: an order paid in two charges, and PayPal's Pay in 4.
  const free = (tx: MatchTx) => !taken.has(tx.id) && !usedTx.has(tx.id) && tx.amount < 0;
  const left = () => receipts.filter(r => r.kind === 'order' && !usedReceipt.has(r.messageId));
  const emit = (receipt: Receipt, tx: MatchTx) => {
    usedTx.add(tx.id);
    pairs.push({ receipt: { ...receipt, charged: Math.abs(tx.amount) }, tx, score: payeeScore(receipt, tx) * 10 - Math.abs(days(receipt.date, tx.date)) * 0.25 });
  };

  const { before, after } = windowFor('order');
  const splitsOf = (receipt: Receipt) => {
    const near = txs.filter(tx => {
      const gap = days(receipt.date, tx.date);
      return free(tx) && gap >= -before && gap <= after && payeeScore(receipt, tx) >= 0.5;
    });
    const found: Array<[MatchTx, MatchTx]> = [];
    for (let i = 0; i < near.length; i++) {
      for (let j = i + 1; j < near.length; j++) {
        if (Math.abs(days(near[i].date, near[j].date)) <= 2 && near[i].amount + near[j].amount === -receipt.total) found.push([near[i], near[j]]);
      }
    }
    return found;
  };
  const splits = left().map(receipt => ({ receipt, found: splitsOf(receipt) }));
  for (const { receipt, found } of splits) {
    if (found.length !== 1) continue;
    const [a, b] = found[0];
    // Another receipt could be the same two charges: leave them for a person.
    const contested = splits.some(o => o.receipt !== receipt && o.found.some(([x, y]) => x.id === a.id && y.id === b.id));
    if (contested || usedTx.has(a.id) || usedTx.has(b.id)) continue;
    usedReceipt.add(receipt.messageId);
    emit(receipt, a);
    emit(receipt, b);
  }

  for (const receipt of left()) {
    if (receipt.total < 400) continue;
    const quarter = receipt.total / 4;
    const gap = (tx: MatchTx) => days(receipt.date, tx.date);
    const plan = txs.filter(
      tx => free(tx) && (PAY_IN_4.test(tx.payeeName ?? '') || PAY_IN_4.test(tx.importedPayee ?? '')) && Math.abs(Math.abs(tx.amount) - quarter) <= 1,
    );
    if (!plan.some(tx => gap(tx) >= -1 && gap(tx) <= 7)) continue;
    const installments = plan
      .filter(tx => gap(tx) >= -1 && gap(tx) <= 49)
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .slice(0, 4);
    // Only when no other waiting receipt could be paid by the same installments.
    const ambiguous = left().some(
      o => o.messageId !== receipt.messageId && Math.abs(days(receipt.date, o.date)) <= 14 && installments.some(tx => Math.abs(o.total / 4 - Math.abs(tx.amount)) <= 1),
    );
    if (ambiguous) continue;
    usedReceipt.add(receipt.messageId);
    for (const tx of installments) emit(receipt, tx);
  }
  return pairs;
}

/** Stores that take payment for other stores: their emails echo the store's own. */
export const PAYMENT_RAILS = new Set(['paypal.com', 'synchrony.com', 'venmo.com', 'stripe.com', 'squareup.com', 'shop.app']);

const isGeneric = (r: Receipt) => /^(?:paypal|service paypal)$/i.test(r.merchant.trim());

/**
 * The receipts still waiting for a transaction: not linked, dismissed or
 * hidden, and without the duplicates one purchase sends: the same order
 * emailed twice, or a payment service's receipt for what the store (or an
 * already linked receipt) covers.
 */
export function filterOpenReceipts(receipts: Receipt[], linked: Iterable<Receipt>, dismissed: Set<string>, hidden: Set<string>): Receipt[] {
  const linkedList = [...linked];
  const linkedIds = new Set(linkedList.map(r => r.messageId));
  let open = receipts.filter(r => !linkedIds.has(r.messageId) && !dismissed.has(r.messageId) && !hidden.has(r.messageId));

  // One order, one receipt. Refunds of the same order are told apart by amount.
  const orderKey = (r: Receipt) => (r.orderId ? `${r.domain}|${r.orderId}|${r.kind}${r.kind === 'refund' ? `|${r.total}` : ''}` : null);
  const linkedOrders = new Set(linkedList.map(orderKey));
  const invoice = (r: Receipt) => /\binvoice\b/i.test(r.subject);
  const better = (a: Receipt, b: Receipt) =>
    invoice(a) !== invoice(b) ? invoice(b) : !!a.label !== !!b.label ? !!a.label : a.date < b.date;
  const canonical = new Map<string, Receipt>();
  for (const r of open) {
    const key = orderKey(r);
    const current = key ? canonical.get(key) : undefined;
    if (key && (!current || better(r, current))) canonical.set(key, r);
  }
  open = open.filter(r => {
    const key = orderKey(r);
    return !key || (!linkedOrders.has(key) && canonical.get(key) === r);
  });

  // An invoice email with no order email of its own: the store's order
  // confirmation (no order number) for the same charge already covers it.
  const sameCharge = (a: Receipt, b: Receipt) => a.domain === b.domain && a.kind === b.kind && a.total === b.total && Math.abs(days(a.date, b.date)) <= 3;
  const plain = open.filter(r => !invoice(r));
  open = open.filter(r => !invoice(r) || !(linkedList.some(l => sameCharge(r, l)) || plain.some(o => sameCharge(r, o))));

  // A payment service's email for a charge that is already covered.
  const same = (a: Receipt, b: Receipt, gap: number) => a.kind === b.kind && a.total === b.total && Math.abs(days(a.date, b.date)) <= gap;
  const own = open.filter(r => !PAYMENT_RAILS.has(r.domain));
  const covered = new Set(open.filter(r => PAYMENT_RAILS.has(r.domain) && (linkedList.some(l => same(r, l, 3)) || own.some(o => same(r, o, 3)))));
  // Two emails from the same service for one charge: keep the one that names the store.
  const kept: Receipt[] = [];
  const rails = open
    .filter(r => PAYMENT_RAILS.has(r.domain) && !covered.has(r))
    .map((r, index) => ({ r, index }))
    .sort((a, b) => Number(isGeneric(a.r)) - Number(isGeneric(b.r)) || (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : a.index - b.index));
  for (const { r } of rails) {
    if (kept.some(k => k.domain === r.domain && same(r, k, 2))) covered.add(r);
    else kept.push(r);
  }
  return open.filter(r => !covered.has(r));
}

/** Transactions a person could link a receipt to by hand: same direction, near in time. */
export function candidatesFor(receipt: Receipt, txs: MatchTx[], taken: Set<string> = new Set()) {
  const sign = receipt.kind === 'refund' ? 1 : -1;
  return txs
    .filter(tx => !taken.has(tx.id) && Math.sign(tx.amount) === sign)
    .map(tx => {
      const gap = Math.abs(days(receipt.date, tx.date));
      const name = Math.max(nameScore(receipt, tx.payeeName ?? ''), nameScore(receipt, tx.importedPayee ?? ''));
      const amount = Math.abs(Math.abs(tx.amount) - receipt.total) / Math.max(receipt.total, 1);
      return { tx, rank: name * 3 - gap * 0.2 - amount * 5 + (amount === 0 ? 3 : 0), gap };
    })
    .filter(c => c.gap <= 30)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 12)
    .map(c => c.tx);
}
