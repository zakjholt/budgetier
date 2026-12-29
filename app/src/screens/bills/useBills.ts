// Every bill (Actual schedule) with what the Bills screens show about it:
// its name, payee, account, category, which group it's in, and whether its
// category has the money. Bills with no account are included, unlike Actual's
// own schedules query, which leaves them out.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import { getScheduledAmount } from '@actual-app/core/shared/schedules';
import type { ScheduleEntity } from '@actual-app/core/types/models';
import { useQuery } from '@tanstack/react-query';

import { budgetBoundsQueries } from '@actual-app/web/src/budget';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { useSchedules } from '@actual-app/web/src/hooks/useSchedules';
import { useSpreadsheet } from '@actual-app/web/src/hooks/useSpreadsheet';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { billAmount, billMoney, billMonth, billMonths, categoryFromActions, everyOf, groupFor, type Every, type GroupKey, type MonthBalances, type Readiness } from './bills';

export type Bill = {
  schedule: ScheduleEntity;
  id: string;
  name: string;
  payeeName: string | null;
  accountName: string | null;
  /** Positive cents. */
  amount: number;
  outgoing: boolean;
  approx: boolean;
  status: string | undefined;
  /** The category its rule sets, else the one its last payment went to. */
  category: string | null;
  categoryName: string | null;
  categoryFromRule: boolean;
  /** Its account is closed, so nothing new links to it. */
  accountClosed: boolean;
  every: Every | 'other';
  group: GroupKey | 'ended';
  ready: Readiness | undefined;
  /** The money there for it: its category's balance in `month`, less what sooner bills in that category take. */
  have: number;
  /** The budget month whose money pays it (YYYY-MM). */
  month: string;
};

/** The schedules table, every row: closed accounts and no account too. */
export const allBillsQuery = () => q('schedules').select('*');

/** Live category balances in each of `months` (YYYY-MM): `balances[month][category]`. */
export function useCategoryBalances(ids: readonly string[], months: readonly string[]): MonthBalances {
  const spreadsheet = useSpreadsheet();
  const key = [...ids].sort().join(',');
  const monthKey = [...months].sort().join(',');
  const [balances, setBalances] = useState<MonthBalances>({});
  useEffect(() => {
    const unbind: Array<() => void> = [];
    if (key && monthKey) {
      for (const month of monthKey.split(',')) {
        const sheet = monthUtils.sheetForMonth(month);
        for (const id of key.split(','))
          unbind.push(
            spreadsheet.bind(sheet, `leftover-${id}`, r =>
              setBalances(prev => ({ ...prev, [month]: { ...prev[month], [id]: (r.value as number) ?? 0 } })),
            ),
          );
      }
    }
    return () => unbind.forEach(u => u());
  }, [key, monthKey, spreadsheet]);
  return balances;
}

export function useBills() {
  const { t } = useTranslation();
  const query = useMemo(() => allBillsQuery(), []);
  const { schedules, statuses, isLoading } = useSchedules({ query });
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();
  const { data: { list: categories } = { list: [] } } = useCategories();
  const today = monthUtils.currentDay();

  // The category each bill's latest payment went to, for bills whose rule sets none.
  const [paidTo, setPaidTo] = useState<Record<string, string>>({});
  useEffect(() => {
    const ids = schedules.filter(s => !categoryFromActions(s._actions)).map(s => s.id);
    if (!ids.length) return;
    let cancelled = false;
    void (
      aqlQuery(q('transactions').filter({ schedule: { $oneof: ids }, category: { $ne: null } }).select(['schedule', 'category', 'date']).orderBy({ date: 'desc' })) as Promise<{
        data: Array<{ schedule: string; category: string }>;
      }>
    )
      .then(({ data }) => {
        if (cancelled) return;
        const out: Record<string, string> = {};
        for (const row of data) if (!(row.schedule in out)) out[row.schedule] = row.category;
        setPaidTo(out);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [schedules]);

  const base = useMemo(
    () =>
      schedules.map(s => {
        const payee = payees.find(p => p.id === s._payee);
        const account = accounts.find(a => a.id === s._account);
        const ruleCategory = categoryFromActions(s._actions);
        const category = ruleCategory ?? paidTo[s.id] ?? null;
        const status = statuses.get(s.id);
        const raw = getScheduledAmount(s._amount);
        return {
          schedule: s,
          id: s.id,
          name: s.name || payee?.name || t('Bill'),
          payeeName: payee?.name ?? null,
          accountName: account?.name ?? null,
          amount: billAmount(s._amount),
          outgoing: raw <= 0,
          approx: typeof s._amount === 'object' || s._amountOp === 'isapprox',
          status,
          category,
          categoryName: categories.find(c => c.id === category)?.name ?? null,
          categoryFromRule: !!ruleCategory,
          every: everyOf(s._date),
          accountClosed: !!account?.closed,
          // A one-off that's been paid, or a bill on a closed account, is over.
          group: (s.completed || status === 'completed' || !s.next_date || (status === 'paid' && everyOf(s._date) === 'once') || account?.closed
            ? 'ended'
            : groupFor(s.next_date, today)) as Bill['group'],
        };
      }),
    [schedules, payees, accounts, categories, statuses, paidTo, today, t],
  );

  // Each bill counts the money in its category in the month it's due, so the
  // balances come from every month a bill falls in, up to the budget's last.
  const { data: bounds } = useQuery(budgetBoundsQueries.bounds());
  const [budgetTypePref] = useSyncedPref('budgetType');
  const carries = budgetTypePref !== 'tracking';
  const lastMonth = bounds?.end ?? null;
  const categoryIds = useMemo(() => [...new Set(base.map(b => b.category).filter((c): c is string => !!c))], [base]);
  const months = useMemo(
    () => billMonths(base.filter(b => b.group !== 'ended' && b.schedule.next_date).map(b => ({ next_date: b.schedule.next_date })), today, lastMonth),
    [base, today, lastMonth],
  );
  const balances = useCategoryBalances(categoryIds, months);

  const bills: Bill[] = useMemo(() => {
    const open = base.filter(b => b.group !== 'ended' && b.status !== 'paid');
    const money = billMoney(
      open.map(b => ({ id: b.id, next_date: b.schedule.next_date, amount: b.amount, category: b.category, outgoing: b.outgoing })),
      balances,
      today,
      { lastMonth, carries },
    );
    return base.map(b => {
      const m = money.get(b.id);
      // A bill with no Ready or Short (paid, or nothing saved yet) shows its category's balance in the month it's due.
      const month = b.schedule.next_date ? billMonth(b.schedule.next_date, today, lastMonth) : monthUtils.currentMonth();
      const balance = b.category ? (balances[month]?.[b.category] ?? 0) : 0;
      return { ...b, ready: m?.ready, have: m ? m.have : Math.max(0, balance), month };
    });
  }, [base, balances, today, lastMonth, carries]);

  return { bills, isLoading };
}

/** Late bills, for the count on More and the dot on its tab. */
export function useLateBills() {
  const query = useMemo(() => allBillsQuery(), []);
  const { schedules, statuses, isLoading } = useSchedules({ query });
  const { data: accounts = [] } = useAccounts();
  return useMemo(() => {
    if (isLoading) return [];
    const closed = new Set(accounts.filter(a => a.closed).map(a => a.id));
    return schedules.filter(s => !s.completed && statuses.get(s.id) === 'missed' && !(s._account && closed.has(s._account)));
  }, [isLoading, schedules, statuses, accounts]);
}
