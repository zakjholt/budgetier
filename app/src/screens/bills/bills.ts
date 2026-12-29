// The thinking behind the Bills screen, with no React in it: which group a
// bill sits in, whether its money is ready, how a payment links to it, and
// which charges could be a late bill's payment. Bills are Actual's schedules.
import * as monthUtils from '@actual-app/core/shared/months';
import { getScheduledAmount } from '@actual-app/core/shared/schedules';
import type { RecurConfig, RuleConditionEntity } from '@actual-app/core/types/models';

export type GroupKey = 'late' | 'week' | 'next' | 'later';

export function groupFor(nextDate: string, today: string): GroupKey {
  const days = monthUtils.differenceInCalendarDays(nextDate, today);
  if (days < 0) return 'late';
  if (days < 7) return 'week';
  if (days < 14) return 'next';
  return 'later';
}

/** How far ahead the total at the top of Bills looks. */
export const SOON_DAYS = 30;

/** Actual links a charge to a bill set to "about" when it is within 7.5% of the amount (shared/rules.ts). */
export function approxThreshold(amount: number): number {
  return Math.round(Math.abs(amount) * 0.075);
}

/** Actual links a charge when its date is within 2 days of the bill's (rules/condition.ts). */
export const DATE_SLACK_DAYS = 2;

export type Every = 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'once';

/** The date condition's value for a bill that starts on `start` and repeats `every`. */
export function dateValue(every: Every, start: string): RecurConfig | string {
  if (every === 'once') return start;
  return {
    start,
    frequency: every === 'quarterly' ? 'monthly' : every,
    interval: every === 'quarterly' ? 3 : 1,
    patterns: [],
    skipWeekend: false,
    weekendSolveMode: 'after',
    endMode: 'never',
  };
}

/** Which of the form's choices a bill's date matches, or 'other' for patterns the form can't make. */
export function everyOf(date: unknown): Every | 'other' {
  if (typeof date === 'string') return 'once';
  const d = date as Partial<RecurConfig> | null | undefined;
  if (!d || typeof d !== 'object') return 'other';
  if (d.patterns && d.patterns.length) return 'other';
  if (d.endMode && d.endMode !== 'never') return 'other';
  const interval = d.interval ?? 1;
  if (d.frequency === 'weekly' && interval === 1) return 'weekly';
  if (d.frequency === 'monthly' && interval === 1) return 'monthly';
  if (d.frequency === 'monthly' && interval === 3) return 'quarterly';
  if (d.frequency === 'yearly' && interval === 1) return 'yearly';
  return 'other';
}

/** Months between payments, for spreading a bill into a monthly amount. Null for one-off bills and odd patterns. */
export function monthsBetween(date: unknown): number | null {
  if (typeof date === 'string') return null;
  const d = date as Partial<RecurConfig> | null | undefined;
  if (!d || typeof d !== 'object') return null;
  const interval = d.interval ?? 1;
  switch (d.frequency) {
    case 'daily':
      return interval / 30.44;
    case 'weekly':
      return (interval * 7) / 30.44;
    case 'monthly':
      return interval;
    case 'yearly':
      return interval * 12;
    default:
      return null;
  }
}

/** The bill's amount as a positive number of cents (a payment out). */
export function billAmount(amount: unknown): number {
  return Math.abs(getScheduledAmount(amount as never));
}

/** The lowest and highest charge that still links, for the sentence on a bill's page. */
export function amountRange(amount: unknown, op: string | null | undefined): { low: number; high: number } {
  if (amount && typeof amount === 'object' && 'num1' in (amount as object)) {
    const { num1, num2 } = amount as { num1: number; num2: number };
    return { low: Math.min(Math.abs(num1), Math.abs(num2)), high: Math.max(Math.abs(num1), Math.abs(num2)) };
  }
  const value = billAmount(amount);
  if (op === 'isapprox') {
    const slack = approxThreshold(value);
    return { low: value - slack, high: value + slack };
  }
  return { low: value, high: value };
}

/** The category a bill's rule files its payments in, if it sets one. */
export function categoryFromActions(actions: unknown): string | null {
  if (!Array.isArray(actions)) return null;
  for (const a of actions as Array<Record<string, unknown>>) {
    if (a && a.op === 'set' && a.field === 'category' && typeof a.value === 'string' && a.value) return a.value;
  }
  return null;
}

/** The rule's actions with the category set to `category` (or no category action when null). */
export function withCategoryAction<A extends { op: string; field?: string }>(actions: A[], category: string | null): A[] {
  const rest = actions.filter(a => !(a.op === 'set' && a.field === 'category'));
  return category ? [...rest, { op: 'set', field: 'category', value: category, type: 'id' } as unknown as A] : rest;
}

export type Readiness = { kind: 'ready' } | { kind: 'short'; amount: number } | { kind: 'saved'; amount: number };

export type ReadyInput = { id: string; next_date: string; amount: number; category: string | null; outgoing: boolean };

/** Category balances by month: `balances[month][category]`, from the sheet's leftover-<id>. */
export type MonthBalances = Record<string, Record<string, number>>;

/**
 * The budget month whose balance pays a bill: the month it's due, or this
 * month for a late bill, and no later than the last month the budget has
 * (`lastMonth`), whose balance is what carries on past it.
 */
export function billMonth(nextDate: string, today: string, lastMonth?: string | null): string {
  const current = monthUtils.monthFromDate(today);
  const due = monthUtils.monthFromDate(nextDate);
  const month = due < current ? current : due;
  return lastMonth && month > lastMonth ? (lastMonth < current ? current : lastMonth) : month;
}

/** The months whose balances `readiness` reads for these bills. */
export function billMonths(bills: readonly { next_date: string }[], today: string, lastMonth?: string | null): string[] {
  return [...new Set(bills.map(b => billMonth(b.next_date, today, lastMonth)))].sort();
}

export type BillMoney = { ready: Readiness; have: number };

/**
 * Whether each bill's money is there, from its category's balance in the
 * month the bill is due (Bills due in January count January's balance, not
 * this month's). Bills in one category share its money, soonest first. With
 * envelope budgeting, money left in a category carries into the next month,
 * so a later month's balance still holds what an earlier bill takes; with
 * `carries` false (tracking), each month's balance stands alone. Bills due in
 * the next SOON_DAYS read Ready or Short; later ones read how much is saved so
 * far. `have` is the money there for that bill.
 */
export function billMoney(
  bills: readonly ReadyInput[],
  balances: MonthBalances,
  today: string,
  opts: { lastMonth?: string | null; carries?: boolean } = {},
): Map<string, BillMoney> {
  const carries = opts.carries ?? true;
  const used: Record<string, number> = {};
  const out = new Map<string, BillMoney>();
  const sorted = [...bills].sort((a, b) => (a.next_date < b.next_date ? -1 : a.next_date > b.next_date ? 1 : 0));
  for (const b of sorted) {
    if (!b.category || !b.outgoing || b.amount <= 0) continue;
    const month = billMonth(b.next_date, today, opts.lastMonth);
    const inMonth = balances[month];
    if (!inMonth || !(b.category in inMonth)) continue;
    const key = carries ? b.category : `${month}/${b.category}`;
    const have = Math.max(0, (inMonth[b.category] ?? 0) - (used[key] ?? 0));
    const soon = monthUtils.differenceInCalendarDays(b.next_date, today) < SOON_DAYS;
    let take: number;
    let ready: Readiness | null;
    if (soon) {
      take = Math.min(have, b.amount);
      ready = have >= b.amount ? { kind: 'ready' } : { kind: 'short', amount: b.amount - have };
    } else {
      take = Math.min(have, b.amount);
      ready = have <= 0 ? null : take >= b.amount ? { kind: 'ready' } : { kind: 'saved', amount: take };
    }
    used[key] = (used[key] ?? 0) + take;
    if (ready) out.set(b.id, { ready, have });
  }
  return out;
}

/** Just the Ready, Short or Saved of each bill, as `billMoney` works it out. */
export function readiness(bills: readonly ReadyInput[], balances: MonthBalances, today: string, opts: { lastMonth?: string | null; carries?: boolean } = {}): Map<string, Readiness> {
  return new Map([...billMoney(bills, balances, today, opts)].map(([id, m]) => [id, m.ready]));
}

export type Candidate = { id: string; date: string; amount: number; payee: string | null; account: string | null };
export type Match = Candidate & { reason: 'exact' | 'late' | 'name' | 'amount'; score: number };

/**
 * Charges that could be a late bill's payment: not linked to any bill, from
 * 10 days before the date on, with the payee the same or the amount close
 * (another payee only in the bill's account and within 5 days of the date).
 */
export function likelyPayments(
  bill: { next_date: string; amount: number; amountOp?: string | null; payee: string | null; account: string | null; outgoing?: boolean },
  charges: readonly Candidate[],
): Match[] {
  const { low, high } = amountRange(bill.amount, bill.amountOp);
  const slack = Math.max(approxThreshold(bill.amount), 100);
  const out: Match[] = [];
  for (const c of charges) {
    // A bill you pay matches money out; a bill paid to you (a paycheck) matches money in.
    if ((bill.outgoing ?? true) ? c.amount >= 0 : c.amount <= 0) continue;
    if (monthUtils.differenceInCalendarDays(c.date, bill.next_date) < -10) continue;
    const amount = Math.abs(c.amount);
    const samePayee = !!bill.payee && c.payee === bill.payee;
    const exactAmount = amount >= low && amount <= high;
    const closeAmount = exactAmount || Math.abs(amount - bill.amount) <= slack;
    if (!samePayee && !closeAmount) continue;
    const days = Math.abs(monthUtils.differenceInCalendarDays(c.date, bill.next_date));
    // Another payee counts only in the bill's account, near the date, with the amount the bill links at or close to it.
    if (!samePayee && (c.account !== bill.account || days > 5)) continue;
    const score = (samePayee ? 4 : 0) + (exactAmount ? 3 : closeAmount ? 1 : 0) + (c.account === bill.account ? 1 : 0) - days / 10;
    const reason: Match['reason'] = samePayee && exactAmount ? (days > DATE_SLACK_DAYS ? 'late' : 'exact') : samePayee ? 'amount' : 'name';
    out.push({ ...c, reason, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

/** The date condition from a bill's conditions. */
export function dateCondition(conditions: readonly RuleConditionEntity[] | undefined) {
  return conditions?.find(c => c.field === 'date');
}
