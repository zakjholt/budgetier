// The month in four answers: pure sums over a month's transactions, so the
// Reports cards can say how much was kept, how the plan went, what was
// different from a usual month and whether you're getting ahead.
//
// Amounts are integer cents. Spending is positive (money out), income is
// positive (money in). Transfers between budget accounts are left out by the
// query, so every row here either earns, spends or moves money off budget.

import * as monthUtils from '@actual-app/core/shared/months';

export type ReportTx = { date: string; category: string | null; amount: number; payee: string | null };

/** Category id for spending that has no category yet. */
export const UNCATEGORIZED = 'uncategorized';

export type MonthSums = {
  income: number;
  spending: number;
  /** Spending per category id (or UNCATEGORIZED), positive for money out. */
  byCategory: Map<string, number>;
};

const monthOf = (date: string) => date.slice(0, 7);
const dayOf = (date: string) => Number(date.slice(8, 10));

/**
 * Sums for one month. With uptoDay, only days 1..uptoDay count, so a month
 * in progress can be held against the same days of earlier months.
 */
export function monthSums(txs: readonly ReportTx[], incomeIds: ReadonlySet<string>, month: string, uptoDay?: number): MonthSums {
  const out: MonthSums = { income: 0, spending: 0, byCategory: new Map() };
  for (const tx of txs) {
    if (monthOf(tx.date) !== month) continue;
    if (uptoDay != null && dayOf(tx.date) > uptoDay) continue;
    if (tx.category ? incomeIds.has(tx.category) : tx.amount > 0) {
      out.income += tx.amount;
      continue;
    }
    const key = tx.category ?? UNCATEGORIZED;
    out.spending -= tx.amount;
    out.byCategory.set(key, (out.byCategory.get(key) ?? 0) - tx.amount);
  }
  return out;
}

/** The first month that has any transaction, or null. */
export function firstMonth(txs: readonly ReportTx[]): string | null {
  let first: string | null = null;
  for (const tx of txs) {
    const m = monthOf(tx.date);
    if (!first || m < first) first = m;
  }
  return first;
}

/** Up to twelve finished months before `month`, newest first, none before `earliest`. */
export function usualMonths(month: string, earliest: string | null, count = 12): string[] {
  if (!earliest) return [];
  const out: string[] = [];
  for (let m = monthUtils.subMonths(month, 1); out.length < count && m >= earliest; m = monthUtils.subMonths(m, 1)) {
    out.push(m);
  }
  return out;
}

/** How far into the month a report is: the day to compare up to, or null when the month is over. */
export function dayCutoff(month: string, today: string): number | null {
  if (month !== monthOf(today)) return null;
  return dayOf(today);
}

export type Kept = {
  income: number;
  spending: number;
  kept: number;
  /** Kept as a share of income, 0..1 (negative when more went out), or null with no income. */
  rate: number | null;
  /** The share kept across the usual months, or null without history or income. */
  usualRate: number | null;
};

export function keptReport(txs: readonly ReportTx[], incomeIds: ReadonlySet<string>, month: string, usual: readonly string[]): Kept {
  const now = monthSums(txs, incomeIds, month);
  const kept = now.income - now.spending;
  let inSum = 0;
  let outSum = 0;
  for (const m of usual) {
    const s = monthSums(txs, incomeIds, m);
    inSum += s.income;
    outSum += s.spending;
  }
  return {
    income: now.income,
    spending: now.spending,
    kept,
    rate: now.income > 0 ? kept / now.income : null,
    usualRate: usual.length > 0 && inSum > 0 ? (inSum - outSum) / inSum : null,
  };
}

export type Change = { category: string; now: number; usual: number; delta: number };

/** The fewest finished months that make a usual month worth comparing with. */
export const MIN_HISTORY = 3;

/**
 * Categories that moved most against a usual month, biggest first. A month in
 * progress is held against the same days of the usual months. Small moves
 * (under 10.00 or 15% of usual) don't count.
 */
export function changes(
  txs: readonly ReportTx[],
  incomeIds: ReadonlySet<string>,
  month: string,
  usual: readonly string[],
  uptoDay: number | null,
  limit = 3,
): Change[] {
  if (usual.length < MIN_HISTORY) return [];
  const now = monthSums(txs, incomeIds, month, uptoDay ?? undefined).byCategory;
  const totals = new Map<string, number>();
  for (const m of usual) {
    const day = uptoDay == null ? undefined : Math.min(uptoDay, monthUtils.getDay(monthUtils.lastDayOfMonth(m)));
    for (const [cat, v] of monthSums(txs, incomeIds, m, day).byCategory) totals.set(cat, (totals.get(cat) ?? 0) + v);
  }
  const cats = new Set([...now.keys(), ...totals.keys()]);
  const out: Change[] = [];
  for (const cat of cats) {
    const n = now.get(cat) ?? 0;
    const u = Math.round((totals.get(cat) ?? 0) / usual.length);
    const delta = n - u;
    if (Math.abs(delta) < Math.max(1000, Math.abs(u) * 0.15)) continue;
    out.push({ category: cat, now: n, usual: u, delta });
  }
  out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return out.slice(0, limit);
}

export type PlanNumbers = { budgeted: number; spent: number; balance: number };
export type PlanRow = PlanNumbers & { id: string; over: boolean; used: number | null };

/**
 * Expense categories with a plan or spending this month: the ones over plan
 * first (most over first), then the rest by how much of their money is used.
 */
export function planRows(ids: readonly string[], numbers: ReadonlyMap<string, PlanNumbers>): PlanRow[] {
  const rows: PlanRow[] = [];
  for (const id of ids) {
    const n = numbers.get(id);
    if (!n || (n.budgeted === 0 && n.spent === 0)) continue;
    const available = n.balance + n.spent;
    rows.push({ ...n, id, over: n.balance < 0, used: available > 0 ? n.spent / available : null });
  }
  rows.sort((a, b) => {
    if (a.over !== b.over) return a.over ? -1 : 1;
    if (a.over) return a.balance - b.balance;
    return (b.used ?? 0) - (a.used ?? 0);
  });
  return rows;
}

/** Monthly spending in one category for each month given (oldest first). */
export function categoryMonths(txs: readonly ReportTx[], category: string, months: readonly string[]): number[] {
  const index = new Map(months.map((m, i) => [m, i]));
  const out = months.map(() => 0);
  for (const tx of txs) {
    if ((tx.category ?? UNCATEGORIZED) !== category) continue;
    const i = index.get(monthOf(tx.date));
    if (i != null) out[i] -= tx.amount;
  }
  return out;
}

/** Where the money in one category went this month, biggest first. */
export function topPayees(txs: readonly ReportTx[], category: string, month: string, limit = 5) {
  const sums = new Map<string | null, { amount: number; count: number }>();
  for (const tx of txs) {
    if ((tx.category ?? UNCATEGORIZED) !== category || monthOf(tx.date) !== month) continue;
    const s = sums.get(tx.payee) ?? { amount: 0, count: 0 };
    s.amount -= tx.amount;
    s.count += 1;
    sums.set(tx.payee, s);
  }
  return [...sums.entries()]
    .map(([payee, s]) => ({ payee, ...s }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, limit);
}

/** How many transactions a category has in a month. */
export function countIn(txs: readonly ReportTx[], category: string, month: string) {
  return txs.filter(tx => (tx.category ?? UNCATEGORIZED) === category && monthOf(tx.date) === month).length;
}
