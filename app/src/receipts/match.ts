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

function days(from: string, to: string) {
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
  const payeeWords = new Set(words(payee));
  if (merchant.length === 0 || payeeWords.size === 0) return 0;
  const shared = merchant.filter(w => payeeWords.has(w) || [...payeeWords].some(p => p.length >= 4 && (p.startsWith(w) || w.startsWith(p))));
  return shared.length / merchant.length;
}

export type Pairing = { receipt: Receipt; tx: MatchTx; score: number };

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
  return pairs;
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
