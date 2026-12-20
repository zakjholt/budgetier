// Which categories the Cover screen keeps out of its suggestions: money set
// aside rather than meant to be spent. Savings, categories with a savings
// goal, and categories with a bill still due this month stay searchable, but
// the screen doesn't suggest taking from them first.
import { useEffect, useState } from 'react';

import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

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
