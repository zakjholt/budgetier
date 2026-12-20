// Fills a month from goals the Budgetier way: Actual's engine works out what
// each goal asks for, planFill decides how much goes in under the monthly
// limit, and the result goes through the app's own preview, apply and Undo.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { monthValues } from '../assistant/tools';
import { useChanges, type Outcome } from '../changes/ChangesProvider';
import type { ChangeSource } from '../changes/journal';
import type { Cell } from '../changes/model';

import { placement, planFill, type FillMode } from './fill';
import { useSentence } from './GoalsScreen';
import { buildPlan, goalCategories, projectGoals, useGoalLimit, useGoalPlan } from './useGoalPlan';

type BudgetType = 'envelope' | 'tracking';

const noSentence = () => '';

/** The money a fill can take from: To budget, or the tracking budget's saved total, as Actual's fill uses. */
export function availableIn(values: Map<string, number>, budgetType: BudgetType) {
  return budgetType === 'tracking' ? (values.get('total-saved') ?? 0) : (values.get('to-budget') ?? 0);
}

function useWhole() {
  const [hideFraction] = useSyncedPref('hideFraction');
  return String(hideFraction) === 'true';
}

function useOrderedCategories() {
  const { data: { grouped = [] } = { grouped: [] } } = useCategories();
  const categories = useMemo(() => goalCategories(grouped as never), [grouped]);
  const order = useMemo(() => {
    const map = new Map(categories.map((c, i) => [c.id, i]));
    return (id: string) => map.get(id) ?? Number.MAX_SAFE_INTEGER;
  }, [categories]);
  return { categories, order };
}

export function useGoalFill(budgetType: BudgetType) {
  const { t } = useTranslation();
  const format = useFormat();
  const locale = useLocale();
  const changes = useChanges();
  const limitInfo = useGoalLimit(budgetType);
  const whole = useWhole();
  const { categories, order } = useOrderedCategories();
  const limit = limitInfo.limit;

  // Everything a fill works from, read fresh: what goals ask for (this month's income for a share of it) and what's budgeted now.
  const inputs = useCallback(
    async (month: string) => {
      const [projection, values] = await Promise.all([projectGoals(month, categories as CategoryEntity[], true), monthValues(budgetType, month)]);
      const plan = buildPlan(categories as CategoryEntity[], projection, null, noSentence, true);
      const budgeted = (id: string) => values.get(`budget-${id}`) ?? 0;
      return { rows: plan.rows, remainders: plan.remainders, order, limit, available: availableIn(values, budgetType), budgeted, whole };
    },
    [budgetType, categories, limit, order, whole],
  );

  /** What one category would hold if the month were filled in goal order, and what it holds now. */
  const capFor = useCallback(
    async (categoryId: string, month: string) => {
      const input = await inputs(month);
      const p = placement(input, categoryId);
      return { ...p, budgeted: input.budgeted(categoryId) };
    },
    [inputs],
  );

  const fill = useCallback(
    async (month: string, mode: FillMode, source: ChangeSource = 'goals', group?: { name: string; ids: string[] }): Promise<Outcome> => {
      const money = (n: number) => format(n, 'financial');
      const name = monthUtils.format(month, 'MMMM', locale);
      const input = await inputs(month);
      const { budgeted, available } = input;
      const result = planFill({ ...input, mode, only: group ? new Set(group.ids) : undefined });

      // Each amount is previewed on its own: they touch different rows, so together they are the whole fill.
      const cells: Cell[] = [];
      for (const [category, amount] of result.amounts) {
        if (amount === budgeted(category)) continue;
        const { changes: c } = (await send('budgetier/preview' as never, { name: 'budget/budget-amount', args: { month, category, amount } } as never)) as {
          changes: Cell[];
        };
        cells.push(...c);
      }

      const notes = new Map<string, string>();
      const runsOut = result.stoppedBy === 'limit' ? t('Your limit runs out here.') : t('The money to budget runs out here.');
      for (const [id, ask] of result.asks) {
        const got = result.amounts.get(id) ?? 0;
        if (got < ask) notes.set(id, `${t('Of the {{ask}} its goals ask for.', { ask: money(ask) })} ${runsOut}`);
      }
      // What stays to budget once the fill is in.
      const stays = available - [...result.amounts].reduce((a, [id, v]) => a + v - budgeted(id), 0);
      const parts = [limit != null ? t('Goals fill in order, up to your {{limit}} monthly limit.', { limit: money(limit) }) : t('Goals fill in order until the money to budget runs out.')];
      if (budgetType === 'envelope' && stays > 0) parts.push(t('{{amount}} stays in To budget.', { amount: money(stays) }));
      if (mode === 'empty') parts.push(t('Categories you already budgeted keep their amounts.'));

      return changes.runChanges(cells, month, {
        title: group
          ? t('Refill {{group}} from goals?', { group: group.name })
          : mode === 'all'
            ? t('Refill {{month}} from your goals?', { month: name })
            : t('Fill {{month}} from your goals?', { month: name }),
        subtitle: parts.join(' '),
        label: group ? t('Refill {{group}} from goals · {{month}}', { group: group.name, month: name }) : mode === 'all' ? t('Refill everything from goals') : t('Fill from goals'),
        done: group
          ? t('Refilled {{group}} from goals for {{month}}.', { group: group.name, month: name })
          : mode === 'all'
            ? t('Refilled {{month}} from your goals.', { month: name })
            : t('Filled {{month}} from your goals.', { month: name }),
        nothing: t('Your goals already have what they can get, so nothing changed.'),
        source,
        budgetType,
        danger: mode === 'all',
        notes,
      });
    },
    [budgetType, changes, format, inputs, limit, locale, t],
  );

  return { fill, capFor, limit, limitInfo };
}

/**
 * Where one category's goal stands this month: what its goals ask for, what
 * filling the month in goal order would give it under the limit, and the goals
 * filled before it. Null while it's worked out, or when it has no monthly goal.
 */
export function useGoalPlacement(categoryId: string, month: string, budgetType: BudgetType, budgeted: number, available: number) {
  const limitInfo = useGoalLimit(budgetType);
  const sentence = useSentence();
  const plan = useGoalPlan(month, limitInfo.normal, sentence);
  const whole = useWhole();
  const [values, setValues] = useState<Map<string, number> | null>(null);
  useEffect(() => {
    let live = true;
    monthValues(budgetType, month)
      .then(v => live && setValues(v))
      .catch(() => live && setValues(new Map()));
    return () => {
      live = false;
    };
  }, [budgetType, month, budgeted, available]);

  return useMemo(() => {
    if (plan.loading || !values || limitInfo.income == null) return null;
    if (!plan.rows.some(r => r.categoryId === categoryId)) return null;
    const p = placement(
      {
        rows: plan.rows,
        remainders: plan.remainders,
        order: plan.order,
        limit: limitInfo.limit,
        available: availableIn(values, budgetType),
        budgeted: id => (id === categoryId ? budgeted : (values.get(`budget-${id}`) ?? 0)),
        whole,
      },
      categoryId,
    );
    const names = new Map(plan.rows.map(r => [r.categoryId, r.name]));
    const detail = plan.rows
      .filter(r => r.categoryId === categoryId)
      .map(r => r.detail)
      .filter(Boolean)
      .join(' · ');
    return { ...p, limit: limitInfo.limit, before: p.before.map(id => names.get(id) ?? ''), detail };
  }, [plan, values, limitInfo.income, limitInfo.limit, categoryId, budgeted, budgetType, whole]);
}
