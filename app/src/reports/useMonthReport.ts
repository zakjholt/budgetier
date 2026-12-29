// Live data for the month report: thirteen months of budget transactions
// (the month and the twelve before it) and the budget's numbers for one or
// more months. Both update when transactions or the budget change.
import { useEffect, useMemo, useState } from 'react';

import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { useQuery } from '@actual-app/web/src/hooks/useQuery';
import { useSchedules } from '@actual-app/web/src/hooks/useSchedules';
import { useSpreadsheet } from '@actual-app/web/src/hooks/useSpreadsheet';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import { allBillsQuery } from '../screens/bills/useBills';
import type { BudgetType } from '../screens/budget/useBudgetMenus';

import { autoDiscretionary, billCategories, countsIn, firstMonth, usualMonths, usualSpend } from './monthReport';
import type { PlanNumbers, ReportTx, Upcoming } from './monthReport';
import { resolveDiscretionary, useDiscretionaryPicks } from './reportKinds';
import { upcomingInMonth } from './upcomingBills';

/** Budget transactions from twelve months before `month` to its end, transfers between budget accounts left out. */
export function useReportTransactions(month: string) {
  const start = monthUtils.firstDayOfMonth(monthUtils.subMonths(month, 12));
  const end = monthUtils.lastDayOfMonth(month);
  const { data, isLoading } = useQuery<ReportTx>(
    () =>
      q('transactions')
        .filter({
          'account.offbudget': false,
          is_parent: false,
          date: { $gte: start, $lte: end },
          $or: [{ transfer_id: null }, { category: { $ne: null } }],
        })
        .options({ splits: 'inline' })
        .select(['date', 'category', 'amount', 'payee']),
    [start, end],
  );
  return { txs: data, loading: isLoading && !data };
}

type Cells = Record<string, Partial<Record<'budgeted' | 'sum' | 'balance', number>>>;

/**
 * Budgeted, spent and balance for categories across months, keyed
 * `${month}:${id}`. Months must already be in the budget's range.
 */
export function useBudgetNumbers(budgetType: BudgetType, months: readonly string[], ids: readonly string[]) {
  const spreadsheet = useSpreadsheet();
  const key = `${budgetType}|${months.join(',')}|${ids.join(',')}`;
  const [cells, setCells] = useState<{ key: string; values: Cells }>({ key, values: {} });

  useEffect(() => {
    const b = budgetType === 'tracking' ? trackingBudget : envelopeBudget;
    setCells({ key, values: {} });
    const set = (cell: string, field: 'budgeted' | 'sum' | 'balance') => (r: { value: unknown }) =>
      setCells(prev =>
        prev.key !== key ? prev : { key, values: { ...prev.values, [cell]: { ...prev.values[cell], [field]: (r.value as number) ?? 0 } } },
      );
    const unbind = months.flatMap(month => {
      const sheet = monthUtils.sheetForMonth(month);
      return ids.flatMap(id => [
        spreadsheet.bind(sheet, b.catBudgeted(id), set(`${month}:${id}`, 'budgeted')),
        spreadsheet.bind(sheet, b.catSumAmount(id), set(`${month}:${id}`, 'sum')),
        spreadsheet.bind(sheet, b.catBalance(id), set(`${month}:${id}`, 'balance')),
      ]);
    });
    return () => unbind.forEach(u => u());
    // months and ids are captured by key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, spreadsheet]);

  return useMemo(() => {
    const out = new Map<string, PlanNumbers>();
    if (cells.key !== key) return out;
    for (const [cell, c] of Object.entries(cells.values)) {
      if (c.budgeted === undefined || c.sum === undefined || c.balance === undefined) continue;
      out.set(cell, { budgeted: c.budgeted, spent: -c.sum, balance: c.balance });
    }
    return out;
  }, [cells, key]);
}

/**
 * Which expense categories are discretionary in one month's report: your
 * choices first, then the report's guess. Null while the budget's numbers load.
 */
export function useDiscretionary(
  budgetType: BudgetType,
  month: string,
  txs: readonly ReportTx[],
  incomeIds: ReadonlySet<string>,
  expenseIds: readonly string[],
) {
  const months = useMemo(() => [month], [month]);
  const cells = useBudgetNumbers(budgetType, months, expenseIds);
  const [picks, setPick] = useDiscretionaryPicks();
  const numbers = useMemo(() => new Map([...cells].map(([k, v]) => [k.slice(month.length + 1), v])), [cells, month]);
  const ready = numbers.size >= expenseIds.length;
  const auto = useMemo(() => {
    if (!ready) return new Map<string, boolean>();
    const usual = usualMonths(month, firstMonth(txs));
    return autoDiscretionary(expenseIds, numbers, billCategories(txs, incomeIds, usual), countsIn(txs, month), usualSpend(txs, incomeIds, usual), usual.length);
  }, [ready, month, txs, incomeIds, expenseIds, numbers]);
  const discretionary = useMemo(() => resolveDiscretionary(expenseIds, picks, auto), [expenseIds, picks, auto]);
  return ready ? { numbers, discretionary, setPick } : null;
}

/**
 * Bills still to come in `month`, for the expected part of Money in and out.
 * Like the report, it leaves out bills on off-budget accounts and transfers
 * between budget accounts. Null while bills load.
 */
export function useUpcomingBills(month: string): Upcoming | null {
  const query = useMemo(() => allBillsQuery(), []);
  const { schedules, statuses, isLoading } = useSchedules({ query });
  const { data: accounts = [] } = useAccounts();
  const { data: payees = [] } = usePayees();
  return useMemo(() => {
    if (isLoading) return null;
    const onBudget = new Set(accounts.filter(a => !a.offbudget && !a.closed).map(a => a.id));
    const known = new Set(accounts.map(a => a.id));
    const transferTo = new Map(payees.filter(p => p.transfer_acct).map(p => [p.id, p.transfer_acct as string]));
    const counted = schedules.filter(s => {
      if (s._account && (!known.has(s._account) || !onBudget.has(s._account))) return false;
      const to = s._payee ? transferTo.get(s._payee) : undefined;
      return !(to && onBudget.has(to));
    });
    return upcomingInMonth(
      counted.map(s => ({ completed: s.completed, next_date: s.next_date, _conditions: s._conditions, _amount: s._amount, status: statuses.get(s.id) })),
      month,
    );
  }, [isLoading, schedules, statuses, accounts, payees, month]);
}
