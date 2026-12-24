// Add and edit a transaction: expense, income or transfer, with splits,
// rules applied as you type (for new transactions, like desktop), cleared
// state, notes and tags, scheduling a future transaction, and delete.
//
// The data handling mirrors Actual's own mobile editor: transactions are
// kept as a flat list (parent then split children), changed with the shared
// helpers from loot-core, and saved with one transactions-batch-update.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import { DEFAULT_UPCOMING_SCHEDULE_DAYS } from '@actual-app/core/shared/schedules';
import {
  addSplitTransaction,
  deleteTransaction,
  makeEmptySplitSubtransactions,
  realizeTempTransactions,
  splitTransaction,
  ungroupTransactions,
  updateTransaction,
} from '@actual-app/core/shared/transactions';
import { amountToInteger, diffItems } from '@actual-app/core/shared/util';
import type { AccountEntity, CategoryEntity, PayeeEntity, TransactionEntity } from '@actual-app/core/types/models';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { useTransactionBatchActions } from '@actual-app/web/src/hooks/useTransactionBatchActions';
import { pushModal } from '@actual-app/web/src/modals/modalsSlice';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { useDispatch, useSelector } from '@actual-app/web/src/redux';
import { setLastTransaction } from '@actual-app/web/src/transactions/transactionsSlice';
import {
  calculateFutureTransactionInfo,
  createSingleTimeScheduleFromTransaction,
  isFutureTransaction,
} from '@actual-app/web/src/util/schedule-actions';
import { ReceiptCard, SourceCard } from '../../receipts/ReceiptCard';
import { BillLinkCard } from '../bills/BillLinkCard';
import { AskButton } from '../../assistant/AskSheet';
import { useShowError } from '../../ui/errors';
import { haptic } from '../../ui/haptics';
import { Icon } from '../../ui/icons';
import { Banner, Button, Empty, Field, Header, IconButton, Label, Screen, Segmented, TextArea, cx } from '../../ui/kit';
import { ActionSheet } from '../../ui/Sheet';
import { CategoryPicker } from './CategoryPicker';
import { PayeePicker } from './PayeePicker';
import { usualCategory } from '../budget/sortCharges';
import { addCategoryRule, justCategorized, payeeHasCategoryRule, payeeSpentBefore, type Learned } from './offerRule';
import { RepeatSheet } from './RepeatSheet';
import { QueueStrip, QuietActions, SplitLines } from './EditorSections';
import { AmountField, FieldRow } from './Fields';
import { useAddAccountSheet } from '../accounts/AddAccountSheet';
import { isTemporary, useTransactionEdits } from './useTransactionEdits';

type Kind = 'expense' | 'income' | 'transfer';


export function TransactionScreen() {
  const { t } = useTranslation();
  const { transactionId = 'new' } = useParams();
  const navigate = useNavigate();
  const { data: accounts = [], isPending: accountsPending } = useAccounts();
  const { data: { list: categories = [] } = { list: [] }, isPending: categoriesPending } = useCategories();
  const { data: payees = [] } = usePayees();

  // A new account added here goes straight back to this transaction.
  const addAccount = useAddAccountSheet(() => undefined);

  if (accountsPending || categoriesPending) return null;

  if (accounts.length === 0) {
    return (
      <Screen header={<Header back title={t('New transaction')} />}>
        <Empty icon="accounts" title={t('Add an account first')}>
          {t('Transactions belong to an account.')}
          <Button variant="primary" onClick={addAccount.open}>
            {t('Add account')}
          </Button>
        </Empty>
        {addAccount.sheet}
      </Screen>
    );
  }
  if (categories.length === 0) {
    return (
      <Screen header={<Header back title={t('New transaction')} />}>
        <Empty icon="budget" title={t('Add a category first')}>
          <Button variant="primary" onClick={() => navigate('/budget')}>
            {t('Go to budget')}
          </Button>
        </Empty>
      </Screen>
    );
  }
  return <Editor key={transactionId} accounts={accounts} categories={categories} payees={payees} />;
}

function Editor({
  accounts,
  categories,
  payees,
}: {
  accounts: AccountEntity[];
  categories: CategoryEntity[];
  payees: PayeeEntity[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const showError = useShowError();
  const { transactionId = 'new' } = useParams();
  const [searchParams] = useSearchParams();
  const { state: locationState } = useLocation() as {
    state: { accountId?: string; categoryId?: string; queue?: { ids: string[] } } | null;
  };
  const queue = locationState?.queue?.ids?.length ? locationState.queue.ids : null;
  const queueIndex = queue ? queue.indexOf(transactionId) : -1;
  const nextInQueue = queue && queueIndex >= 0 ? queue[queueIndex + 1] : undefined;
  const [picking, setPicking] = useState<TransactionEntity | null>(null);
  const [pickingPayee, setPickingPayee] = useState<TransactionEntity | null>(null);
  // The payee whose usual category was just filled in, for the line under it.
  const [usualFor, setUsualFor] = useState<{ payee: string; category: string } | null>(null);
  const format = useFormat();
  const lastTransaction = useSelector(state => state.transactions.lastTransaction);
  const [learnCategories = 'true'] = useSyncedPref('learn-categories');
  const [upcomingLength = DEFAULT_UPCOMING_SCHEDULE_DAYS] = useSyncedPref('upcomingScheduledTransactionLength');
  const [showHiddenCategories] = useLocalPref('budget.showHiddenCategories');
  const { data: { grouped: categoryGroups = [] } = { grouped: [] } } = useCategories();
  const { onBatchDuplicate } = useTransactionBatchActions();

  const isAdding = transactionId === 'new';
  const { transactions, setTransactions, fetched, setFetched, ruleApplied, onUpdate } = useTransactionEdits();
  const [saving, setSaving] = useState(false);
  const [repeating, setRepeating] = useState(false);
  // Closing with unsaved changes asks first, so edits aren't lost by a stray tap.
  const start = useRef<string | null>(null);
  useEffect(() => {
    if (start.current === null && transactions.length) start.current = JSON.stringify(transactions);
  }, [transactions]);
  const [confirmClose, setConfirmClose] = useState(false);
  const close = () => {
    if (start.current !== null && JSON.stringify(transactions) !== start.current) setConfirmClose(true);
    else navigate(-1);
  };

  const byIdOrName = <T extends { id: string; name: string }>(items: T[], value: string | null) =>
    value ? (items.find(i => i.id === value) ?? items.find(i => i.name === value))?.id : undefined;

  // Load or create.
  useEffect(() => {
    let cancelled = false;
    if (!isAdding) {
      void aqlQuery(q('transactions').filter({ id: transactionId }).select('*').options({ splits: 'grouped' })).then(
        ({ data }) => {
          if (cancelled) return;
          const flat = ungroupTransactions(data as TransactionEntity[]);
          setTransactions(flat);
          setFetched(flat);
        },
      );
    } else {
      const dateParam = searchParams.get('date') || '';
      const amountParam = parseFloat(searchParams.get('amount') || '') || 0;
      setTransactions([
        {
          id: 'temp',
          // A new charge is dated today unless the link says otherwise.
          date: !isNaN(Date.parse(dateParam)) ? dateParam : monthUtils.currentDay(),
          payee: byIdOrName(payees, searchParams.get('payee')),
          account:
            byIdOrName(accounts.filter(a => !a.closed), searchParams.get('account')) ??
            locationState?.accountId ??
            (lastTransaction?.account && accounts.some(a => a.id === lastTransaction.account && !a.closed)
              ? lastTransaction.account
              : accounts.find(a => !a.closed)?.id) ??
            null,
          category: byIdOrName(categories, searchParams.get('category')) ?? locationState?.categoryId ?? null,
          amount: -amountToInteger(amountParam),
          cleared: searchParams.get('cleared') === 'true',
          notes: searchParams.get('notes') || '',
        } as TransactionEntity,
      ]);
    }
    return () => {
      cancelled = true;
    };
    // Only on first mount for this id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactionId]);


  const [parent, ...children] = transactions;
  const payeesById = useMemo(() => new Map(payees.map(p => [p.id, p])), [payees]);
  const accountsById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts]);
  const transferAccountOf = (tx?: TransactionEntity) => {
    const payee = tx?.payee ? payeesById.get(tx.payee) : undefined;
    return payee?.transfer_acct ? accountsById.get(payee.transfer_acct) : undefined;
  };

  const initialKind: Kind | null = parent ? (transferAccountOf(parent) ? 'transfer' : parent.amount > 0 ? 'income' : 'expense') : null;
  const [kind, setKindState] = useState<Kind | null>(null);
  const currentKind: Kind = kind ?? initialKind ?? 'expense';

  if (!parent) return null;

  const account = parent.account ? accountsById.get(parent.account) : undefined;
  const transferAccount = transferAccountOf(parent);
  const isOffBudget = !!account?.offbudget;
  const isBudgetTransfer = !!transferAccount && !transferAccount.offbudget && !isOffBudget;
  const isFuture = isFutureTransaction(parent);
  const canRepeat = !isAdding && !isFuture && !parent.schedule && !parent.is_parent && !!parent.payee && !transferAccount && !!parent.account && parent.amount !== 0;
  const sign = currentKind === 'income' ? 1 : currentKind === 'transfer' ? (parent.amount > 0 ? 1 : -1) : -1;
  const childTotal = children.reduce((sum, c) => sum + (c.amount || 0), 0);
  const remaining = children.length ? parent.amount - childTotal : 0;
  const locked = !!parent.reconciled;

  const update = <K extends keyof TransactionEntity>(tx: TransactionEntity, field: K, value: TransactionEntity[K]) =>
    void onUpdate({ ...tx, [field]: value }, field);

  const setKind = (next: Kind) => {
    if (next === currentKind) return;
    setKindState(next);
    const magnitude = Math.abs(parent.amount);
    if (next === 'transfer') {
      pickAccount(id => {
        const target = payees.find(p => p.transfer_acct === id);
        if (target) void onUpdate({ ...parent, payee: target.id, amount: -magnitude }, 'payee');
      });
      return;
    }
    const nextAmount = next === 'income' ? magnitude : -magnitude;
    let tx = { ...parent, amount: nextAmount };
    if (currentKind === 'transfer') tx = { ...tx, payee: null };
    setTransactions(prev => {
      let list = updateTransaction(prev, tx).data;
      // Flip split lines with the parent.
      for (const child of list.filter(c => c.is_child && c.parent_id === tx.id)) {
        list = updateTransaction(list, { ...child, amount: Math.sign(nextAmount || -1) * Math.abs(child.amount) }).data;
      }
      return list;
    });
  };

  const pickAccount = (onSelect: (id: string) => void) =>
    dispatch(pushModal({ modal: { name: 'account-autocomplete', options: { onSelect } } }));

  const pickCategory = (tx: TransactionEntity) => setPicking(tx);

  // In the categorize queue, move on to the next one that needs a category.
  const goNext = () => {
    if (nextInQueue) navigate(`/transactions/${nextInQueue}`, { replace: true, state: { queue: { ids: queue } } });
    else navigate(-1);
  };

  const pickPayee = (tx: TransactionEntity) => setPickingPayee(tx);
  const choosePayee = (tx: TransactionEntity, id: string | null) => {
    // A split keeps its payee on the lines (as Actual does), so the Payee
    // row changes every line at once.
    if (tx.id === parent?.id && children.length) {
      setTransactions(prev => prev.map(c => (c.is_child && c.parent_id === tx.id ? { ...c, payee: id as TransactionEntity['payee'] } : c)));
      return;
    }
    update(tx, 'payee', id as TransactionEntity['payee']);
    setUsualFor(null);
    // A new charge at a payee you know takes the category it usually goes
    // to, unless a rule or you already chose one.
    if (!id || !isTemporary(tx) || tx.amount > 0 || payeesById.get(id)?.transfer_acct) return;
    void aqlQuery(
      q('transactions')
        .filter({ payee: id, category: { $ne: null } })
        .options({ splits: 'inline' })
        .orderBy({ date: 'desc' })
        .limit(12)
        .select(['category']),
    ).then(({ data }) => {
      const usual = usualCategory((data as Array<{ category: string }>).map(r => r.category));
      const cat = usual ? categories.find(c => c.id === usual) : undefined;
      if (!cat || cat.hidden) return;
      setTransactions(prev => prev.map(x => (x.id === tx.id && !x.category ? { ...x, category: cat.id } : x)));
      setUsualFor({ payee: payeesById.get(id)?.name ?? '', category: cat.id });
    });
  };

  const save = async () => {
    if (!parent.account) {
      pickAccount(id => update(parent, 'account', id));
      return;
    }
    if (children.length && remaining !== 0) return;
    const doSave = async () => {
      setSaving(true);
      try {
        const toSave = isAdding ? realizeTempTransactions(transactions) : transactions;
        const changes = diffItems(fetched, toSave);
        if (changes.added.length || changes.updated.length || changes.deleted.length) {
          await send('transactions-batch-update', {
            added: changes.added,
            deleted: changes.deleted,
            updated: changes.updated,
            learnCategories: String(learnCategories) === 'true',
          });
        }
        if (isAdding) dispatch(setLastTransaction({ transaction: toSave[0] }));
        const learned = justCategorized(fetched, toSave, payees);
        // Adding goes back where you came from, and says what was added.
        const said = isAdding ? addedMessage(toSave[0]) : null;
        void offerRule(learned, said);
        haptic('confirm');
        goNext();
      } catch (e) {
        showError(t('Couldn’t save this transaction. It’s still here, so you can try again.'), e);
      } finally {
        setSaving(false);
      }
    };
    if (transactions.some(x => x.reconciled)) {
      dispatch(pushModal({ modal: { name: 'confirm-transaction-edit', options: { onConfirm: doSave, confirmReason: 'editReconciled' } } }));
      return;
    }
    const transferIds = transactions.map(x => x.transfer_id).filter((id): id is string => id != null);
    if (transferIds.length) {
      const { data } = await aqlQuery(q('transactions').filter({ id: { $oneof: transferIds }, reconciled: true }).select('id'));
      if ((data as unknown[]).length) {
        dispatch(
          pushModal({
            modal: { name: 'confirm-transaction-edit', options: { onConfirm: doSave, confirmReason: 'batchEditWithReconciledTransfer' } },
          }),
        );
        return;
      }
    }
    await doSave();
  };

  // What a new transaction was and where it went, for the message after Add.
  const addedMessage = (tx: TransactionEntity) => {
    const amount = format(Math.abs(tx.amount), 'financial');
    const to = transferAccountOf(tx);
    const from = tx.account ? accountsById.get(tx.account)?.name : undefined;
    if (to) return t('Moved {{amount}} from {{from}} to {{to}}.', { amount, from, to: to.name });
    const payee = tx.payee ? payeesById.get(tx.payee)?.name : undefined;
    const category = tx.category ? categories.find(c => c.id === tx.category)?.name : undefined;
    if (tx.amount > 0) return payee ? t('Added {{amount}} from {{payee}}.', { amount, payee }) : t('Added {{amount}}.', { amount });
    if (payee && category) return t('Added {{amount}} at {{payee}} to {{category}}.', { amount, payee, category });
    if (category) return t('Added {{amount}} to {{category}}.', { amount, category });
    if (payee) return t('Added {{amount}} at {{payee}}.', { amount, payee });
    return t('Added {{amount}} to {{account}}.', { amount, account: from });
  };

  // Asks once, after saving, whether this payee's charges should always go to
  // the category just picked, from the payee's second charge on. Closing the
  // message means just this once. After Add the question rides on the
  // message saying what was added, so there's one message, not two.
  const offerRule = async (learned: Learned | null, said: string | null) => {
    const say = () => said && dispatch(addNotification({ notification: { type: 'message', message: said } }));
    let offer = false;
    try {
      offer = !!learned && !(await payeeHasCategoryRule(learned.payee)) && (await payeeSpentBefore(learned.payee, learned.id));
    } catch {
      // The question is a nicety; what was saved is still said.
    }
    const payee = learned && payees.find(p => p.id === learned.payee)?.name;
    const category = learned && categories.find(c => c.id === learned.category)?.name;
    if (!learned || !offer || !payee || !category) {
      say();
      return;
    }
    const question = t('Always put {{payee}} in {{category}}?', { payee, category });
    dispatch(
      addNotification({
        notification: {
          type: 'message',
          message: said ? `${said} ${question}` : question,
          timeout: 12000,
          button: {
            title: t('Always'),
            action: async () => {
              await addCategoryRule(learned);
              dispatch(addNotification({ notification: { type: 'message', message: t('New charges from {{payee}} will go to {{category}}.', { payee, category }) } }));
            },
          },
        },
      }),
    );
  };

  const remove = async (id: string) => {
    const target = transactions.find(x => x.id === id) ?? parent;
    const confirmDelete = () =>
      dispatch(
        pushModal({
          modal: {
            name: 'confirm-delete',
            options: {
              message: t('Are you sure you want to delete the transaction?'),
              onConfirm: async () => {
                const changes = deleteTransaction(transactions, id);
                if (!isAdding) await send('transactions-batch-update', { deleted: changes.diff.deleted });
                setTransactions(changes.data);
                if (id === parent.id) navigate(-1);
              },
            },
          },
        }),
      );
    if (target.reconciled) {
      dispatch(pushModal({ modal: { name: 'confirm-transaction-edit', options: { onConfirm: confirmDelete, confirmReason: 'deleteReconciled' } } }));
    } else if (target.transfer_id) {
      const { data } = await aqlQuery(q('transactions').filter({ id: target.transfer_id, reconciled: true }).select('id'));
      if ((data as unknown[]).length) {
        dispatch(
          pushModal({
            modal: { name: 'confirm-transaction-edit', options: { onConfirm: confirmDelete, confirmReason: 'batchDeleteWithReconciledTransfer' } },
          }),
        );
      } else confirmDelete();
    } else confirmDelete();
  };

  const addSplit = () =>
    setTransactions(prev => {
      if (children.length === 0) return splitTransaction(prev, parent.id, makeEmptySplitSubtransactions).data;
      // A new line starts with whatever is left to assign.
      const next = addSplitTransaction(prev, parent.id).data;
      const added = next.find(x => x.is_child && x.parent_id === parent.id && !prev.some(p => p.id === x.id));
      return added && remaining !== 0 ? updateTransaction(next, { ...added, amount: remaining }).data : next;
    });

  const removeSplitLine = (id: string) => setTransactions(prev => deleteTransaction(prev, id).data);

  const duplicate = () =>
    void onBatchDuplicate({
      ids: [parent.id],
      onSuccess: () => {
        dispatch(addNotification({ notification: { type: 'message', message: t('Transaction duplicated') } }));
        navigate(-1);
      },
    });

  const schedule = async () => {
    if (!parent.account) {
      dispatch(addNotification({ notification: { type: 'error', message: t('Account is a required field') } }));
      return;
    }
    if (parent.schedule) return;
    const forSchedule = parent.is_parent ? { ...parent, subtransactions: children } : parent;
    const create = async () => {
      try {
        await createSingleTimeScheduleFromTransaction(forSchedule);
      } catch {
        dispatch(addNotification({ notification: { type: 'error', message: t('Couldn’t add the bill.') } }));
        return;
      }
      if (!isAdding && !isTemporary(parent)) await send('transaction-delete', { id: parent.id });
      dispatch(addNotification({ notification: { type: 'message', message: payeeName ? t('Added a bill for {{payee}}.', { payee: payeeName }) : t('Added a bill.'), button: { title: t('See bills'), action: () => navigate('/bills') } } }));
      navigate(-1);
    };
    const { isBeyondWindow, daysUntilTransaction, upcomingDays } = calculateFutureTransactionInfo(forSchedule, upcomingLength);
    if (isBeyondWindow) {
      dispatch(pushModal({ modal: { name: 'convert-to-schedule', options: { daysUntilTransaction, upcomingDays, onConfirm: create } } }));
    } else await create();
  };

  const toggleCleared = () => {
    if (parent.reconciled) {
      dispatch(
        pushModal({
          modal: {
            name: 'confirm-transaction-edit',
            options: { confirmReason: 'unlockReconciled', onConfirm: () => update(parent, 'reconciled', false) },
          },
        }),
      );
    } else update(parent, 'cleared', !parent.cleared);
  };

  // After Split, Actual keeps the payee on the lines; when they all share
  // one, show it here so it doesn't look lost.
  const linesPayee =
    !parent.payee && children.length && children.every(c => c.payee && c.payee === children[0].payee) ? children[0].payee : null;
  const shownPayee = parent.payee ?? linesPayee;
  const payeeName = transferAccount
    ? transferAccount.name
    : shownPayee
      ? (payeesById.get(shownPayee)?.name ?? '')
      : '';
  const categoryLabel = isOffBudget
    ? t('Off budget')
    : isBudgetTransfer
      ? t('Transfer')
      : parent.category
        ? (categories.find(c => c.id === parent.category)?.name ?? '')
        : '';
  const tags = Array.from(new Set((parent.notes ?? '').match(/#[\w-]+/g) ?? []));

  return (
    <Screen
      testId="transaction-editor"
      header={
        <Header
          left={
            <>
              <IconButton icon="x" label={t('Close')} onClick={close} />
              {!isAdding && <AskButton screen={{ kind: 'transaction', transactionId: parent.id, label: payeeName || t('This transaction') }} />}
            </>
          }
          title={isAdding ? t('New transaction') : t('Transaction')}
          right={
            <Button variant="primary" onClick={() => void save()} busy={saving} disabled={children.length > 0 && remaining !== 0} data-testid="save-transaction">
              {isAdding ? t('Add') : t('Save')}
            </Button>
          }
        />
      }
    >
      {queue && queueIndex >= 0 && (
        <QueueStrip index={queueIndex} count={queue.length} onSkip={nextInQueue ? goNext : undefined} />
      )}
      <div className="s-form">
        <Segmented<Kind>
          label={t('Transaction type')}
          value={currentKind}
          onChange={setKind}
          options={[
            { value: 'expense', label: t('Expense') },
            { value: 'income', label: t('Income') },
            { value: 'transfer', label: t('Transfer') },
          ]}
        />

        <div className="s-amount-row">
          <Label>{t('Amount')}</Label>
          <div className={cx('s-amount-line', `t-${currentKind === 'income' ? 'volt' : currentKind === 'transfer' ? 'wire' : 'text'}`)}>
            <span className="s-amount-sign" aria-hidden>
              {sign < 0 ? '\u2212' : '+'}
              {format.currency?.symbol ?? ''}
            </span>
            <AmountField
              value={parent.amount}
              sign={sign}
              disabled={locked}
              tone={currentKind === 'income' ? 'volt' : currentKind === 'transfer' ? 'wire' : 'text'}
              onChange={amount => update(parent, 'amount', amount)}
              testId="amount"
              autoFocus={isAdding}
            />
          </div>
        </div>

        <div className="s-fields">
          {currentKind === 'transfer' ? (
            <FieldRow
              icon="transfer"
              label={t('To')}
              value={transferAccount?.name}
              placeholder={t('Choose account')}
              disabled={locked}
              onClick={() =>
                pickAccount(id => {
                  const target = payees.find(p => p.transfer_acct === id);
                  if (target) update(parent, 'payee', target.id);
                })
              }
              testId="transfer-field"
            />
          ) : (
            <FieldRow icon="payee" label={t('Payee')} value={payeeName} placeholder={t('Choose payee')} disabled={locked} onClick={() => pickPayee(parent)} testId="payee-field" />
          )}
          {children.length === 0 && (
            <FieldRow
              icon="tag"
              label={t('Category')}
              value={categoryLabel}
              placeholder={isOffBudget || isBudgetTransfer ? t('None') : t('Needs a category')}
              warn={!categoryLabel && !isOffBudget && !isBudgetTransfer}
              disabled={isOffBudget || isBudgetTransfer}
              onClick={() => pickCategory(parent)}
              testId="category-field"
            />
          )}
          {usualFor && parent.category === usualFor.category && !children.length && (
            <p className="s-hint s-usual-hint" data-testid="usual-category">
              {t('Where {{payee}} usually goes. Tap Category to change it.', { payee: usualFor.payee || t('this payee') })}
            </p>
          )}
          <FieldRow
            icon="bank"
            label={currentKind === 'transfer' ? t('From') : t('Account')}
            value={account?.name}
            placeholder={t('Choose account')}
            disabled={locked}
            onClick={() => pickAccount(id => update(parent, 'account', id))}
            testId="account-field"
          />
          <label className="s-fieldrow">
            <span className="s-fieldrow-icon"><Icon name="calendar" size={17} /></span>
            <span className="s-fieldrow-label">{t('Date')}</span>
            <input
              className="s-fieldrow-date"
              type="date"
              aria-label={t('Date')}
              value={parent.date}
              disabled={locked}
              onChange={e => e.target.value && update(parent, 'date', e.target.value)}
              data-testid="date-field"
            />
          </label>
          <button
            type="button"
            role="switch"
            aria-checked={!!(parent.cleared || parent.reconciled)}
            className="s-fieldrow"
            onClick={toggleCleared}
            data-testid="cleared-field"
            aria-label={`${t('Status')}: ${parent.reconciled ? t('Reconciled') : parent.cleared ? t('Cleared') : t('Uncleared')}`}
          >
            <span className="s-fieldrow-icon"><Icon name={parent.reconciled ? 'lock' : 'check'} size={17} /></span>
            <span className="s-fieldrow-label">{parent.reconciled ? t('Reconciled') : t('Cleared')}</span>
            <span className={cx('s-switch', (parent.cleared || parent.reconciled) && 's-switch-on')} aria-hidden>
              <span />
            </span>
          </button>
        </div>

        {ruleApplied && (
          <Banner tone="wire" icon="rules">
            {t('A rule filled in some fields. You can change them.')}
          </Banner>
        )}
        {isFuture && <Banner tone="wire" icon="calendar">{t('This date is in the future. You can save it as a bill instead, so it shows under Bills until it comes.')}</Banner>}

        {children.length > 0 && (
          <SplitLines
            lines={children}
            sign={sign}
            remaining={remaining}
            categoryName={id => (id ? (categories.find(c => c.id === id)?.name ?? '') : '')}
            onPickCategory={pickCategory}
            onAmount={(line, amount) => update(line, 'amount', amount)}
            onRemove={removeSplitLine}
            onAdd={addSplit}
          />
        )}

        <Field label={t('Notes')} hint={t('Add #tags in your notes to tag a transaction.')}>
          <TextArea
            aria-label={t('Notes')}
            rows={3}
            defaultValue={parent.notes ?? ''}
            key={`notes-${parent.id}-${ruleApplied}`}
            onBlur={e => e.target.value !== (parent.notes ?? '') && update(parent, 'notes', e.target.value)}
          />
        </Field>
        {tags.length > 0 && (
          <div className="s-chips">
            {tags.map(tag => (
              <span key={tag} className="s-tag">{tag}</span>
            ))}
          </div>
        )}

        {!isAdding && <SourceCard transaction={parent} />}
        {!isAdding && <ReceiptCard transactionId={parent.id} amount={parent.amount} />}

        {!isAdding && !isFuture && parent.schedule && (
          <BillLinkCard scheduleId={parent.schedule} onUnlink={locked ? undefined : () => update(parent, 'schedule', null)} />
        )}

        {isFuture && !parent.schedule && (
          <Button block icon="repeat" onClick={() => void schedule()}>
            {t('Save as a bill')}
          </Button>
        )}

        <QuietActions
          onRepeat={canRepeat ? () => setRepeating(true) : undefined}
          onSplit={children.length === 0 && parent.amount !== 0 && !isOffBudget && !isBudgetTransfer ? addSplit : undefined}
          onDuplicate={isAdding ? undefined : duplicate}
          onDelete={isAdding ? undefined : () => void remove(parent.id)}
        />
      </div>
      {confirmClose && (
        <ActionSheet
          title={isAdding ? t('Discard this transaction?') : t('Discard your changes?')}
          testId="discard-changes"
          onClose={() => setConfirmClose(false)}
          actions={[
            { key: 'keep', label: t('Keep editing'), icon: 'edit', onSelect: () => setConfirmClose(false) },
            {
              key: 'discard',
              label: isAdding ? t('Discard it') : t('Discard changes'),
              icon: 'trash',
              danger: true,
              onSelect: () => {
                setConfirmClose(false);
                navigate(-1);
              },
            },
          ]}
        />
      )}
      {repeating && <RepeatSheet transaction={parent} payeeName={payeeName} onClose={() => setRepeating(false)} />}
      {pickingPayee && (
        <PayeePicker
          payees={payees}
          amount={pickingPayee.amount}
          selected={transactions.find(x => x.id === pickingPayee.id)?.payee ?? shownPayee}
          canClear={!!parent.payee || !isAdding}
          onSelect={id => choosePayee(transactions.find(x => x.id === pickingPayee.id) ?? pickingPayee, id)}
          onTransfer={pickingPayee.id === parent.id && !children.length && currentKind !== 'transfer' && !locked ? () => setKind('transfer') : undefined}
          onClose={() => setPickingPayee(null)}
        />
      )}
      {picking && (
        <CategoryPicker
          groups={categoryGroups}
          showHidden={String(showHiddenCategories) === 'true'}
          month={monthUtils.monthFromDate(picking.date)}
          payeeId={shownPayee}
          payeeName={payeeName}
          amount={picking.amount}
          selected={transactions.find(x => x.id === picking.id)?.category ?? null}
          onSelect={id => {
            setUsualFor(null);
            update(transactions.find(x => x.id === picking.id) ?? picking, 'category', id as TransactionEntity['category']);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </Screen>
  );
}
