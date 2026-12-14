import { useEffect, useMemo, useState } from 'react';

import { send } from '@actual-app/core/platform/client/connection';
import type { CategoryEntity } from '@actual-app/core/types/models';
import type { Template } from '@actual-app/core/types/models/templates';

import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import type { BudgetType } from './useBudgetMenus';

export type CategoryGoal = {
  /** The amount the category's templates aim for this month. */
  goal: number;
  /** Decimal places are hidden, so amounts under one whole unit don't count. */
  whole?: boolean;
  /** A long-term goal is measured against the balance, not this month's budget. */
  long: boolean;
  /** The lowest template priority above 0, or null when none is set. */
  priority: number | null;
};

// Actual writes goal_def from its own parser, so it holds Actual's templates.

function parseTemplates(goalDef: string | undefined | null): Template[] {
  if (!goalDef) return [];
  try {
    const parsed = JSON.parse(goalDef);
    return Array.isArray(parsed) ? (parsed as Template[]) : [];
  } catch {
    return [];
  }
}

/**
 * A category's goal for the month, read the way desktop Actual reads it: the
 * goal the templates last stored for that month, or, when they haven't run for
 * it yet, a read-only projection by Actual's own template engine. Nothing here
 * writes to the budget or touches the templates themselves.
 */
export function useCategoryGoal(
  category: CategoryEntity,
  month: string,
  budgetType: BudgetType,
  enabled: boolean,
  budgeted: number,
): CategoryGoal | null {
  const b = budgetType === 'envelope' ? envelopeBudget : trackingBudget;
  const sheetGoal = useSheetValue(b.catGoal(category.id) as never) as number | null;
  const sheetLong = useSheetValue(b.catLongGoal(category.id) as never) as number | null;

  // With decimal places hidden, Actual's template engine budgets the goal
  // rounded to a whole amount, so the goal it can reach is that rounded one.
  const [hideFraction] = useSyncedPref('hideFraction');
  const whole = String(hideFraction) === 'true';
  const shape = (goal: number, long: boolean): CategoryGoal => ({
    goal: whole && !long ? Math.round(goal / 100) * 100 : goal,
    long,
    priority,
    whole,
  });

  const goalDef = (category as { goal_def?: string | null }).goal_def ?? null;
  const templates = useMemo(() => parseTemplates(goalDef), [goalDef]);
  const priority = useMemo(() => {
    const levels = templates
      .map(tpl => ('priority' in tpl && tpl.directive === 'template' ? tpl.priority : null))
      .filter((p): p is number => typeof p === 'number' && p > 0);
    return levels.length ? Math.min(...levels) : null;
  }, [templates]);

  const active = enabled && templates.length > 0 && !(category.is_income && budgetType === 'envelope');
  // The projection follows the templates as they are now, so an edited goal
  // shows at once; the stored goal covers the moment before it arrives.
  const needsProjection = active;
  const [projected, setProjected] = useState<{ key: string; goal: number | null; long: boolean } | null>(null);
  const key = `${month}|${category.id}|${goalDef}|${budgeted}`;

  useEffect(() => {
    if (!needsProjection) return;
    let cancelled = false;
    send('budget/dry-run-category-template', { month, categoryId: category.id, templates })
      .then((result: unknown) => {
        const r = result as { goal: number | null; longGoal: boolean } | null;
        if (!cancelled) setProjected({ key, goal: r?.goal ?? null, long: !!r?.longGoal });
      })
      .catch(() => {
        if (!cancelled) setProjected({ key, goal: null, long: false });
      });
    return () => {
      cancelled = true;
    };
  }, [needsProjection, key, month, category.id, templates]);

  if (!active) return null;
  if (projected && projected.key === key) {
    return projected.goal != null ? shape(projected.goal, projected.long) : null;
  }
  if (sheetGoal != null) return shape(sheetGoal, sheetLong === 1);
  return null;
}

/**
 * What a short goal still needs on top of what's budgeted. With decimal places
 * hidden, Actual's template engine budgets whole amounts, so a gap of less than
 * one whole unit (which would read as 0) counts as met.
 */
export function goalNeed(goal: CategoryGoal, budgeted: number): number {
  const need = goal.goal - budgeted;
  const shown = goal.whole ? Math.round(need / 100) * 100 : need;
  return Math.max(0, shown);
}
