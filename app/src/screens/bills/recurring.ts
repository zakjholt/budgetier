// Finding charges that repeat, so they can become bills. No React and no
// engine here: it takes a payee's past charges and works out whether they come
// on a steady pattern (weekly up to yearly), how much they usually are, whether
// they are still going and when the next one is due.
//
// Actual has a finder of its own (schedule/discover), but it only looks at the
// last three weeks or months, never every 3 months or yearly, and drops a
// charge whose price moved more than 7.5%. This one looks back 13 months.
import type { RecurConfig } from '@actual-app/core/types/models';

import { approxThreshold, DATE_SLACK_DAYS } from './bills';

export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';

/** A past charge. Amounts are cents, negative for money out. */
export type Charge = { id: string; date: string; amount: number; payee: string; account: string; category: string | null };

export type Recurring = {
  payee: string;
  account: string;
  cadence: Cadence;
  /** What the next charge is likely to be, positive cents. */
  amount: number;
  /** The amounts move: the bill should be "about" its amount. */
  approx: boolean;
  /** Set when the amount moves more than "about" allows, like a power bill. */
  range: { low: number; high: number } | null;
  /** Set when the price changed on the latest charge (a subscription went up). */
  priceChange: { from: number; to: number } | null;
  next: string;
  last: string;
  /** The category most of the charges went to. */
  category: string | null;
  /** The charges that make the pattern, newest first. */
  charges: Charge[];
  /** 0 to 1: how sure the pattern is. */
  confidence: number;
};

type Rule = { step: (day: string, n: number) => string; min: number; max: number; count: number; activeDays: number; steadyOnly: boolean };

const DAY = 24 * 3600 * 1000;
const toTime = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromTime = (t: number) => new Date(t).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((toTime(b) - toTime(a)) / DAY);
export const addDays = (day: string, n: number) => fromTime(toTime(day) + n * DAY);

/** `day` moved by whole months, keeping the day of the month where it can (Jan 31 + 1 month = Feb 28). */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return fromTime(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last)));
}

const RULES: Record<Cadence, Rule> = {
  weekly: { step: (d, n) => addDays(d, 7 * n), min: 5, max: 9, count: 4, activeDays: 12, steadyOnly: true },
  biweekly: { step: (d, n) => addDays(d, 14 * n), min: 12, max: 16, count: 3, activeDays: 20, steadyOnly: true },
  monthly: { step: (d, n) => addMonths(d, n), min: 26, max: 35, count: 3, activeDays: 42, steadyOnly: false },
  quarterly: { step: (d, n) => addMonths(d, 3 * n), min: 82, max: 100, count: 3, activeDays: 106, steadyOnly: false },
  yearly: { step: (d, n) => addMonths(d, 12 * n), min: 350, max: 380, count: 2, activeDays: 392, steadyOnly: false },
};

export const CADENCES: Cadence[] = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];

/** How much further than a steady price a bill like power may move and still be offered. */
const MAX_SPREAD = 0.5;

/** How long a cadence is, in days, to compare patterns. */
export const cadenceDays: Record<Cadence, number> = { weekly: 7, biweekly: 14, monthly: 30.44, quarterly: 91.3, yearly: 365.25 };

/** The bill's date condition for a bill that starts on `start`. */
export function cadenceDate(cadence: Cadence, start: string): RecurConfig {
  const [frequency, interval] =
    cadence === 'weekly' ? ['weekly', 1] : cadence === 'biweekly' ? ['weekly', 2] : cadence === 'monthly' ? ['monthly', 1] : cadence === 'quarterly' ? ['monthly', 3] : ['yearly', 1];
  return { start, frequency, interval, patterns: [], skipWeekend: false, weekendSolveMode: 'after', endMode: 'never' } as RecurConfig;
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
};
const within = (value: number, of: number, share = 0) => Math.abs(value - of) <= Math.max(approxThreshold(of), Math.round(of * share));

/**
 * The longest run of charges, newest first, that keeps to `rule`'s gaps.
 * A charge that comes too soon after the one kept before it (an extra
 * purchase from the same shop) is passed over, as long as extras stay rare.
 */
function run(charges: Charge[], rule: Rule): Charge[] {
  const kept: Charge[] = [charges[0]];
  let extras = 0;
  for (const c of charges.slice(1)) {
    const gap = daysBetween(c.date, kept[kept.length - 1].date);
    if (gap < rule.min) {
      extras++;
      continue;
    }
    if (gap > rule.max) break;
    kept.push(c);
  }
  return extras > Math.max(1, Math.floor(kept.length / 3)) ? [] : kept;
}

/** Whether one payee's charges, on one account, repeat; the best pattern if they do. */
export function recurringFor(charges: Charge[], today: string): Recurring | null {
  const out = charges.filter(c => c.amount < 0).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  if (out.length < 2) return null;
  let best: Recurring | null = null;
  for (const cadence of CADENCES) {
    const rule = RULES[cadence];
    const kept = run(out, rule);
    if (kept.length < rule.count) continue;
    // Still going: the latest charge is no older than one gap and a bit.
    if (daysBetween(kept[0].date, today) > rule.activeDays) continue;

    const amounts = kept.map(c => -c.amount);
    const latest = amounts[0];
    const older = amounts.slice(1);
    const usual = median(older.length ? older : amounts);
    const steadyBefore = older.every(a => within(a, usual));
    let priceChange: Recurring['priceChange'] = null;
    let amount: number;
    let approx: boolean;
    let range: Recurring['range'] = null;
    if (steadyBefore && older.length >= rule.count - 1 && !within(latest, usual)) {
      // The same price every time, then a new one: the new one is the bill.
      priceChange = { from: usual, to: latest };
      amount = latest;
      approx = false;
    } else {
      const all = median(amounts);
      if (amounts.every(a => within(a, all))) {
        amount = all;
        approx = amounts.some(a => a !== all);
      } else {
        if (rule.steadyOnly || !amounts.every(a => within(a, all, MAX_SPREAD))) continue;
        // A bill that moves, like power: about its average, with the range seen.
        amount = Math.round(amounts.slice(0, 3).reduce((s, a) => s + a, 0) / Math.min(3, amounts.length));
        approx = true;
        range = { low: Math.min(...amounts), high: Math.max(...amounts) };
      }
    }

    // The next date: one step on from the latest charge, or later if that has passed.
    let next = rule.step(kept[0].date, 1);
    for (let n = 2; daysBetween(next, today) > DATE_SLACK_DAYS; n++) next = rule.step(kept[0].date, n);

    const gaps = kept.slice(1).map((c, i) => daysBetween(c.date, kept[i].date));
    const target = cadenceDays[cadence];
    const regular = gaps.length ? 1 - Math.min(1, gaps.reduce((s, g) => s + Math.abs(g - target), 0) / gaps.length / (rule.max - rule.min)) : 0.5;
    const enough = Math.min(1, kept.length / (rule.count * 2));
    const confidence = Math.round((0.5 * regular + 0.3 * enough + (range ? 0 : 0.2)) * 100) / 100;

    const byCategory = new Map<string, number>();
    for (const c of kept) if (c.category) byCategory.set(c.category, (byCategory.get(c.category) ?? 0) + 1);
    const category = [...byCategory].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    const found: Recurring = {
      payee: kept[0].payee,
      account: kept[0].account,
      cadence,
      amount,
      approx,
      range,
      priceChange,
      next,
      last: kept[0].date,
      category,
      charges: kept,
      confidence,
    };
    // Prefer the pattern that covers the most time, then the surer one.
    const span = (r: Recurring) => r.charges.length * cadenceDays[r.cadence];
    if (!best || span(found) > span(best) || (span(found) === span(best) && found.confidence > best.confidence)) best = found;
  }
  return best;
}

/**
 * Every payee whose charges repeat, surest first. `skip` holds payees that
 * already have a bill or that the person said aren't bills.
 */
export function findRecurring(charges: Charge[], today: string, skip: ReadonlySet<string> = new Set()): Recurring[] {
  const groups = new Map<string, Charge[]>();
  for (const c of charges) {
    if (!c.payee || skip.has(c.payee) || c.amount >= 0) continue;
    const key = `${c.payee}|${c.account}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const found = [...groups.values()]
    .map(list => recurringFor(list, today))
    .filter((r): r is Recurring => !!r)
    .sort((a, b) => b.confidence - a.confidence || b.amount - a.amount);
  // One bill per payee: the surest account wins.
  const seen = new Set<string>();
  return found.filter(r => !seen.has(r.payee) && !!seen.add(r.payee));
}

/** How far back the finder looks. */
export const LOOK_BACK_MONTHS = 13;
