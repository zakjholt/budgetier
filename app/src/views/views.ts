// Saved views of the budget: a few categories, picked and ordered by hand,
// shown on their own on the Budget tab and in Android home screen widgets.
//
// Views are kept in the budget file as a synced preference, so every phone
// that opens the budget has them and they come back after a reinstall.
// Desktop Actual ignores the preference. Which view the Budget tab shows is
// kept on each phone (a local preference), as are the widgets.
import * as monthUtils from '@actual-app/core/shared/months';

export const VIEWS_PREF = 'budgetier.views';
export const SELECTED_VIEW_PREF = 'budgetier.view';

/** The big number for each category: what's left, what's left a day, or what's spent. */
export type ViewShow = 'left' | 'perDay' | 'spent';

export type BudgetView = {
  id: string;
  name: string;
  /** Category ids, in the order the view shows them. */
  categories: string[];
  show: ViewShow;
};

const SHOWS: ViewShow[] = ['left', 'perDay', 'spent'];

export function parseViews(raw: unknown): BudgetView[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const data = JSON.parse(raw) as { views?: unknown };
    if (!data || !Array.isArray(data.views)) return [];
    const seen = new Set<string>();
    const out: BudgetView[] = [];
    for (const v of data.views as Array<Record<string, unknown>>) {
      if (!v || typeof v.id !== 'string' || !v.id || seen.has(v.id)) continue;
      const name = typeof v.name === 'string' ? v.name.trim() : '';
      const categories = Array.isArray(v.categories)
        ? [...new Set((v.categories as unknown[]).filter((c): c is string => typeof c === 'string' && !!c))]
        : [];
      if (!name) continue;
      seen.add(v.id);
      out.push({ id: v.id, name, categories, show: SHOWS.includes(v.show as ViewShow) ? (v.show as ViewShow) : 'left' });
    }
    return out;
  } catch {
    return [];
  }
}

export function formatViews(views: BudgetView[]): string {
  return JSON.stringify({ v: 1, views });
}

let counter = 0;
export function newViewId(): string {
  return `v${Date.now().toString(36)}${(counter++).toString(36)}`;
}

/**
 * Days left to spend in `month`, today included: the rest of this month, a
 * whole future month, and none for a month that's over.
 */
export function daysLeft(month: string, today: string = monthUtils.currentDay()): number {
  const thisMonth = monthUtils.monthFromDate(today);
  const days = Number(monthUtils.lastDayOfMonth(month + '-01').slice(8, 10));
  if (month < thisMonth) return 0;
  if (month > thisMonth) return days;
  return days - Number(today.slice(8, 10)) + 1;
}

/** What's left a day, in whole cents rounded down; none when nothing is left or no days remain. */
export function perDay(balance: number, days: number): number | null {
  if (balance <= 0 || days <= 0) return null;
  return Math.floor(balance / days);
}

export type CategoryNumbers = {
  /** Budgeted this month, in cents. */
  budgeted: number;
  /** Spent this month as a positive number (refunds make it smaller). */
  spent: number;
  /** What's left, carryover included; negative when over. */
  balance: number;
};

/** How much of the month's money is used: spent out of spent plus what's left. Over is 100. */
export function usedPercent({ spent, balance }: CategoryNumbers): number {
  if (balance < 0) return 100;
  const had = spent + balance;
  if (had <= 0) return spent > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round((spent / had) * 100)));
}

export type ViewTotals = CategoryNumbers & { over: number; count: number };

export function viewTotals(ids: string[], numbers: (id: string) => CategoryNumbers | undefined): ViewTotals {
  const totals: ViewTotals = { budgeted: 0, spent: 0, balance: 0, over: 0, count: 0 };
  for (const id of ids) {
    const n = numbers(id);
    if (!n) continue;
    totals.count += 1;
    totals.budgeted += n.budgeted;
    totals.spent += n.spent;
    totals.balance += n.balance;
    if (n.balance < 0) totals.over += 1;
  }
  return totals;
}

/** The view's categories that still exist, in the view's order. */
export function liveCategories<T extends { id: string }>(view: BudgetView, all: T[]): T[] {
  const byId = new Map(all.map(c => [c.id, c]));
  return view.categories.map(id => byId.get(id)).filter((c): c is T => !!c);
}

/** Moves `id` to just before `before` (null: to the end), keeping the rest in order. */
export function moveBefore(ids: string[], id: string, before: string | null): string[] {
  if (!ids.includes(id) || id === before) return ids;
  const rest = ids.filter(x => x !== id);
  const at = before === null ? -1 : rest.indexOf(before);
  if (at < 0) return [...rest, id];
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}
