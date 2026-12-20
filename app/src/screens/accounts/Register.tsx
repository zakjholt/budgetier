// The register itself: search, filter chips, cleared toggles, scheduled
// previews, running balances, reconciliation and bulk edits for whatever
// list of transactions the screen hands it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { send } from '@actual-app/core/platform/client/connection';
import { type Query } from '@actual-app/core/shared/query';
import { isPreviewId } from '@actual-app/core/shared/transactions';
import type { IntegerAmount } from '@actual-app/core/shared/util';
import type { AccountEntity, RuleConditionEntity, TransactionEntity } from '@actual-app/core/types/models';
import {
  useReopenAccountMutation,
  useSyncAndDownloadMutation,
  useUpdateAccountMutation,
} from '@actual-app/web/src/accounts';
import * as reconciliation from '@actual-app/web/src/accounts/reconciliation';
import { useDateFormat } from '@actual-app/web/src/hooks/useDateFormat';
import { DisplayPayeeProvider } from '@actual-app/web/src/hooks/useDisplayPayee';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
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
import { useDispatch } from '@actual-app/web/src/redux';
import { AskButton } from '../../assistant/AskSheet';
import type { ScreenContext } from '../../assistant/tools';
import { Icon } from '../../ui/icons';
import { Banner, Button, Chip, Empty, Header, IconButton, Label, Loading, Money, Screen } from '../../ui/kit';
import { ActionSheet, type SheetAction } from '../../ui/Sheet';
import { useSyncNow } from '../../ui/useSyncNow';
import { ReconcileSheet } from './ReconcileSheet';
import { LoadMore, TxList } from './TransactionList';
import { useWaitingForAccount } from '../../receipts/useOpenReceipts';
import { type Binding, useNumber, MiniCard, BankSyncCard, ReconcileBar } from './RegisterCards';

type Filter = 'all' | 'uncleared' | 'outflow' | 'inflow';

export const EMPTY: TransactionEntity[] = [];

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
  /** What the Ask button tells the assistant this screen shows. */
  askScreen?: ScreenContext;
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

export function Register(props: RegisterProps) {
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
    askScreen,
  } = props;
  const { t } = useTranslation();
  const syncNow = useSyncNow();
  const waitingReceipts = useWaitingForAccount(account?.id);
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

  // Budgetier's own sheet, which starts empty so the balance comes from the bank.
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const startReconcile = useCallback(() => {
    if (!account) return;
    dispatch(collapseModals({ rootModalName: 'account-menu' }));
    setReconcileOpen(true);
  }, [account, dispatch]);
  const beginReconcile = useCallback(
    (amount: number) => {
      setReconcileOpen(false);
      setSearchParams(
        prev => {
          prev.set('reconcile', String(amount));
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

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
      viewActions.push(
        {
          key: 'sync',
          label: t('Sync with bank'),
          icon: 'sync',
          onSelect: () => syncAndDownload.mutate({ id: account.id }),
        },
        { key: 'bank', label: t('Bank link'), icon: 'bank', onSelect: () => navigate(`/banks?account=${account.id}`) },
      );
    } else if (!account.closed) {
      viewActions.push({ key: 'link', label: t('Link to my bank'), icon: 'link', onSelect: () => navigate(`/banks/link?account=${account.id}`) });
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
      left={askScreen && <AskButton screen={askScreen} />}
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
          {account && (
            <BankSyncCard
              account={account}
              onSync={() => syncAndDownload.mutate({ id: account.id })}
              onLink={() => navigate(`/banks/link?account=${account.id}`)}
              onFix={() => navigate(`/banks?account=${account.id}`)}
            />
          )}
        </div>
      )}

      {waitingReceipts > 0 && (
        <button type="button" className="s-plain-button" onClick={() => navigate('/receipts')} data-testid="receipts-waiting">
          <Banner icon="receipt">
            {waitingReceipts === 1
              ? t('1 receipt is waiting to be linked here')
              : t('{{count}} receipts are waiting to be linked here', { count: waitingReceipts })}
          </Banner>
        </button>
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

      {reconcileOpen && account && (
        <ReconcileSheet account={account} onReconcile={beginReconcile} onClose={() => setReconcileOpen(false)} />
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
