// The transaction register. One screen serves a single account, the
// aggregate views (all, on budget, off budget, closed), a category's month
// and the uncategorized list. Search, filter chips, cleared toggles,
// scheduled previews, running balances, reconciliation and bulk edits all
// live here.
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q, type Query } from '@actual-app/core/shared/query';
import { isPreviewId } from '@actual-app/core/shared/transactions';
import type { IntegerAmount } from '@actual-app/core/shared/util';
import type {
  AccountEntity,
  RuleConditionEntity,
  ScheduleEntity,
  TransactionEntity,
} from '@actual-app/core/types/models';

import {
  useReopenAccountMutation,
  useSyncAndDownloadMutation,
  useUpdateAccountMutation,
} from '@actual-app/web/src/accounts';
import { markAccountRead } from '@actual-app/web/src/accounts/accountsSlice';
import * as reconciliation from '@actual-app/web/src/accounts/reconciliation';
import { isAccountFailedSync } from '@actual-app/web/src/accounts/syncStatus';
import { useAccount } from '@actual-app/web/src/hooks/useAccount';
import { useAccountPreviewTransactions } from '@actual-app/web/src/hooks/useAccountPreviewTransactions';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { SchedulesProvider } from '@actual-app/web/src/hooks/useCachedSchedules';
import { useCategoriesById } from '@actual-app/web/src/hooks/useCategories';
import { useCategory } from '@actual-app/web/src/hooks/useCategory';
import { useCategoryPreviewTransactions } from '@actual-app/web/src/hooks/useCategoryPreviewTransactions';
import { useDateFormat } from '@actual-app/web/src/hooks/useDateFormat';
import { DisplayPayeeProvider, useDisplayPayee } from '@actual-app/web/src/hooks/useDisplayPayee';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePayeesById } from '@actual-app/web/src/hooks/usePayees';
import { usePreviewTransactions } from '@actual-app/web/src/hooks/usePreviewTransactions';
import { getSchedulesQuery } from '@actual-app/web/src/hooks/useSchedules';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { useTransactionBatchActions } from '@actual-app/web/src/hooks/useTransactionBatchActions';
import {
  calculateRunningBalancesTopDown,
  useTransactions,
} from '@actual-app/web/src/hooks/useTransactions';
import { useTransactionsSearch } from '@actual-app/web/src/hooks/useTransactionsSearch';
import {
  collapseModals,
  openAccountCloseModal,
  pushModal,
} from '@actual-app/web/src/modals/modalsSlice';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import * as queries from '@actual-app/web/src/queries';
import { useDispatch, useSelector } from '@actual-app/web/src/redux';
import * as bindings from '@actual-app/web/src/spreadsheet/bindings';

import { useReceiptLinkIds } from '../../receipts/useReceiptLinks';
import { haptic } from '../../ui/haptics';
import { Icon } from '../../ui/icons';
import { Button, Chip, Empty, Header, IconButton, Label, Loading, Money, Screen, cx } from '../../ui/kit';
import { ActionSheet, type SheetAction } from '../../ui/Sheet';
import { useSyncNow } from '../../ui/useSyncNow';

// Sheet bindings, both named cells and query-backed ones.
type Binding = { name: string; query?: unknown } | Parameters<typeof useSheetValue>[0];
type Filter = 'all' | 'uncleared' | 'outflow' | 'inflow';

function useNumber(binding: Binding | null): number | null {
  const value = useSheetValue(binding as never) as number | null | undefined;
  return binding ? (value ?? 0) : null;
}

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

const EMPTY: TransactionEntity[] = [];

// ---------------------------------------------------------------------------
// The register itself

type RegisterProps = {
  title: string;
  subtitle?: string;
  backLabel?: string;
  account?: AccountEntity;
  baseQuery: (reconciling: boolean) => Query;
  balance: Binding;
  cleared?: Binding;
  uncleared?: Binding;
  balanceLabel?: string;
  previews: readonly TransactionEntity[];
  previewBalances?: Map<string, IntegerAmount>;
  runningBalances?: boolean;
  showAccount?: boolean;
  allowFilterConditions?: boolean;
  addQuery: string;
  // Opening a transaction starts the categorize queue over this list.
  categorize?: boolean;
};

function applyChip(query: Query, filter: Filter) {
  switch (filter) {
    case 'uncleared':
      return query.filter({ cleared: false });
    case 'outflow':
      return query.filter({ amount: { $lt: 0 } });
    case 'inflow':
      return query.filter({ amount: { $gt: 0 } });
    default:
      return query;
  }
}

function Register(props: RegisterProps) {
  const {
    title,
    subtitle,
    backLabel = 'Accounts',
    account,
    balance,
    cleared,
    uncleared,
    balanceLabel,
    previews,
    previewBalances,
    showAccount,
    allowFilterConditions,
    addQuery,
    categorize,
  } = props;
  const { t } = useTranslation();
  const syncNow = useSyncNow();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const dateFormat = useDateFormat() || 'MM/dd/yyyy';
  const locale = useLocale();

  const reconcileParam = parseInt(searchParams.get('reconcile') ?? '', 10);
  const reconcileAmount = Number.isNaN(reconcileParam) ? null : reconcileParam;
  const isReconciling = account != null && reconcileAmount != null;

  const [chip, setChip] = useState<Filter>('all');
  const [conditionFilters, setConditionFilters] = useState<unknown[] | null>(null);
  const filterConditions: RuleConditionEntity[] =
    (allowFilterConditions && (location.state as { filterConditions?: RuleConditionEntity[] } | null)?.filterConditions) || [];
  const filterKey = JSON.stringify(filterConditions);

  useEffect(() => {
    if (filterConditions.length === 0) {
      setConditionFilters(null);
      return;
    }
    let stale = false;
    void send('make-filters-from-conditions', { conditions: filterConditions }).then(result => {
      if (!stale) setConditionFilters((result as { filters: unknown[] }).filters);
    });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  const rootQuery = useCallback(() => {
    let query = props.baseQuery(isReconciling);
    if (conditionFilters) query = query.filter({ $and: conditionFilters });
    return applyChip(query, chip);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.baseQuery, isReconciling, conditionFilters, chip]);

  const [query, setQuery] = useState<Query>(() => rootQuery());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const searchRef = useRef('');
  const { isSearching, search } = useTransactionsSearch({
    updateQuery: setQuery,
    resetQuery: () => setQuery(rootQuery()),
    dateFormat,
  });
  useEffect(() => {
    setQuery(rootQuery());
    if (searchRef.current !== '') search(searchRef.current);
  }, [rootQuery, search]);

  const balanceValue = useNumber(balance);
  const showRunning = !!props.runningBalances && !!account && !isSearching && chip === 'all';
  const {
    transactions,
    runningBalances,
    isPending,
    isFetchingNextPage,
    fetchNextPage,
    hasNextPage,
  } = useTransactions({
    query,
    options: {
      calculateRunningBalances: showRunning ? calculateRunningBalancesTopDown : false,
      startingBalance: balanceValue ?? 0,
    },
  });

  const showPreviews = !isSearching && !isReconciling && chip !== 'inflow' && chip !== 'outflow' && !conditionFilters;
  const list = useMemo(() => {
    const rows = isSearching ? [...transactions] : transactions.filter(t => !t.is_child);
    return showPreviews ? [...previews, ...rows] : rows;
  }, [isSearching, previews, showPreviews, transactions]);
  const balances = useMemo(
    () => new Map<string, IntegerAmount>([...(previewBalances ?? []), ...runningBalances]),
    [previewBalances, runningBalances],
  );

  // Selection for bulk edits.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selecting = selected.size > 0;
  const toggleSelected = useCallback((id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const clearSelection = useCallback(() => setSelected(new Set()), []);

  const { onBatchEdit, onBatchDelete, onBatchDuplicate } = useTransactionBatchActions();

  const onToggleCleared = useCallback(
    (transaction: TransactionEntity) => {
      if (isPreviewId(transaction.id)) return;
      if (transaction.reconciled) {
        dispatch(
          pushModal({
            modal: {
              name: 'confirm-transaction-edit',
              options: {
                confirmReason: 'unlockReconciled',
                onConfirm: () => {
                  void reconciliation.unlockTransaction(transaction.id);
                },
              },
            },
          }),
        );
      } else {
        void onBatchEdit({ name: 'cleared', ids: [transaction.id] });
      }
    },
    [dispatch, onBatchEdit],
  );

  const onOpen = useCallback(
    (transaction: TransactionEntity) => {
      if (selecting) {
        if (!isPreviewId(transaction.id)) toggleSelected(transaction.id);
        return;
      }
      if (!isPreviewId(transaction.id)) {
        const id = transaction.parent_id ?? transaction.id;
        if (categorize) {
          const ids = [...new Set(transactions.filter(x => !isPreviewId(x.id)).map(x => x.parent_id ?? x.id))];
          navigate(`/transactions/${id}`, { state: { queue: { ids } } });
        } else navigate(`/transactions/${id}`);
        return;
      }
      const done = () => dispatch(collapseModals({ rootModalName: 'scheduled-transaction-menu' }));
      dispatch(
        pushModal({
          modal: {
            name: 'scheduled-transaction-menu',
            options: {
              transactionId: transaction.id,
              onPost: async (transactionId: string, today = false) => {
                await send('schedule/post-transaction', { id: transactionId.split('/')[1], today });
                done();
              },
              onSkip: async (transactionId: string) => {
                await send('schedule/skip-next-date', { id: transactionId.split('/')[1] });
                done();
              },
              onComplete: async (transactionId: string) => {
                await send('schedule/update', { schedule: { id: transactionId.split('/')[1], completed: true } });
                done();
              },
            },
          },
        }),
      );
    },
    [dispatch, navigate, selecting, toggleSelected, categorize, transactions],
  );

  // Account actions.
  const { mutate: updateAccount } = useUpdateAccountMutation();
  const { mutate: reopenAccount } = useReopenAccountMutation();
  const syncAndDownload = useSyncAndDownloadMutation();
  const [showViewMenu, setShowViewMenu] = useState(false);
  const [showBulkMore, setShowBulkMore] = useState(false);
  const [, setShowBalancesPref] = useSyncedPref(`show-balances-${account?.id ?? 'none'}`);
  const [hideReconciledPref, setHideReconciledPref] = useSyncedPref(`hide-reconciled-${account?.id ?? 'none'}`);

  const startReconcile = useCallback(() => {
    if (!account) return;
    dispatch(
      pushModal({
        modal: {
          name: 'account-reconcile',
          options: {
            accountId: account.id,
            onReconcile: (amount: number) => {
              setSearchParams(
                prev => {
                  prev.set('reconcile', String(amount));
                  return prev;
                },
                { replace: true },
              );
              dispatch(collapseModals({ rootModalName: 'account-menu' }));
            },
          },
        },
      }),
    );
  }, [account, dispatch, setSearchParams]);

  const exitReconcile = useCallback(() => {
    setSearchParams(
      prev => {
        prev.delete('reconcile');
        return prev;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const openAccountMenu = useCallback(() => {
    if (!account) return;
    dispatch(
      pushModal({
        modal: {
          name: 'account-menu',
          options: {
            accountId: account.id,
            onSave: (next: AccountEntity) => updateAccount({ account: next }),
            onEditNotes: (id: string) =>
              dispatch(
                pushModal({
                  modal: {
                    name: 'notes',
                    options: {
                      id: `account-${id}`,
                      name: account.name,
                      onSave: async (noteId: string, note: string) => {
                        await send('notes-save', { id: noteId, note });
                      },
                    },
                  },
                }),
              ),
            onCloseAccount: () => void dispatch(openAccountCloseModal({ accountId: account.id })),
            onReopenAccount: () => reopenAccount({ id: account.id }),
            onReconcile: startReconcile,
          },
        },
      }),
    );
  }, [account, dispatch, reopenAccount, startReconcile, updateAccount]);

  // Exports what the register shows (search and filters included), like
  // desktop Actual's account menu.
  const exportTransactions = useCallback(async () => {
    const csv = await send('transactions-export-query', { query: query.serialize() });
    const name = (account?.name ?? title).replace(/[()]/g, '').replace(/\s+/g, '-');
    try {
      await window.Actual.saveFile(csv, `${name || 'transactions'}.csv`, t('Export transactions'));
    } catch {
      dispatch(addNotification({ notification: { type: 'error', message: t('Could not export the transactions.') } }));
    }
  }, [account?.name, dispatch, query, t, title]);

  const viewActions: SheetAction[] = [];
  if (account) {
    viewActions.push(
      { key: 'settings', label: t('Account settings'), icon: 'settings', onSelect: openAccountMenu },
      { key: 'reconcile', label: t('Reconcile'), icon: 'reconcile', onSelect: startReconcile },
      {
        key: 'running',
        label: t('Show running balance'),
        icon: 'sliders',
        selected: !!props.runningBalances,
        onSelect: () => setShowBalancesPref(props.runningBalances ? 'false' : 'true'),
      },
      {
        key: 'reconciled',
        label: t('Hide reconciled transactions'),
        icon: 'lock',
        selected: hideReconciledPref === 'true',
        onSelect: () => setHideReconciledPref(hideReconciledPref === 'true' ? 'false' : 'true'),
      },
    );
    viewActions.push({
      key: 'import',
      label: t('Import transactions'),
      icon: 'upload',
      onSelect: async () => {
        const files = await window.Actual.openFileDialog({
          filters: [{ name: t('Financial files'), extensions: ['qif', 'ofx', 'qfx', 'csv', 'tsv', 'xlsx', 'xml'] }],
        });
        if (files && files.length > 0) {
          dispatch(
            pushModal({
              modal: { name: 'import-transactions', options: { accountId: account.id, filename: files[0], onImported: () => {} } },
            }),
          );
        }
      },
    });
    viewActions.push({
      key: 'export',
      label: t('Export transactions'),
      icon: 'download',
      onSelect: () => void exportTransactions(),
    });
    if (account.bank) {
      viewActions.push({
        key: 'sync',
        label: t('Sync with bank'),
        icon: 'sync',
        onSelect: () => syncAndDownload.mutate({ id: account.id }),
      });
    }
  }
  viewActions.push({
    key: 'select',
    label: t('Select transactions'),
    icon: 'check',
    onSelect: () => {
      const first = list.find(tx => !isPreviewId(tx.id));
      if (first) setSelected(new Set([first.id]));
    },
  });

  const selectedIds = [...selected];
  const bulkMore: SheetAction[] = [
    { key: 'payee', label: t('Set payee'), icon: 'payee', onSelect: () => void onBatchEdit({ name: 'payee', ids: selectedIds, onSuccess: clearSelection }) },
    { key: 'account', label: t('Move to account'), icon: 'accounts', onSelect: () => void onBatchEdit({ name: 'account', ids: selectedIds, onSuccess: clearSelection }) },
    { key: 'date', label: t('Set date'), icon: 'calendar', onSelect: () => void onBatchEdit({ name: 'date', ids: selectedIds, onSuccess: clearSelection }) },
    { key: 'amount', label: t('Set amount'), icon: 'edit', onSelect: () => void onBatchEdit({ name: 'amount', ids: selectedIds, onSuccess: clearSelection }) },
    { key: 'notes', label: t('Edit notes'), icon: 'note', onSelect: () => void onBatchEdit({ name: 'notes', ids: selectedIds, onSuccess: clearSelection }) },
    { key: 'duplicate', label: t('Duplicate'), icon: 'copy', onSelect: () => void onBatchDuplicate({ ids: selectedIds, onSuccess: clearSelection }) },
  ];

  const header = (
    <Header
      back
      backLabel={backLabel}
      center={
        account ? (
          <button type="button" className="s-title s-title-button" onClick={openAccountMenu} data-testid="account-title">
            {title}
          </button>
        ) : (
          <h1 className="s-title" data-testid="account-title">{title}</h1>
        )
      }
      right={
        <>
          <IconButton icon="search" label={t('Search')} active={searchOpen} onClick={() => setSearchOpen(v => !v)} />
          <IconButton icon="plus" label={t('Add transaction')} onClick={() => navigate(`/transactions/new${addQuery ? `?${addQuery}` : ''}`)} />
          <IconButton icon="menu" label={t('More options')} onClick={() => setShowViewMenu(true)} />
        </>
      }
    />
  );

  return (
    <Screen onRefresh={syncNow} header={header} testId="register">
      <div className="s-acct-top">
        {subtitle && <Label>{subtitle}</Label>}
        {!subtitle && <Label>{balanceLabel ?? t('Balance')}</Label>}
        <Money value={balanceValue} tone={(balanceValue ?? 0) < 0 ? 'flare' : 'text'} className="s-big" testId="register-balance" />
      </div>
      {(cleared || uncleared || account?.bank) && (
        <div className="s-minicards">
          {cleared && <MiniCard label={t('Cleared')} binding={cleared} testId="cleared-balance" />}
          {uncleared && <MiniCard label={t('Uncleared')} binding={uncleared} testId="uncleared-balance" />}
          {account && <BankSyncCard account={account} onSync={() => syncAndDownload.mutate({ id: account.id })} onLink={openAccountMenu} />}
        </div>
      )}

      {isReconciling && account && (
        <ReconcileBar
          account={account}
          target={reconcileAmount!}
          onExit={exitReconcile}
          onDone={async () => {
            const did = await reconciliation.finishReconciliation(account.id, reconcileAmount);
            if (did) updateAccount({ account: { ...account, last_reconciled: String(Date.now()) } });
            exitReconcile();
          }}
          onCreate={async diff => {
            await reconciliation.createReconciliationTransaction(account.id, diff);
          }}
        />
      )}

      {searchOpen && (
        <label className="s-search">
          <Icon name="search" size={16} />
          <input
            autoFocus
            type="search"
            placeholder={t('Search {{name}}', { name: title })}
            aria-label={t('Search transactions')}
            value={searchText}
            onChange={e => {
              setSearchText(e.target.value);
              searchRef.current = e.target.value;
              search(e.target.value);
            }}
          />
        </label>
      )}

      <div className="s-chips" role="group" aria-label={t('Filter')}>
        <Chip active={chip === 'all'} onClick={() => setChip('all')}>{t('All')}</Chip>
        <Chip active={chip === 'uncleared'} onClick={() => setChip('uncleared')}>{t('Uncleared')}</Chip>
        <Chip active={chip === 'outflow'} onClick={() => setChip('outflow')}>{t('Outflow')}</Chip>
        <Chip active={chip === 'inflow'} onClick={() => setChip('inflow')}>{t('Inflow')}</Chip>
        {conditionFilters && (
          <Chip active tone="wire" icon="filter" onClick={() => navigate(location.pathname, { replace: true, state: null })}>
            {t('Report filter')} ✕
          </Chip>
        )}
      </div>

      <div className="s-txhead">
        <Label>{t('Payee · Category')}</Label>
        <Label>{t('Amount')}</Label>
      </div>

      {isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty icon="file" title={isSearching ? t('No matching transactions') : t('No transactions')}>
          {!isSearching && t('Add one with the + button.')}
        </Empty>
      ) : (
        <DisplayPayeeProvider transactions={list}>
          <TxList
            transactions={list}
            balances={balances}
            showRunning={showRunning}
            showAccount={!!showAccount}
            selected={selected}
            onOpen={onOpen}
            onLongPress={tx => !isPreviewId(tx.id) && toggleSelected(tx.id)}
            onToggleCleared={onToggleCleared}
            locale={locale}
          />
          <LoadMore hasMore={!!hasNextPage} loading={isFetchingNextPage} onMore={() => void fetchNextPage()} />
        </DisplayPayeeProvider>
      )}

      {selecting && (
        <div className="s-bulkbar" role="toolbar" aria-label={t('Selected transactions')} data-testid="bulk-bar">
          <span className="s-label">{t('{{count}} selected', { count: selected.size })}</span>
          <Button icon="tag" onClick={() => void onBatchEdit({ name: 'category', ids: selectedIds, onSuccess: clearSelection })}>
            {t('Category')}
          </Button>
          <Button icon="check" onClick={() => void onBatchEdit({ name: 'cleared', ids: selectedIds, onSuccess: clearSelection })}>
            {t('Cleared')}
          </Button>
          <Button icon="trash" variant="danger" onClick={() => void onBatchDelete({ ids: selectedIds, onSuccess: clearSelection })}>
            {t('Delete')}
          </Button>
          <Button icon="menu" onClick={() => setShowBulkMore(true)}>{t('More')}</Button>
          <IconButton icon="x" label={t('Cancel selection')} onClick={clearSelection} />
        </div>
      )}

      {showViewMenu && (
        <ActionSheet title={title} actions={viewActions} onClose={() => setShowViewMenu(false)} testId="register-menu" />
      )}
      {showBulkMore && (
        <ActionSheet title={t('Edit {{count}} transactions', { count: selected.size })} actions={bulkMore} onClose={() => setShowBulkMore(false)} />
      )}
    </Screen>
  );
}

function MiniCard({ label, binding, testId }: { label: string; binding: Binding; testId: string }) {
  const value = useNumber(binding);
  return (
    <div className="s-minicard">
      <Label>{label}</Label>
      <Money value={value} tone={(value ?? 0) < 0 ? 'flare' : 'text'} testId={testId} />
    </div>
  );
}

function BankSyncCard({ account, onSync, onLink }: { account: AccountEntity; onSync: () => void; onLink: () => void }) {
  const { t } = useTranslation();
  const syncing = useSelector(state => state.account.accountsSyncing.includes(account.id));
  const failed = useSelector(state => !!state.account.failedAccounts[account.id]) || isAccountFailedSync(account);
  if (!account.bank) {
    return (
      <button type="button" className="s-minicard" onClick={onLink}>
        <Label>{t('Bank sync')}</Label>
        <span className="s-minicard-value t-dim">{t('Not linked')}</span>
      </button>
    );
  }
  const last = account.last_sync ? new Date(Number(account.last_sync)) : null;
  return (
    <button type="button" className="s-minicard" onClick={onSync} data-testid="bank-sync-card">
      <Label>{t('Bank sync')}</Label>
      <span className={cx('s-minicard-value', syncing ? 't-wire' : failed ? 't-flare' : 't-volt')}>
        {syncing ? t('Syncing…') : failed ? t('Needs attention') : last ? relativeTime(last) : t('Linked')}
      </span>
    </button>
  );
}

function relativeTime(date: Date) {
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function ReconcileBar({
  account,
  target,
  onExit,
  onDone,
  onCreate,
}: {
  account: AccountEntity;
  target: number;
  onExit: () => void;
  onDone: () => Promise<void>;
  onCreate: (diff: number) => Promise<void>;
}) {
  const { t } = useTranslation();
  const cleared = useNumber(bindings.accountBalanceCleared(account.id)) ?? 0;
  const [busy, setBusy] = useState(false);
  const diff = target - cleared;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cx('s-banner', diff === 0 ? 's-banner-volt' : 's-banner-wire')} data-testid="reconcile-bar">
      <Icon name="reconcile" size={18} />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {diff === 0 ? (
          <span>{t('All reconciled. Your cleared balance matches the bank.')}</span>
        ) : (
          <span>
            {t('Cleared balance')} <Money value={cleared} /> {t('differs from your bank by')} <Money value={diff} tone="flare" />
          </span>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {diff === 0 ? (
            <Button variant="primary" busy={busy} onClick={() => void run(onDone)}>{t('Lock reconciled')}</Button>
          ) : (
            <Button busy={busy} onClick={() => void run(() => onCreate(diff))}>{t('Create adjustment')}</Button>
          )}
          <Button variant="ghost" onClick={onExit}>{t('Exit')}</Button>
        </div>
      </div>
    </div>
  );
}

function LoadMore({ hasMore, loading, onMore }: { hasMore: boolean; loading: boolean; onMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hasMore || typeof IntersectionObserver === 'undefined' || !ref.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) onMore();
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [hasMore, onMore]);
  if (!hasMore) return null;
  return (
    <div ref={ref} style={{ display: 'flex', justifyContent: 'center', padding: 12 }}>
      <Button variant="ghost" busy={loading} onClick={onMore}>Load more</Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rows

function TxList({
  transactions,
  balances,
  showRunning,
  showAccount,
  selected,
  onOpen,
  onLongPress,
  onToggleCleared,
  locale,
}: {
  transactions: TransactionEntity[];
  balances: Map<string, IntegerAmount>;
  showRunning: boolean;
  showAccount: boolean;
  selected: Set<string>;
  onOpen: (tx: TransactionEntity) => void;
  onLongPress: (tx: TransactionEntity) => void;
  onToggleCleared: (tx: TransactionEntity) => void;
  locale: ReturnType<typeof useLocale>;
}) {
  const today = monthUtils.currentDay();
  const year = today.slice(0, 4);
  const withReceipt = useReceiptLinkIds();
  const sections: Array<{ date: string; preview: boolean; rows: TransactionEntity[] }> = [];
  for (const tx of transactions) {
    const preview = isPreviewId(tx.id);
    const last = sections[sections.length - 1];
    if (last && last.date === tx.date && last.preview === preview) last.rows.push(tx);
    else sections.push({ date: tx.date, preview, rows: [tx] });
  }
  const dayTotal = (rows: TransactionEntity[]) => rows.reduce((sum, tx) => sum + (tx.amount ?? 0), 0);

  return (
    <div role="list" aria-label="Transactions">
      {sections.map((section, i) => (
        <Fragment key={`${section.date}-${section.preview}-${i}`}>
          <div className="s-daterow">
            <Label className={section.preview ? 't-wire' : undefined}>
              {section.preview ? 'Scheduled · ' : ''}
              {monthUtils.format(section.date, section.date.startsWith(year) ? 'EEE, MMM d' : 'EEE, MMM d, yyyy', locale)}
            </Label>
            {!section.preview && (
              <Money
                value={dayTotal(section.rows)}
                tone="dim"
                sign
                className="s-daterow-total"
                testId="day-total"
              />
            )}
          </div>
          {section.rows.map(tx => (
            <TxRow
              key={tx.id}
              tx={tx}
              balance={showRunning ? balances.get(tx.id) : undefined}
              showAccount={showAccount}
              hasReceipt={withReceipt.has(tx.id)}
              selected={selected.has(tx.id)}
              onOpen={onOpen}
              onLongPress={onLongPress}
              onToggleCleared={onToggleCleared}
            />
          ))}
        </Fragment>
      ))}
    </div>
  );
}

function TxRow({
  tx,
  balance,
  showAccount,
  hasReceipt,
  selected,
  onOpen,
  onLongPress,
  onToggleCleared,
}: {
  tx: TransactionEntity;
  balance: number | undefined;
  showAccount: boolean;
  hasReceipt: boolean;
  selected: boolean;
  onOpen: (tx: TransactionEntity) => void;
  onLongPress: (tx: TransactionEntity) => void;
  onToggleCleared: (tx: TransactionEntity) => void;
}) {
  const { t } = useTranslation();
  const payeeName = useDisplayPayee({ transaction: tx });
  const { data: categories } = useCategoriesById();
  const { data: payees = {} } = usePayeesById();
  const { data: accounts = [] } = useAccounts();
  const preview = isPreviewId(tx.id);
  const payee = tx.payee ? payees[tx.payee] : undefined;
  const transferAccount = payee?.transfer_acct ? accounts.find(a => a.id === payee.transfer_acct) : undefined;
  const account = accounts.find(a => a.id === tx.account);

  const category = tx.category ? categories?.list[tx.category] : undefined;
  let categoryCell: ReactNode;
  if (tx.is_parent) categoryCell = <span className="t-wire">{t('Split')}</span>;
  else if (transferAccount) categoryCell = <span>{t('Transfer')}</span>;
  else if (category) categoryCell = <span>{category.name}</span>;
  else if (!preview && account && !account.offbudget) categoryCell = <span className="t-flare">{t('Uncategorized')}</span>;
  const dotColor = tx.is_parent
    ? 'var(--wire)'
    : transferAccount
      ? 'var(--dim)'
      : category
        ? groupTint(category.group)
        : 'var(--flare)';
  const extra: string[] = [];
  if (showAccount && account) extra.push(account.name);
  if (tx.notes) extra.push(tx.notes);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const startPress = () => {
    longPressed.current = false;
    timer.current = setTimeout(() => {
      longPressed.current = true;
      haptic('longPress');
      onLongPress(tx);
    }, 450);
  };
  const endPress = () => {
    if (timer.current) clearTimeout(timer.current);
  };


  return (
    <div
      role="listitem"
      className={cx('s-tx', preview && 's-tx-sched', selected && 's-tx-selected')}
      data-testid="transaction"
      data-id={tx.id}
      aria-selected={selected || undefined}
    >
      <button
        type="button"
        className="s-tx-main s-tx-open"
        onClick={() => {
          if (longPressed.current) {
            longPressed.current = false;
            return;
          }
          onOpen(tx);
        }}
        onPointerDown={startPress}
        onPointerUp={endPress}
        onPointerLeave={endPress}
        onContextMenu={e => {
          e.preventDefault();
          onLongPress(tx);
        }}
      >
        <span className="s-tx-payee">
          {transferAccount && <Icon name="transfer" size={13} />}
          {preview && tx.schedule && <Icon name="repeat" size={12} />}
          <span className="s-tx-name">{payeeName || (transferAccount ? transferAccount.name : t('No payee'))}</span>
          {hasReceipt && (
            <span className="s-tx-receipt" role="img" aria-label={t('Has receipt')} data-testid="tx-receipt">
              <Icon name="receipt" size={13} />
            </span>
          )}
        </span>
        <span className="s-tx-cat" data-testid="tx-category">
          {categoryCell && <span className="s-tx-dot" aria-hidden="true" style={{ background: dotColor }} />}
          {categoryCell && <span className="s-tx-catname">{categoryCell}</span>}
          {extra.length > 0 && <span className="s-tx-extra">{(categoryCell ? '· ' : '') + extra.join(' · ')}</span>}
        </span>
      </button>
      {preview ? (
        <span className="s-tx-amt">
          <Money value={tx.amount} tone="wire" sign={tx.amount > 0} />
        </span>
      ) : (
        <button
          type="button"
          className={cx('s-tx-amt', !tx.cleared && !tx.reconciled && 's-tx-pending')}
          aria-label={tx.reconciled ? t('Reconciled') : tx.cleared ? t('Cleared') : t('Not cleared')}
          aria-pressed={!!tx.cleared}
          onClick={() => {
            haptic('tick');
            onToggleCleared(tx);
          }}
        >
          <Money value={tx.amount} tone={!tx.cleared && !tx.reconciled ? 'dim' : tx.amount > 0 ? 'volt' : 'text'} sign={tx.amount > 0} />
          {!tx.cleared && !tx.reconciled ? (
            <span className="s-tx-state t-flare">{t('Pending')}</span>
          ) : balance != null ? (
            <Money value={balance} tone="dim" className="s-tx-balance" />
          ) : tx.reconciled ? (
            <span className="s-tx-state"><Icon name="lock" size={9} /></span>
          ) : null}
        </button>
      )}
    </div>
  );
}

const TINTS = ['var(--volt)', 'var(--wire)', '#c9a0ff', '#6fd6c6', '#f2c94c', '#ff8fa3'];
function groupTint(group: string | undefined) {
  if (!group) return 'var(--dim)';
  let h = 0;
  for (let i = 0; i < group.length; i++) h = (h * 31 + group.charCodeAt(i)) | 0;
  return TINTS[Math.abs(h) % TINTS.length];
}
