// Which categories the Cover screen keeps out of its suggestions: money set
// aside rather than meant to be spent. Savings, categories with a savings
// goal, and categories with a bill still due this month stay searchable, but
// the screen doesn't suggest taking from them first.
import { useEffect, useState } from 'react';

import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useSpreadsheet } from '@actual-app/web/src/hooks/useSpreadsheet';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { envelopeBudget } from '@actual-app/web/src/spreadsheet/bindings';

export const TO_BUDGET = 'to-budget';

/** A place money can come from or go to: a category, or To budget. */
export type Source = { id: string; name: string; group: string; left: number };

type Cat = Pick<CategoryEntity, 'id' | 'name' | 'group'>;

const SAVINGS = /\b(sav(e|es|ing|ings)|emergency|rainy|reserve|nest egg|sinking|invest\w*|retire\w*|pension|401k|ira)\b/i;

/** Goal kinds that build money up (a target balance, saving by a date) or pay a bill. */
const SET_ASIDE = new Set(['goal', 'by', 'schedule']);

export function looksLikeSavings(name: string, groupName = ''): boolean {
  return SAVINGS.test(name) || SAVINGS.test(groupName);
}

/** Whether a category's goals build money up or pay a bill, read from Actual's stored goal definition. */
export function hasSetAsideGoal(goalDef: string | null | undefined): boolean {
  if (!goalDef) return false;
  try {
    const goals = JSON.parse(goalDef) as unknown;
    return Array.isArray(goals) && goals.some(g => !!g && typeof g === 'object' && SET_ASIDE.has(String((g as { type?: unknown }).type)));
  } catch {
    return false;
  }
}

type ScheduleRow = { next_date: string | null; _actions: unknown };

/** Categories that a bill not yet paid sets, for bills due in `month`. */
export function billsDueCategories(schedules: readonly ScheduleRow[], month: string): Set<string> {
  const out = new Set<string>();
  const first = monthUtils.firstDayOfMonth(month);
  const last = monthUtils.lastDayOfMonth(month);
  for (const s of schedules) {
    if (!s.next_date || s.next_date < first || s.next_date > last) continue;
    const actions = Array.isArray(s._actions) ? (s._actions as Array<Record<string, unknown>>) : [];
    for (const a of actions) {
      if (a && a.op === 'set' && a.field === 'category' && typeof a.value === 'string' && a.value) out.add(a.value);
    }
  }
  return out;
}

export function setAsideCategories(
  categories: readonly CategoryEntity[],
  groupName: (id: string) => string,
  billsDue: ReadonlySet<string>,
): Set<string> {
  const out = new Set<string>();
  for (const c of categories) {
    if (looksLikeSavings(c.name, groupName(c.group)) || hasSetAsideGoal(c.goal_def) || billsDue.has(c.id)) out.add(c.id);
  }
  return out;
}

/** Categories with a bill still due in `month`. Null until loaded; empty if schedules can't be read. */
export function useBillsDue(month: string) {
  const [due, setDue] = useState<Set<string> | null>(null);
  useEffect(() => {
    let cancelled = false;
    const first = monthUtils.firstDayOfMonth(month);
    const last = monthUtils.lastDayOfMonth(month);
    void (aqlQuery(q('schedules').filter({ completed: false, next_date: { $gte: first, $lte: last } }).select(['next_date', '_actions'])) as Promise<{
      data: ScheduleRow[];
    }>)
      .then(({ data }) => !cancelled && setDue(billsDueCategories(data ?? [], month)))
      .catch(() => !cancelled && setDue(new Set()));
    return () => {
      cancelled = true;
    };
  }, [month]);
  return due;
}

/** Live balances for every category, plus To budget, in one month. */
export function useBalances(month: string, categories: readonly Cat[]) {
  const spreadsheet = useSpreadsheet();
  const sheet = monthUtils.sheetForMonth(month);
  const [balances, setBalances] = useState<Record<string, number>>({});
  useEffect(() => {
    const unbind = categories.map(c =>
      spreadsheet.bind(sheet, envelopeBudget.catBalance(c.id), r =>
        setBalances(prev => ({ ...prev, [c.id]: (r.value as number) ?? 0 })),
      ),
    );
    unbind.push(
      spreadsheet.bind(sheet, envelopeBudget.toBudget, r =>
        setBalances(prev => ({ ...prev, [TO_BUDGET]: (r.value as number) ?? 0 })),
      ),
    );
    return () => unbind.forEach(u => u());
  }, [categories, sheet, spreadsheet]);
  const ready = categories.every(c => c.id in balances) && TO_BUDGET in balances;
  return { balances, ready };
}

/**
 * Where money for `target` could come from, best first: To budget when it
 * has money, then categories that aren't set aside, the same group first,
 * then the most left. Set-aside categories come last, so they can still be
 * found but aren't suggested.
 */
export function rankSources(
  target: Cat,
  visible: readonly Cat[],
  balances: Record<string, number>,
  setAside: ReadonlySet<string>,
  toBudgetName: string,
): Source[] {
  const sources = visible
    .filter(c => c.id !== target.id && (balances[c.id] ?? 0) > 0)
    .map(c => ({ id: c.id, name: c.name, group: c.group, left: balances[c.id] }))
    .sort(
      (a, b) =>
        Number(setAside.has(a.id)) - Number(setAside.has(b.id)) ||
        Number(b.group === target.group) - Number(a.group === target.group) ||
        b.left - a.left,
    );
  const toBudget = balances[TO_BUDGET] ?? 0;
  return toBudget > 0 ? [{ id: TO_BUDGET, name: toBudgetName, group: '', left: toBudget }, ...sources] : sources;
}

/**
 * Where money moved out of `from` could go, best first: categories that went
 * over (the most over first), then To budget, then the same group, then the
 * rest in budget order. Every category is a choice; only the order differs.
 */
export function rankTargets(
  from: Cat,
  visible: readonly Cat[],
  balances: Record<string, number>,
  toBudgetName: string,
): Source[] {
  const cats = visible.filter(c => c.id !== from.id).map((c, i) => ({ c, i, left: balances[c.id] ?? 0 }));
  const rank = ({ c, left }: { c: Cat; left: number }) => (left < 0 ? 0 : c.group === from.group ? 2 : 3);
  const sorted = cats.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.left - b.left : a.i - b.i));
  const over = sorted.filter(x => x.left < 0);
  const rest = sorted.filter(x => x.left >= 0);
  const toBudget: Source = { id: TO_BUDGET, name: toBudgetName, group: '', left: balances[TO_BUDGET] ?? 0 };
  const row = ({ c, left }: { c: Cat; left: number }): Source => ({ id: c.id, name: c.name, group: c.group, left });
  return [...over.map(row), toBudget, ...rest.map(row)];
}
