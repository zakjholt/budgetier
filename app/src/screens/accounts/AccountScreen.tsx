// The transaction register screen. It picks what to list (a single
// account, the aggregate views, a category's month or the uncategorized
// list) and hands it to Register.
import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useParams, useSearchParams } from 'react-router';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { AccountEntity, ScheduleEntity } from '@actual-app/core/types/models';
import { markAccountRead } from '@actual-app/web/src/accounts/accountsSlice';
import { useAccount } from '@actual-app/web/src/hooks/useAccount';
import { useAccountPreviewTransactions } from '@actual-app/web/src/hooks/useAccountPreviewTransactions';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { SchedulesProvider } from '@actual-app/web/src/hooks/useCachedSchedules';
import { useCategory } from '@actual-app/web/src/hooks/useCategory';
import { useCategoryPreviewTransactions } from '@actual-app/web/src/hooks/useCategoryPreviewTransactions';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePreviewTransactions } from '@actual-app/web/src/hooks/usePreviewTransactions';
import { getSchedulesQuery } from '@actual-app/web/src/hooks/useSchedules';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import * as queries from '@actual-app/web/src/queries';
import { useDispatch } from '@actual-app/web/src/redux';
import * as bindings from '@actual-app/web/src/spreadsheet/bindings';
import { Header, Loading, Screen } from '../../ui/kit';
import { EMPTY, Register } from './Register';

export function AccountScreen() {
  const { id = 'all' } = useParams();
  const location = useLocation();
  const isCategory = location.pathname.startsWith('/categories/');
  if (isCategory) {
    return id === 'uncategorized' ? <UncategorizedRegister /> : <CategoryRegister categoryId={id} />;
  }
  if (id === 'all' || id === 'onbudget' || id === 'offbudget' || id === 'closed') {
    return <AggregateRegister view={id} />;
  }
  return <AccountRegister accountId={id} />;
}

// ---------------------------------------------------------------------------
// Data sources

function AccountRegister({ accountId }: { accountId: string }) {
  const account = useAccount(accountId);
  const schedulesQuery = useMemo(() => getSchedulesQuery(accountId), [accountId]);
  if (!account) return <Screen header={<Header back backLabel="Accounts" />}><Loading /></Screen>;
  return (
    <SchedulesProvider query={schedulesQuery}>
      <SingleAccount account={account} />
    </SchedulesProvider>
  );
}

function SingleAccount({ account }: { account: AccountEntity }) {
  const dispatch = useDispatch();
  const [showBalances] = useSyncedPref(`show-balances-${account.id}`);
  const [hideReconciled] = useSyncedPref(`hide-reconciled-${account.id}`);
  const { previewTransactions, runningBalances } = useAccountPreviewTransactions({ accountId: account.id });

  useEffect(() => {
    dispatch(markAccountRead({ id: account.id }));
  }, [account.id, dispatch]);

  const baseQuery = useCallback(
    (reconciling: boolean) => {
      let query = queries.transactions(account.id).options({ splits: 'all' }).select('*');
      if (hideReconciled === 'true' && !reconciling) {
        query = query.filter({ reconciled: { $eq: false } });
      }
      return query;
    },
    [account.id, hideReconciled],
  );

  return (
    <Register
      key={account.id}
      title={account.closed ? `Closed: ${account.name}` : account.name}
      account={account}
      baseQuery={baseQuery}
      balance={bindings.accountBalance(account.id)}
      cleared={bindings.accountBalanceCleared(account.id)}
      uncleared={bindings.accountBalanceUncleared(account.id)}
      previews={previewTransactions}
      previewBalances={runningBalances}
      runningBalances={showBalances === 'true'}
      addQuery={`account=${account.id}`}
      askScreen={{ kind: 'account', accountId: account.id, label: account.name }}
    />
  );
}

function AggregateRegister({ view }: { view: 'all' | 'onbudget' | 'offbudget' | 'closed' }) {
  const { t } = useTranslation();
  const schedulesQuery = useMemo(
    () => getSchedulesQuery(view === 'all' || view === 'closed' ? undefined : view),
    [view],
  );
  const title =
    view === 'onbudget'
      ? t('On budget')
      : view === 'offbudget'
        ? t('Off budget')
        : view === 'closed'
          ? t('Closed accounts')
          : t('All accounts');
  return (
    <SchedulesProvider query={schedulesQuery}>
      <AggregateInner view={view} title={title} />
    </SchedulesProvider>
  );
}

function AggregateInner({ view, title }: { view: 'all' | 'onbudget' | 'offbudget' | 'closed'; title: string }) {
  const { data: accounts = [] } = useAccounts();
  const filter = useCallback(
    (schedule: ScheduleEntity) => {
      if (view === 'closed') return false;
      if (view === 'all') return true;
      const account = accounts.find(a => a.id === schedule._account);
      return !!account && !account.closed && !!account.offbudget === (view === 'offbudget');
    },
    [accounts, view],
  );
  const { previewTransactions } = usePreviewTransactions({ filter });
  const baseQuery = useCallback(
    () =>
      queries
        .transactions(view === 'all' ? undefined : view)
        .options({ splits: 'all' })
        .select('*'),
    [view],
  );
  const balance =
    view === 'onbudget'
      ? bindings.onBudgetAccountBalance()
      : view === 'offbudget'
        ? bindings.offBudgetAccountBalance()
        : view === 'closed'
          ? bindings.closedAccountBalance()
          : bindings.allAccountBalance();
  return (
    <Register
      key={view}
      title={title}
      baseQuery={baseQuery}
      balance={balance}
      previews={previewTransactions}
      showAccount
      allowFilterConditions={view === 'all'}
      addQuery=""
    />
  );
}

function CategoryRegister({ categoryId }: { categoryId: string }) {
  const [params] = useSearchParams();
  const month = params.get('month') ?? monthUtils.currentMonth();
  const { data: category } = useCategory(categoryId);
  const schedulesQuery = useMemo(() => q('schedules').select('*'), []);
  if (!category) return <Screen header={<Header back backLabel="Budget" />}><Loading /></Screen>;
  return (
    <SchedulesProvider query={schedulesQuery}>
      <CategoryInner categoryId={categoryId} name={category.name} month={month} />
    </SchedulesProvider>
  );
}

function CategoryInner({ categoryId, name, month }: { categoryId: string; name: string; month: string }) {
  const locale = useLocale();
  const { previewTransactions } = useCategoryPreviewTransactions({ categoryId, month });
  const baseQuery = useCallback(
    () =>
      q('transactions')
        .options({ splits: 'inline' })
        .filter({ category: categoryId, date: { $transform: '$month', $eq: month } })
        .select('*'),
    [categoryId, month],
  );
  return (
    <Register
      key={`${categoryId}-${month}`}
      title={name}
      subtitle={monthUtils.format(month, 'MMMM yyyy', locale)}
      backLabel="Budget"
      baseQuery={baseQuery}
      balance={bindings.categoryBalance(categoryId, month)}
      cleared={bindings.categoryBalanceCleared(categoryId, month)}
      uncleared={bindings.categoryBalanceUncleared(categoryId, month)}
      balanceLabel="Spent"
      previews={previewTransactions}
      showAccount
      addQuery={`category=${categoryId}`}
      askScreen={{ kind: 'category', categoryId, month, label: `${name} · ${monthUtils.format(month, 'MMMM', locale)}` }}
    />
  );
}

function UncategorizedRegister() {
  const { t } = useTranslation();
  const baseQuery = useCallback(
    () => queries.uncategorizedTransactions().options({ splits: 'inline' }).select('*'),
    [],
  );
  return (
    <Register
      title={t('Uncategorized')}
      backLabel="Budget"
      baseQuery={baseQuery}
      balance={bindings.uncategorizedBalance()}
      previews={EMPTY}
      showAccount
      addQuery=""
      categorize
    />
  );
}
