// Add and edit a transaction: expense, income or transfer, with splits,
// rules applied as you type (for new transactions, like desktop), cleared
// state, notes and tags, scheduling a future transaction, and delete.
//
// The data handling mirrors Actual's own mobile editor: transactions are
// kept as a flat list (parent then split children), changed with the shared
// helpers from loot-core, and saved with one transactions-batch-update.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { amountToInteger, currencyToAmount, diffItems, getChangedValues, integerToAmount } from '@actual-app/core/shared/util';
import type { AccountEntity, CategoryEntity, PayeeEntity, TransactionEntity } from '@actual-app/core/types/models';

import {
  propagateRuleChangeToSubtransactions,
  transactionForRulesFromList,
} from '@actual-app/web/src/components/transactions/applyRulesToTransaction';
import {
  getClearedFieldNames,
  shouldApplyRuleChange,
  trackClearedField,
} from '@actual-app/web/src/components/transactions/table/utils';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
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

import { ReceiptCard } from '../../receipts/ReceiptCard';
import { haptic } from '../../ui/haptics';
import { Icon } from '../../ui/icons';
import { Banner, Button, Empty, Field, Header, IconButton, Label, Money, Screen, Segmented, TextArea, cx } from '../../ui/kit';

type Kind = 'expense' | 'income' | 'transfer';

const isTemporary = (t: TransactionEntity) => t.id.indexOf('temp') === 0;

export function TransactionScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { data: accounts = [], isPending: accountsPending } = useAccounts();
  const { data: { list: categories = [] } = { list: [] }, isPending: categoriesPending } = useCategories();
  const { data: payees = [] } = usePayees();

  if (accountsPending || categoriesPending) return null;

  if (accounts.length === 0) {
    return (
      <Screen header={<Header back title={t('New transaction')} />}>
        <Empty icon="accounts" title={t('Add an account first')}>
          {t('Transactions belong to an account.')}
          <Button variant="primary" onClick={() => dispatch(pushModal({ modal: { name: 'add-account', options: {} } }))}>
            {t('Add account')}
          </Button>
        </Empty>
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
  return <Editor accounts={accounts} categories={categories} payees={payees} />;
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
  const { transactionId = 'new' } = useParams();
  const [searchParams] = useSearchParams();
  const { state: locationState } = useLocation() as { state: { accountId?: string; categoryId?: string } | null };
  const lastTransaction = useSelector(state => state.transactions.lastTransaction);
  const [learnCategories = 'true'] = useSyncedPref('learn-categories');
  const [upcomingLength = DEFAULT_UPCOMING_SCHEDULE_DAYS] = useSyncedPref('upcomingScheduledTransactionLength');
  const [showHiddenCategories] = useLocalPref('budget.showHiddenCategories');
  const { data: { grouped: categoryGroups = [] } = { grouped: [] } } = useCategories();
  const { onBatchDuplicate } = useTransactionBatchActions();

  const isAdding = transactionId === 'new';
  const [transactions, setTransactions] = useState<TransactionEntity[]>([]);
  const [fetched, setFetched] = useState<TransactionEntity[]>([]);
  const listRef = useRef(transactions);
  useLayoutEffect(() => {
    listRef.current = transactions;
  }, [transactions]);
  const clearedFields = useRef(new Map<string, Set<string>>());
  const [ruleApplied, setRuleApplied] = useState(false);
  const [saving, setSaving] = useState(false);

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
          date: !isNaN(Date.parse(dateParam)) ? dateParam : (lastTransaction?.date ?? monthUtils.currentDay()),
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

  // Apply a field change, running rules on new transactions like desktop.
  const onUpdate = useCallback(async (changed: TransactionEntity, field: keyof TransactionEntity) => {
    const next = { ...changed };
    const fields = new Set<keyof TransactionEntity>([field]);
    if (isTemporary(next)) {
      trackClearedField(clearedFields.current, next, field);
      const clearedOnRow = getClearedFieldNames(clearedFields.current, next.id);
      const forRules = transactionForRulesFromList(listRef.current, next);
      const afterRules = (await send('rules-run', { transaction: forRules })) as TransactionEntity;
      const diff = getChangedValues(forRules, afterRules) as Partial<TransactionEntity> | null;
      if (diff) {
        let applied = false;
        for (const key of Object.keys(diff) as Array<keyof TransactionEntity>) {
          if (key === 'subtransactions') continue;
          if (
            !clearedOnRow.includes(key) &&
            (field === 'payee' || shouldApplyRuleChange(key, Reflect.get(forRules, key), diff[key]))
          ) {
            (next as Record<string, unknown>)[key] = diff[key];
            fields.add(key);
            applied = true;
          }
        }
        const subs = propagateRuleChangeToSubtransactions(
          { ...forRules, ...next },
          diff.subtransactions,
          field,
          clearedFields.current,
        );
        if (subs) {
          next.subtransactions = subs;
          fields.add('subtransactions');
          applied = true;
        } else if (
          diff.subtransactions &&
          (field === 'payee' || shouldApplyRuleChange('subtransactions', forRules.subtransactions, diff.subtransactions))
        ) {
          next.subtransactions = diff.subtransactions;
          fields.add('subtransactions');
          applied = true;
        }
        if (applied) setRuleApplied(true);
      }
    }
    setTransactions(prev => {
      const latest = prev.find(x => x.id === next.id);
      if (!latest) return prev;
      const merged = { ...latest };
      for (const f of fields) (merged as Record<string, unknown>)[f] = next[f];
      if (!merged.subtransactions && (merged.is_parent || latest.is_parent)) {
        merged.subtransactions = prev.filter(x => x.is_child && x.parent_id === merged.id);
        merged.is_parent = true;
      }
      return updateTransaction(prev, merged).data;
    });
  }, []);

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

  const pickCategory = (tx: TransactionEntity) =>
    dispatch(
      pushModal({
        modal: {
          name: 'category-autocomplete',
          options: {
            categoryGroups,
            showHiddenCategories,
            showNoneOption: true,
            month: monthUtils.monthFromDate(tx.date),
            onSelect: (id: string | null) => update(tx, 'category', id as TransactionEntity['category']),
          },
        },
      }),
    );

  const pickPayee = (tx: TransactionEntity) =>
    dispatch(
      pushModal({
        modal: {
          name: 'payee-autocomplete',
          options: {
            showNoneOption: !!tx.payee,
            onSelect: (id: string | null) => update(tx, 'payee', id as TransactionEntity['payee']),
          },
        },
      }),
    );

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
        haptic('confirm');
        navigate(-1);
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
        dispatch(addNotification({ notification: { type: 'error', message: t('Failed to create schedule') } }));
        return;
      }
      if (!isAdding && !isTemporary(parent)) await send('transaction-delete', { id: parent.id });
      dispatch(addNotification({ notification: { type: 'message', message: t('Schedule created successfully') } }));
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

  const payeeName = transferAccount
    ? transferAccount.name
    : parent.payee
      ? (payeesById.get(parent.payee)?.name ?? '')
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
          left={<IconButton icon="x" label={t('Close')} onClick={() => navigate(-1)} />}
          title={isAdding ? t('New transaction') : t('Transaction')}
          right={
            <Button variant="primary" onClick={() => void save()} busy={saving} disabled={children.length > 0 && remaining !== 0} data-testid="save-transaction">
              {isAdding ? t('Add') : t('Save')}
            </Button>
          }
        />
      }
    >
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

        <AmountField
          value={parent.amount}
          sign={sign}
          disabled={locked}
          tone={currentKind === 'income' ? 'volt' : currentKind === 'transfer' ? 'wire' : 'text'}
          onChange={amount => update(parent, 'amount', amount)}
          testId="amount"
          autoFocus={isAdding}
        />

        <div className="s-grid2">
          <PickButton
            label={currentKind === 'transfer' ? t('From') : t('Account')}
            value={account?.name}
            placeholder={t('Choose account')}
            disabled={locked}
            onClick={() => pickAccount(id => update(parent, 'account', id))}
            testId="account-field"
          />
          {currentKind === 'transfer' ? (
            <PickButton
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
            <PickButton label={t('Payee')} value={payeeName} placeholder={t('Choose payee')} disabled={locked} onClick={() => pickPayee(parent)} testId="payee-field" />
          )}
          <Field label={t('Date')}>
            <input
              className="s-input"
              type="date"
              aria-label={t('Date')}
              value={parent.date}
              disabled={locked}
              onChange={e => e.target.value && update(parent, 'date', e.target.value)}
              data-testid="date-field"
            />
          </Field>
          <PickButton
            label={t('Status')}
            value={parent.reconciled ? t('Reconciled') : parent.cleared ? t('Cleared') : t('Uncleared')}
            icon={parent.reconciled ? 'lock' : parent.cleared ? 'check' : undefined}
            tone={parent.cleared || parent.reconciled ? 'volt' : undefined}
            onClick={toggleCleared}
            testId="cleared-field"
          />
        </div>

        {children.length === 0 && (
          <PickButton
            label={t('Category')}
            value={categoryLabel}
            placeholder={t('Choose category')}
            disabled={isOffBudget || isBudgetTransfer}
            onClick={() => pickCategory(parent)}
            testId="category-field"
          />
        )}

        {ruleApplied && (
          <Banner tone="wire" icon="rules">
            {t('A rule filled in some fields. You can change them.')}
          </Banner>
        )}
        {isFuture && <Banner tone="wire" icon="calendar">{t('This date is in the future. You can save it as a schedule instead.')}</Banner>}

        {(children.length > 0 || (parent.amount !== 0 && !isOffBudget && !isBudgetTransfer)) && (
          <section className="s-split" data-testid="splits">
            <div className="s-split-head">
              <Label>{t('Split')}</Label>
              {children.length > 0 && (
                <Money value={sign * remaining} tone={remaining === 0 ? 'volt' : 'flare'} testId="split-remaining" />
              )}
              {children.length > 0 && <Label>{t('left')}</Label>}
            </div>
            {children.map((child, i) => (
              <div className="s-split-line" key={child.id} data-testid={`split-${i}`}>
                <PickButton
                  label={t('Category')}
                  value={child.category ? (categories.find(c => c.id === child.category)?.name ?? '') : ''}
                  placeholder={t('Choose category')}
                  onClick={() => pickCategory(child)}
                />
                <AmountField compact value={child.amount} sign={sign} onChange={amount => update(child, 'amount', amount)} testId={`split-amount-${i}`} />
                {child.amount === 0 && remaining !== 0 ? (
                  <IconButton icon="arrowDown" label={t('Fill remaining amount')} onClick={() => update(child, 'amount', remaining)} data-testid={`split-fill-${i}`} />
                ) : (
                  <IconButton icon="trash" label={t('Remove split line')} onClick={() => removeSplitLine(child.id)} />
                )}
              </div>
            ))}
            <Button
              variant="ghost"
              icon="plus"
              onClick={() =>
                setTransactions(prev => {
                  if (children.length === 0) return splitTransaction(prev, parent.id, makeEmptySplitSubtransactions).data;
                  // A new line starts with whatever is left to assign.
                  const next = addSplitTransaction(prev, parent.id).data;
                  const added = next.find(x => x.is_child && x.parent_id === parent.id && !prev.some(p => p.id === x.id));
                  return added && remaining !== 0 ? updateTransaction(next, { ...added, amount: remaining }).data : next;
                })
              }
              data-testid="add-split"
            >
              {children.length === 0 ? t('Split this transaction') : t('Add split line')}
            </Button>
          </section>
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

        {!isAdding && <ReceiptCard transactionId={parent.id} />}

        <div className="s-stack" style={{ gap: 8, marginTop: 8 }}>
          {isFuture && !parent.schedule && (
            <Button block icon="repeat" onClick={() => void schedule()}>
              {t('Save as a schedule')}
            </Button>
          )}
          {!isAdding && (
            <Button block icon="copy" onClick={duplicate}>
              {t('Duplicate')}
            </Button>
          )}
          {!isAdding && (
            <Button block variant="danger" icon="trash" onClick={() => void remove(parent.id)} data-testid="delete-transaction">
              {t('Delete transaction')}
            </Button>
          )}
        </div>
      </div>
    </Screen>
  );
}

function PickButton({
  label,
  value,
  placeholder,
  onClick,
  disabled,
  icon,
  tone,
  testId,
}: {
  label: string;
  value?: string | null;
  placeholder?: string;
  onClick: () => void;
  disabled?: boolean;
  icon?: 'lock' | 'check';
  tone?: 'volt';
  testId?: string;
}) {
  return (
    <button type="button" className={cx('s-pickbtn', !value && 's-pickbtn-empty')} onClick={onClick} disabled={disabled} data-testid={testId} aria-label={`${label}: ${value || placeholder || ''}`}>
      <Label>{label}</Label>
      <span className={cx('s-pickbtn-value', tone && `t-${tone}`)}>
        {icon && <Icon name={icon} size={13} />}
        {value || placeholder}
      </span>
    </button>
  );
}

// Amounts are typed as positive numbers; the sign comes from the type.
function AmountField({
  value,
  sign,
  onChange,
  disabled,
  tone = 'text',
  compact,
  testId,
  autoFocus,
}: {
  value: number;
  sign: number;
  onChange: (amount: number) => void;
  disabled?: boolean;
  tone?: 'text' | 'volt' | 'wire';
  compact?: boolean;
  testId?: string;
  autoFocus?: boolean;
}) {
  const shown = value === 0 ? '' : String(integerToAmount(Math.abs(value)));
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);
  const commit = () => {
    setFocused(false);
    const parsed = text.trim() === '' ? 0 : currencyToAmount(text);
    if (parsed == null || Number.isNaN(parsed)) {
      setText(shown);
      return;
    }
    const next = sign * Math.abs(amountToInteger(parsed));
    if (next !== value) onChange(next);
  };
  return (
    <input
      className={cx(compact ? 's-input' : 's-amount-input', `t-${tone}`)}
      inputMode="decimal"
      placeholder="0.00"
      aria-label="Amount"
      value={text}
      disabled={disabled}
      autoFocus={autoFocus}
      data-testid={testId}
      onFocus={() => setFocused(true)}
      onChange={e => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}
