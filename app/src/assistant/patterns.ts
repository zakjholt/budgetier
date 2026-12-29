// Patterns in transactions that the assistant's skills point out, with no
// engine here so they can be tested on their own: charges that look doubled,
// charges much bigger than a payee's usual, payees that are one shop under
// several bank names, and payees always filed the same way.
import { daysBetween } from '../screens/bills/recurring';

/** A transaction, amounts in cents, negative for money out. */
export type Tx = { id: string; date: string; amount: number; payee: string | null; account: string; category: string | null };

/** Two charges from one payee for the same amount on one account within `days` days. */
export function findDoubles(txs: readonly Tx[], days = 3): Array<{ ids: [string, string]; payee: string; amount: number; dates: [string, string] }> {
  const out: Array<{ ids: [string, string]; payee: string; amount: number; dates: [string, string] }> = [];
  const groups = new Map<string, Tx[]>();
  for (const t of txs) {
    if (!t.payee || t.amount >= 0) continue;
    const key = `${t.payee}|${t.account}|${t.amount}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : 1));
    for (let i = 1; i < sorted.length; i++) {
      const [a, b] = [sorted[i - 1], sorted[i]];
      if (daysBetween(a.date, b.date) <= days) out.push({ ids: [a.id, b.id], payee: a.payee!, amount: -a.amount, dates: [a.date, b.date] });
    }
  }
  return out.sort((a, b) => b.amount - a.amount);
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * Recent charges at least `times` the payee's usual (its median charge before
 * them), for payees with at least 4 earlier charges. Small amounts are left out.
 */
export function findOutliers(recent: readonly Tx[], history: readonly Tx[], times = 2.5, floor = 2000): Array<{ id: string; payee: string; amount: number; usual: number; date: string }> {
  const before = new Map<string, number[]>();
  const recentIds = new Set(recent.map(t => t.id));
  for (const t of history) {
    if (!t.payee || t.amount >= 0 || recentIds.has(t.id)) continue;
    before.set(t.payee, [...(before.get(t.payee) ?? []), -t.amount]);
  }
  const out: Array<{ id: string; payee: string; amount: number; usual: number; date: string }> = [];
  for (const t of recent) {
    if (!t.payee || t.amount >= 0) continue;
    const past = before.get(t.payee);
    if (!past || past.length < 4) continue;
    const usual = Math.round(median(past));
    if (-t.amount >= floor && -t.amount >= usual * times) out.push({ id: t.id, payee: t.payee, amount: -t.amount, usual, date: t.date });
  }
  return out.sort((a, b) => b.amount / b.usual - a.amount / a.usual);
}

/** Card processors that put their own name in front of the shop's. */
const PREFIXES = new Set(['sq', 'tst', 'pp', 'sp', 'py', 'paypal', 'pos', 'ach', 'debit', 'purchase', 'checkcard', 'dd', 'ckcd']);

/**
 * What's left of a bank's payee name once store numbers, card processors and
 * punctuation are taken off: "SQ *BLUE BOTTLE #123" and "Blue Bottle 0456"
 * both read "blue bottle". Null when too little is left to go by.
 */
export function payeeKey(name: string): string | null {
  const words = name
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2);
  while (words.length && PREFIXES.has(words[0])) words.shift();
  const key = words.slice(0, 2).join(' ');
  return key.replace(/\s/g, '').length >= 4 ? key : null;
}

/** Payees that look like one shop under several names, each with how often it was used, busiest first. */
export function payeeFamilies(payees: ReadonlyArray<{ id: string; name: string; count: number }>): Array<{ key: string; payees: Array<{ id: string; name: string; count: number }> }> {
  const groups = new Map<string, Array<{ id: string; name: string; count: number }>>();
  for (const p of payees) {
    const key = payeeKey(p.name);
    if (!key || p.count < 1) continue;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([key, list]) => ({ key, payees: [...list].sort((a, b) => b.count - a.count || a.name.length - b.name.length) }))
    .sort((a, b) => b.payees.reduce((s, p) => s + p.count, 0) - a.payees.reduce((s, p) => s + p.count, 0));
}

/** Payees filed the same way every time, at least `min` times, with no rule yet. */
export function steadyPayees(txs: readonly Tx[], withRule: ReadonlySet<string>, min = 3): Array<{ payee: string; category: string; count: number }> {
  const byPayee = new Map<string, Map<string, number>>();
  for (const t of txs) {
    if (!t.payee || !t.category || withRule.has(t.payee)) continue;
    const cats = byPayee.get(t.payee) ?? new Map<string, number>();
    cats.set(t.category, (cats.get(t.category) ?? 0) + 1);
    byPayee.set(t.payee, cats);
  }
  const out: Array<{ payee: string; category: string; count: number }> = [];
  for (const [payee, cats] of byPayee) {
    if (cats.size !== 1) continue;
    const [[category, count]] = [...cats];
    if (count >= min) out.push({ payee, category, count });
  }
  return out.sort((a, b) => b.count - a.count);
}
