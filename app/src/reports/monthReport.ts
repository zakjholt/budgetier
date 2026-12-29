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

export type Change = { category: string; now: number; usual: number; delta: number; wholeMonth: boolean };

/** The fewest finished months that make a usual month worth comparing with. */
export const MIN_HISTORY = 3;

/**
 * Categories that moved most against a usual month, biggest first. Small
 * moves (under 10.00 or 15% of usual) don't count. A month in progress is
 * held against the same days of the usual months, except for categories paid
 * only once or twice in a usual month: their timing says nothing, so they're
 * held against a usual whole month, and only count once they're above it.
 * Categories in `skip` (bills) are left out.
 */
export function changes(
  txs: readonly ReportTx[],
  incomeIds: ReadonlySet<string>,
  month: string,
  usual: readonly string[],
  uptoDay: number | null,
  limit = 3,
  skip: ReadonlySet<string> = new Set(),
): Change[] {
  if (usual.length < MIN_HISTORY) return [];
  const now = monthSums(txs, incomeIds, month, uptoDay ?? undefined).byCategory;
  const toDay = new Map<string, number>();
  const whole = new Map<string, number>();
  const payments = new Map<string, number>();
  const months = new Set(usual);
  for (const m of usual) {
    const day = uptoDay == null ? undefined : Math.min(uptoDay, monthUtils.getDay(monthUtils.lastDayOfMonth(m)));
    for (const [cat, v] of monthSums(txs, incomeIds, m, day).byCategory) toDay.set(cat, (toDay.get(cat) ?? 0) + v);
    if (uptoDay != null) for (const [cat, v] of monthSums(txs, incomeIds, m).byCategory) whole.set(cat, (whole.get(cat) ?? 0) + v);
  }
  if (uptoDay != null) {
    for (const tx of txs) {
      if (!months.has(monthOf(tx.date)) || (tx.category ? incomeIds.has(tx.category) : tx.amount > 0)) continue;
      const key = tx.category ?? UNCATEGORIZED;
      payments.set(key, (payments.get(key) ?? 0) + 1);
    }
  }
  const cats = new Set([...now.keys(), ...toDay.keys()]);
  const out: Change[] = [];
  for (const cat of cats) {
    if (skip.has(cat)) continue;
    const n = now.get(cat) ?? 0;
    const lumpy = uptoDay != null && (payments.get(cat) ?? 0) / usual.length <= 2;
    const u = Math.round(((lumpy ? whole : toDay).get(cat) ?? 0) / usual.length);
    const delta = n - u;
    if (lumpy && delta <= 0) continue;
    if (Math.abs(delta) < Math.max(1000, Math.abs(u) * 0.15)) continue;
    out.push({ category: cat, now: n, usual: u, delta, wholeMonth: uptoDay == null || lumpy });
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

/**
 * Categories that look like bills: in the usual months most of their money
 * goes to payees paid about once a month for about the same amount (rent, a
 * loan, utilities, subscriptions), not shops visited again and again.
 */
export function billCategories(txs: readonly ReportTx[], incomeIds: ReadonlySet<string>, usual: readonly string[]): Set<string> {
  const out = new Set<string>();
  if (usual.length < 2) return out;
  const months = new Set(usual);
  // category -> payee -> month -> spent, and category -> transaction count.
  const spent = new Map<string, Map<string, Map<string, number>>>();
  const counts = new Map<string, number>();
  const payments = new Map<string, number[]>();
  for (const tx of txs) {
    const month = monthOf(tx.date);
    if (!months.has(month) || !tx.category || incomeIds.has(tx.category)) continue;
    counts.set(tx.category, (counts.get(tx.category) ?? 0) + 1);
    const pk = `${tx.category}|${tx.payee ?? ''}`;
    payments.set(pk, [...(payments.get(pk) ?? []), -tx.amount]);
    const byPayee = spent.get(tx.category) ?? new Map<string, Map<string, number>>();
    const byMonth = byPayee.get(tx.payee ?? '') ?? new Map<string, number>();
    byMonth.set(month, (byMonth.get(month) ?? 0) - tx.amount);
    byPayee.set(tx.payee ?? '', byMonth);
    spent.set(tx.category, byPayee);
  }
  for (const [cat, byPayee] of spent) {
    if ((counts.get(cat) ?? 0) / usual.length > 6) continue;
    let total = 0;
    let steady = 0;
    for (const [payee, byMonth] of byPayee) {
      const values = [...byMonth.values()].filter(v => v > 0);
      const sum = values.reduce((a, b) => a + b, 0);
      total += Math.max(0, sum);
      // Paid in at least two months, and in nearly every month since it started.
      const first = [...byMonth.keys()].sort()[0];
      const since = usual.filter(m => m >= first).length;
      if (values.length < 2 || values.length < since - 1) continue;
      const paid = payments.get(`${cat}|${payee}`) ?? [];
      const perMonth = paid.length / byMonth.size;
      // Once a month for about the same total, or a few times a month (like a
      // loan paid every two weeks) for the same amount each time.
      const steadyMonths = perMonth <= 1.5 && near(values, 0.25);
      const steadyPayments = perMonth <= 3 && near(paid, 0.05);
      if (steadyMonths || steadyPayments) steady += sum;
    }
    if (total > 0 && steady / total >= 0.7) out.add(cat);
  }
  return out;
}

/** Whether every value is within `share` of the middle one. */
function near(values: readonly number[], share: number) {
  if (values.length === 0) return false;
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return median > 0 && values.every(v => Math.abs(v - median) <= median * share);
}

/** Average spending per usual month, per category. */
export function usualSpend(txs: readonly ReportTx[], incomeIds: ReadonlySet<string>, usual: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (usual.length === 0) return out;
  for (const m of usual) {
    for (const [cat, v] of monthSums(txs, incomeIds, m).byCategory) out.set(cat, (out.get(cat) ?? 0) + v);
  }
  for (const [cat, v] of out) out.set(cat, Math.round(v / usual.length));
  return out;
}

/**
 * A best guess at which categories are discretionary, for those you haven't
 * set. Not discretionary: bills (steady payments, see billCategories, or
 * paid in full this month in one to three payments), and money that builds
 * up rather than gets spent, like an emergency fund (a balance carried in of
 * 500.00 or more and at least three months of its plan and its usual
 * spending, or a plan that's never spent across three months or more).
 */
export function autoDiscretionary(
  ids: readonly string[],
  numbers: ReadonlyMap<string, PlanNumbers>,
  bills: ReadonlySet<string>,
  countThisMonth: ReadonlyMap<string, number>,
  spendUsual: ReadonlyMap<string, number>,
  historyMonths: number,
): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const id of ids) {
    const n = numbers.get(id);
    if (!n) continue;
    const usual = spendUsual.get(id) ?? 0;
    const carriedIn = n.balance - n.budgeted + n.spent;
    const buildsUp = carriedIn >= 50000 && carriedIn >= 3 * Math.max(n.budgeted, usual);
    const neverSpent = historyMonths >= 3 && usual === 0 && n.spent === 0 && n.budgeted > 0;
    const bill = bills.has(id) || (n.balance === 0 && n.spent > 0 && (countThisMonth.get(id) ?? 0) <= 3);
    out.set(id, !(buildsUp || neverSpent || bill));
  }
  return out;
}

export type PlanSummary = {
  /**
   * Discretionary categories: over plan first, then while a month runs the
   * ones spending fastest that still have money, and the ones that have used
   * their plan exactly last.
   */
  rows: PlanRow[];
  /** Money left across them, overspending not counted. */
  left: number;
  /** Spent and planned across them. */
  spent: number;
  available: number;
};

/** The plan for your discretionary categories, where there are choices to make. */
export function planSummary(ids: readonly string[], numbers: ReadonlyMap<string, PlanNumbers>, discretionary: ReadonlySet<string>, elapsed: number | null): PlanSummary {
  const rows = planRows(
    ids.filter(id => discretionary.has(id)),
    numbers,
  );
  const out: PlanSummary = { rows, left: 0, spent: 0, available: 0 };
  for (const r of rows) {
    out.left += Math.max(0, r.balance);
    out.spent += r.spent;
    out.available += Math.max(0, r.balance + r.spent);
  }
  const group = (r: PlanRow) => (r.over ? 0 : r.balance > 0 ? 1 : 2);
  const pace = (r: PlanRow) => (r.used ?? 0) - (elapsed ?? 0);
  rows.sort((a, b) => group(a) - group(b) || (a.over ? a.balance - b.balance : pace(b) - pace(a)));
  return out;
}

/** Transactions per category in one month. */
export function countsIn(txs: readonly ReportTx[], month: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const tx of txs) {
    if (monthOf(tx.date) !== month) continue;
    const key = tx.category ?? UNCATEGORIZED;
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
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

/** Bills (Actual schedules) still to come this month: money expected in and out, positive cents. */
export type Upcoming = {
  /** There's at least one bill that pays money in, so expected income comes from bills. */
  incomeBills: boolean;
  income: number;
  spending: number;
};

/** How many finished months a usual income is worked out from, newest first. */
export const INCOME_MONTHS = 6;

/**
 * A usual month's income: the middle of the last few finished months, or
 * null with fewer than two of them. The middle, not the average, so one
 * month with a bonus or a missed paycheck doesn't move it.
 */
export function usualIncome(txs: readonly ReportTx[], incomeIds: ReadonlySet<string>, usual: readonly string[]): number | null {
  const months = usual.slice(0, INCOME_MONTHS);
  if (months.length < 2) return null;
  const sums = months.map(m => monthSums(txs, incomeIds, m).income).sort((a, b) => a - b);
  const mid = Math.floor(sums.length / 2);
  return sums.length % 2 ? sums[mid] : Math.round((sums[mid - 1] + sums[mid]) / 2);
}

export type Projection = {
  /** Income still expected this month, on top of what's in. */
  income: number;
  /** Spending still expected this month (bills not paid yet), on top of what's gone out. */
  spending: number;
  /** Where the expected income comes from: income bills, a usual month, or nowhere. */
  incomeFrom: 'bills' | 'usual' | null;
};

/**
 * What's still expected in a month in progress. Income comes from bills that
 * pay money in when there are any, otherwise from what a usual month brings
 * in less what has come in so far. Spending is the bills not paid yet. Once
 * a paycheck arrives its bill is paid (or the month's income reaches a usual
 * month's), so the expected part goes away.
 */
export function projectMonth(incomeSoFar: number, upcoming: Upcoming, usual: number | null): Projection {
  if (upcoming.incomeBills) return { income: upcoming.income, spending: upcoming.spending, incomeFrom: 'bills' };
  if (usual != null) return { income: Math.max(0, usual - incomeSoFar), spending: upcoming.spending, incomeFrom: 'usual' };
  return { income: 0, spending: upcoming.spending, incomeFrom: null };
}
