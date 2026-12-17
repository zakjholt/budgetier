// Everything the goal plan screen needs: income for recent full months, the
// limit setting, and what each category's goals ask for this month, worked out
// by Actual's own template engine. Nothing here writes to the budget.
import { useEffect, useMemo, useState } from 'react';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { CategoryEntity } from '@actual-app/core/types/models';
import type { Template } from '@actual-app/core/types/models/templates';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { LIMIT_PREF, formatLimitSettings, normalIncome, parseLimitSettings, suggestedLimit, type GoalRow, type LimitSettings } from './goalLimit';
import { automationsAsNote, incomeCategories } from './automationGoals';
import { noteGoals, type GoalForm } from './goalLines';
import { goalsFromAutomations } from './goalStore';
import { goalsAtPriority } from './quickAmount';

type BudgetType = 'envelope' | 'tracking';

export type IncomeMonth = { month: string; income: number };

function parseTemplates(goalDef: string | null | undefined): Template[] {
  if (!goalDef) return [];
  try {
    const parsed = JSON.parse(goalDef);
    return Array.isArray(parsed) ? (parsed as Template[]) : [];
  } catch {
    return [];
  }
}

// "Up to" with no monthly amount tops the balance up to its cap, the same as a refill.
const isRefill = (t: Template) => t.type === 'refill' || (t.type === 'simple' && t.monthly == null);
const priorityOf = (t: object) => Number((t as { priority?: number | null }).priority ?? 0) || 0;

/** A share of all income is planned against a normal month, not this month's income so far. */
function isShareOfAllIncome(t: Template) {
  return t.type === 'percentage' && t.directive === 'template' && !t.previous && String(t.category).toLowerCase() === 'all income';
}

/** Total income for each of the last 12 full months that the budget covers, oldest first. */
export function useIncomeHistory(budgetType: BudgetType): IncomeMonth[] | null {
  const [months, setMonths] = useState<IncomeMonth[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const bounds = (await send('get-budget-bounds')) as { start: string; end: string } | null;
      const now = monthUtils.currentMonth();
      const list: string[] = [];
      for (let i = 12; i >= 1; i--) {
        const m = monthUtils.subMonths(now, i);
        if (!bounds || m >= bounds.start) list.push(m);
      }
      const handler = budgetType === 'tracking' ? 'tracking-budget-month' : 'envelope-budget-month';
      const result: IncomeMonth[] = await Promise.all(
        list.map(async month => {
          const values = (await send(handler, { month })) as Array<{ name: string; value: number | string }>;
          const cell = values.find(v => v.name.endsWith('!total-income'));
          return { month, income: Number(cell?.value) || 0 };
        }),
      );
      // Months before any income came in say nothing about a normal month.
      const first = result.findIndex(r => r.income !== 0);
      if (!cancelled) setMonths(first < 0 ? [] : result.slice(first));
    })().catch(() => {
      if (!cancelled) setMonths([]);
    });
    return () => {
      cancelled = true;
    };
  }, [budgetType]);
  return months;
}

export function useLimitSettings(): [LimitSettings, (next: LimitSettings) => void] {
  const [raw, setRaw] = useSyncedPref(LIMIT_PREF as never) as unknown as [string | undefined, (v: string) => void];
  const settings = useMemo(() => parseLimitSettings(raw), [raw]);
  return [settings, next => setRaw(formatLimitSettings(next))];
}

export type LimitInfo = {
  settings: LimitSettings;
  income: IncomeMonth[] | null;
  normal: number | null;
  /** The limit in use: the one set by hand, or the one suggested from income. */
  limit: number | null;
  suggested: number | null;
};

export function useGoalLimit(budgetType: BudgetType): LimitInfo & { save: (next: LimitSettings) => void } {
  const [settings, save] = useLimitSettings();
  const income = useIncomeHistory(budgetType);
  const normal = useMemo(() => (income ? normalIncome(income.map(m => m.income), settings.method).normal : null), [income, settings.method]);
  const suggested = normal != null ? suggestedLimit(normal, settings.room) : null;
  return { settings, income, normal, suggested, limit: settings.fixed ?? suggested, save };
}

export type OtherCategory = { id: string; name: string; kind: 'long' | 'remainder' | 'none' };

export type GoalPlan = {
  rows: GoalRow[];
  others: OtherCategory[];
  /** Category order, as Actual walks categories within a priority. */
  order: (categoryId: string) => number;
  loading: boolean;
  /** Set when the plan couldn't be worked out. */
  error?: unknown;
};

/** What every category's goals ask for in `month`, one row per category and priority. */
export function useGoalPlan(month: string, normal: number | null, sentence: (form: GoalForm) => string): GoalPlan {
  const { data: { grouped = [] } = { grouped: [] } } = useCategories();
  const categories = useMemo(
    () => grouped.filter(g => !g.is_income && !g.hidden).flatMap(g => (g.categories ?? []).filter(c => !c.hidden)),
    [grouped],
  ) as CategoryEntity[];
  const orderMap = useMemo(() => new Map(categories.map((c, i) => [c.id, i])), [categories]);
  const defsKey = categories.map(c => `${c.id}:${(c as { goal_def?: string | null }).goal_def ?? ''}`).join('|');

  const [projected, setProjected] = useState<{ key: string; byCategory: Map<string, number[]>; notes: Map<string, string> } | null>(null);
  const [error, setError] = useState<{ key: string; error: unknown } | null>(null);
  const key = `${month}|${defsKey}`;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Every category is worked out at once; each one only reads.
      const byCategory = new Map<string, number[]>();
      const defOf = (c: CategoryEntity) => (c as { goal_def?: string | null }).goal_def;
      const ids = categories.map(c => c.id);
      const automated = categories.filter(c => goalsFromAutomations(c as never));
      const [, { data }, income] = await Promise.all([
        Promise.all(
          categories.map(async c => {
            const templates = parseTemplates(defOf(c)).filter(t => t.directive === 'template' && t.type !== 'remainder' && !isShareOfAllIncome(t));
            if (!templates.length) return;
            try {
              const r = (await send('budget/dry-run-category-template', { month, categoryId: c.id, templates })) as { perTemplate: number[] } | null;
              byCategory.set(c.id, r?.perTemplate ?? templates.map(() => 0));
            } catch {
              byCategory.set(c.id, templates.map(() => 0));
            }
          }),
        ),
        aqlQuery(q('notes').filter({ id: { $oneof: ids } }).select(['id', 'note'])) as Promise<{ data: Array<{ id: string; note: string | null }> }>,
        automated.length ? incomeCategories() : Promise.resolve([]),
      ]);
      const notes = new Map(data.map(n => [n.id, n.note ?? '']));
      // Goals kept as automations are read as the goal lines desktop Actual would write for them.
      await Promise.all(
        automated.map(async c => {
          try {
            notes.set(c.id, await automationsAsNote(defOf(c), income));
          } catch {
            notes.set(c.id, '');
          }
        }),
      );
      if (!cancelled) setProjected({ key, byCategory, notes });
    })().catch(e => {
      if (!cancelled) setError({ key, error: e });
    });
    return () => {
      cancelled = true;
    };
    // defsKey stands for the categories and their goals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return useMemo(() => {
    const order = (id: string) => orderMap.get(id) ?? Number.MAX_SAFE_INTEGER;
    // Keeps showing the last plan while a change (such as a new priority) is worked out.
    const failed = error?.key === key ? error.error : undefined;
    if (!projected) return { rows: [], others: [], order, loading: failed === undefined, error: failed };
    const rows: GoalRow[] = [];
    const others: OtherCategory[] = [];
    for (const c of categories) {
      const all = parseTemplates((c as { goal_def?: string | null }).goal_def);
      const dry = all.filter(t => t.directive === 'template' && t.type !== 'remainder' && !isShareOfAllIncome(t));
      const amounts = projected.byCategory.get(c.id) ?? [];
      const byPriority = new Map<number, number>();
      const onlyRefill = new Map<number, boolean>();
      dry.forEach((t, i) => {
        // A balance cap only limits a refill; it asks for nothing itself.
        if (t.type === 'limit') return;
        byPriority.set(priorityOf(t), (byPriority.get(priorityOf(t)) ?? 0) + (amounts[i] ?? 0));
        onlyRefill.set(priorityOf(t), (onlyRefill.get(priorityOf(t)) ?? true) && isRefill(t));
      });
      for (const t of all.filter(isShareOfAllIncome)) {
        const share = t.type === 'percentage' ? Math.round(((normal ?? 0) * t.percent) / 100) : 0;
        byPriority.set(priorityOf(t), (byPriority.get(priorityOf(t)) ?? 0) + share);
        onlyRefill.set(priorityOf(t), false);
      }
      const note = projected.notes.get(c.id) ?? '';
      const forms = noteGoals(note).map(g => g.form);
      for (const [priority, amount] of [...byPriority].sort((a, b) => a[0] - b[0])) {
        const detail = forms
          .filter(f => f.kind !== 'goal' && f.kind !== 'remainder' && ('priority' in f ? f.priority : 0) === priority)
          .map(sentence)
          .join(' · ');
        rows.push({
          key: `${c.id}:${priority}`,
          categoryId: c.id,
          name: c.name,
          priority,
          amount,
          detail,
          refill: !!onlyRefill.get(priority),
          goals: goalsAtPriority(note, priority),
        });
      }
      if (!byPriority.size) {
        const kind = all.some(t => t.type === 'remainder') ? 'remainder' : all.some(t => t.directive === 'goal') ? 'long' : 'none';
        others.push({ id: c.id, name: c.name, kind });
      }
    }
    return { rows, others, order, loading: false, error: failed };
  }, [projected, error, key, categories, normal, sentence, orderMap]);
}
