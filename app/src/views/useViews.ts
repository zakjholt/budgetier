// Saved budget views: the list lives in a synced pref so every device sees the
// same views, and the view picked on the Budget screen is a local pref.
import { useCallback, useEffect, useMemo, useState } from 'react';

import * as monthUtils from '@actual-app/core/shared/months';

import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';
import { useSpreadsheet } from '@actual-app/web/src/hooks/useSpreadsheet';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import type { BudgetType } from '../screens/budget/useBudgetMenus';

import { SELECTED_VIEW_PREF, VIEWS_PREF, formatViews, parseViews } from './views';
import type { BudgetView, CategoryNumbers } from './views';

export function useViews() {
  const [raw, setRaw] = useSyncedPref(VIEWS_PREF as never) as unknown as [string | undefined, (v: string) => void];
  const views = useMemo(() => parseViews(raw), [raw]);
  const save = useCallback((next: BudgetView[]) => setRaw(formatViews(next)), [setRaw]);
  return [views, save] as const;
}

/** The view picked on the Budget screen, or null for All. */
export function useSelectedView() {
  const [raw, setRaw] = useLocalPref(SELECTED_VIEW_PREF as never) as unknown as [
    string | null | undefined,
    (v: string | null) => void,
  ];
  return [raw || null, setRaw] as const;
}

type Cells = Record<string, Partial<Record<'budgeted' | 'sum' | 'balance', number>>>;

/** Live budgeted, spent and balance for the given categories in one month. */
export function useCategoryNumbers(budgetType: BudgetType, month: string, ids: string[]) {
  const spreadsheet = useSpreadsheet();
  const sheet = monthUtils.sheetForMonth(month);
  const key = ids.join(',');
  const [cells, setCells] = useState<{ sheet: string; values: Cells }>({ sheet, values: {} });

  useEffect(() => {
    const b = budgetType === 'tracking' ? trackingBudget : envelopeBudget;
    const list = key ? key.split(',') : [];
    setCells({ sheet, values: {} });
    const set = (id: string, field: 'budgeted' | 'sum' | 'balance') => (r: { value: unknown }) =>
      setCells(prev =>
        prev.sheet !== sheet
          ? prev
          : {
              sheet,
              values: { ...prev.values, [id]: { ...prev.values[id], [field]: (r.value as number) ?? 0 } },
            },
      );
    const unbind = list.flatMap(id => [
      spreadsheet.bind(sheet, b.catBudgeted(id), set(id, 'budgeted')),
      spreadsheet.bind(sheet, b.catSumAmount(id), set(id, 'sum')),
      spreadsheet.bind(sheet, b.catBalance(id), set(id, 'balance')),
    ]);
    return () => unbind.forEach(u => u());
  }, [budgetType, key, sheet, spreadsheet]);

  return useMemo(() => {
    const out = new Map<string, CategoryNumbers>();
    if (cells.sheet !== sheet) return out;
    for (const [id, c] of Object.entries(cells.values)) {
      if (c.budgeted === undefined || c.sum === undefined || c.balance === undefined) continue;
      out.set(id, { budgeted: c.budgeted, spent: -c.sum, balance: c.balance });
    }
    return out;
  }, [cells, sheet]);
}
