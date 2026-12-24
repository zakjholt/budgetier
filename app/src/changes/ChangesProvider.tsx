// Runs bulk changes through a preview first, records them in Recent
// changes, and undoes them later through the same preview.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { TransactionEntity } from '@actual-app/core/types/models';
import { useQueryClient } from '@tanstack/react-query';

import { setTransactionBatchConfirm, type TransactionBatchConfirm } from '@actual-app/web/src/hooks/useTransactionBatchActions';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { useDispatch } from '@actual-app/web/src/redux';

import { moveReceiptLink } from '../receipts/store';
import { useShowError } from '../ui/errors';
import { Money } from '../ui/kit';

import { engineCall, RECORDED, type AppBudgetAction } from './actions';
import { addEntry, findEntry, markUndone, type BillLine, type ChangeSource, type JournalEntry, type TxRow } from './journal';
import { buildPreview, cellsFor, mergeCells, reverse, type CategoryInfo, type Cell, type Preview, type PreviewRow } from './model';
import { PreviewSheet, type PreviewSheetProps, type SheetRow } from './PreviewSheet';
import { serial } from './serial';

export type BudgetActionOptions = {
  /** The sheet's question, like "Refill December from your goals?" */
  title: string;
  /** Recent changes' name for it, like "Refill everything from goals". */
  label: string;
  /** The toast once it's done, like "Refilled December from your goals." */
  done: string;
  source: ChangeSource;
  budgetType: 'envelope' | 'tracking';
  danger?: boolean;
};

export type Outcome = 'applied' | 'cancelled' | 'nothing' | 'unsupported';

export type ExtraOptions = {
  /** Replaces the sheet's line under the title. */
  subtitle?: ReactNode;
  /** A note under a category's row, by category id. */
  notes?: Map<string, ReactNode>;
  /** Replaces the sheet's closing hint. */
  hint?: ReactNode;
  /** The toast when nothing would change. */
  nothing?: string;
  /** Goals that couldn't be read, from the engine. */
  problems?: string;
};

export type RecordOptions = {
  label: string;
  done: string;
  source: ChangeSource;
  month?: string;
};

type ChangesApi = {
  runBudgetAction: (action: AppBudgetAction, options: BudgetActionOptions) => Promise<Outcome>;
  /** Shows budget changes worked out already (preview cells, joined) and applies the ticked ones. */
  runChanges: (changes: Cell[], month: string, options: BudgetActionOptions & ExtraOptions) => Promise<Outcome>;
  /** Records budget changes already made (one step or several, joined with
   *  mergeCells) as one entry in Recent changes, with a toast that undoes
   *  all of them at once. */
  recordBudget: (cells: Cell[], options: RecordOptions) => JournalEntry | null;
  /** Records a bill step (skip, link, post) already made, from the cells
   *  budgetier/run returned, with a toast that undoes it. */
  recordBill: (cells: Cell[], options: { label: string; done: string; lines: BillLine[] }) => JournalEntry | null;
  /** Makes one or more budget changes that the person already saw where
   *  they made them (the category sheet shows what each side ends at), with
   *  no preview sheet: each is worked out, then all are written together
   *  and kept in Recent changes as one entry, with Undo. */
  applyNow: (actions: AppBudgetAction[], options: RecordOptions) => Promise<'applied' | 'nothing' | 'unsupported'>;
  /** Adds an entry to Recent changes, with no toast. */
  recordChange: (entry: Omit<JournalEntry, 'id' | 'at'>) => JournalEntry | null;
  /** Adds a transactions entry already made to Recent changes, with a toast that undoes it. */
  recordTransactions: (entry: Omit<JournalEntry, 'id' | 'at'>, done: string) => JournalEntry | null;
  /** Undoes an entry straight away when nothing in it changed since and it
   *  isn't undone yet; otherwise shows the Undo sheet, or nothing. */
  undoEntry: (entry: JournalEntry) => Promise<'undone' | 'sheet' | 'already'>;
  /** The date, payee, account and amount of a transaction, for a TxRow. */
  txInfo: (tr: Partial<TransactionEntity>) => Pick<TxRow, 'date' | 'payee' | 'account' | 'amount'>;
  openUndo: (entry: JournalEntry) => Promise<void>;
  budgetId: string | undefined;
  describeEntry: (entry: JournalEntry) => { rows: SheetRow[]; order?: Preview['order'] };
};

const ChangesContext = createContext<ChangesApi | null>(null);

export function useChanges() {
  const api = useContext(ChangesContext);
  if (!api) throw new Error('useChanges: no ChangesProvider');
  return api;
}

const engineCells = (cells: Cell[]) => cells.map(({ dataset, row, column, after }) => ({ dataset, row, column, value: after }));
const TX_FIELDS = ['category', 'payee', 'account', 'date', 'amount', 'notes', 'cleared'] as const;

export function ChangesProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const showError = useShowError();
  const queryClient = useQueryClient();
  const locale = useLocale();
  const format = useFormat();
  const [budgetId] = useMetadataPref('id');
  const [sheet, setSheet] = useState<(PreviewSheetProps & { id: number }) | null>(null);
  const sheetId = useRef(0);
  // Set below, once openUndo exists: a toast's Undo.
  const undoRef = useRef<(entry: JournalEntry) => Promise<void>>(async () => {});

  const { data: { list: categoryList, grouped } = { list: [], grouped: [] } } = useCategories();
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();

  const categories: CategoryInfo[] = useMemo(() => {
    const groupName = new Map(grouped.map(g => [g.id, g.name]));
    return categoryList.map(c => ({ id: c.id, name: c.name, group: c.group, groupName: groupName.get(c.group), sortOrder: c.sort_order ?? 0 }));
  }, [categoryList, grouped]);

  // Kept in a ref so the callbacks below always see the newest names.
  const names = useRef({ categories, payees, accounts });
  names.current = { categories, payees, accounts };

  const txInfo = useCallback(
    (tr: Partial<TransactionEntity>) => ({
      date: tr.date,
      payee: payees.find(p => p.id === tr.payee)?.name ?? null,
      account: accounts.find(a => a.id === tr.account)?.name,
      amount: tr.amount,
    }),
    [payees, accounts],
  );

  const monthName = useCallback((m?: string) => (m ? monthUtils.format(m, 'MMMM yyyy', locale) : ''), [locale]);

  const show = useCallback((props: PreviewSheetProps) => {
    sheetId.current += 1;
    setSheet({ ...props, id: sheetId.current });
  }, []);
  const close = useCallback(() => setSheet(null), []);

  const toast = useCallback(
    (message: string, entry?: JournalEntry, onUndo?: () => Promise<void>) => {
      dispatch(
        addNotification({
          notification: {
            type: 'message',
            timeout: 10000,
            message: entry ? `${message} [${t('See changes')}](#see)` : message,
            messageActions: entry ? { see: () => navigate(`/changes/${entry.id}`) } : undefined,
            button: onUndo ? { title: t('Undo'), action: onUndo } : undefined,
          },
        }),
      );
    },
    [dispatch, navigate, t],
  );

  const rowsFor = useCallback(
    (preview: Preview): SheetRow[] =>
      preview.rows.map(r => ({
        key: r.key,
        label: r.kind === 'held' ? t('Held for next month') : r.label,
        group: r.group,
        sub: [preview.months.length > 1 ? monthName(r.month) : null, r.kind === 'goal' ? t('Goal target') : null].filter(Boolean).join(' · ') || undefined,
        before: r.before,
        after: r.after,
        note: r.changedSince ? t('Changed again since. Left out unless you tick it.') : undefined,
        off: r.changedSince,
      })),
    [monthName, t],
  );

  const statsFor = useCallback(
    (preview: Preview, budgetType: string, count: number) => {
      const stats: PreviewSheetProps['stats'] = [{ label: t('Changes'), value: String(count) }];
      if (preview.budgetedDelta !== 0) stats.push({ label: t('Budgeted'), value: <Money value={preview.budgetedDelta} sign /> });
      const toBudget = -(preview.budgetedDelta + preview.heldDelta);
      if (budgetType === 'envelope' && toBudget !== 0) stats.push({ label: t('To budget'), value: <Money value={toBudget} sign /> });
      return stats;
    },
    [t],
  );

  // Notes for rows that would leave a category over budget.
  const overNotes = useCallback(
    async (preview: Preview, rows: SheetRow[]) => {
      if (preview.months.length === 0 || preview.months.length > 3) return rows;
      const balances = new Map<string, { balance: number; spent: number }>();
      for (const month of preview.months) {
        try {
          const data = (await send('api/budget-month' as never, { month } as never)) as {
            categoryGroups: Array<{ categories: Array<{ id: string; balance: number; spent: number }> }>;
          };
          for (const g of data.categoryGroups) for (const c of g.categories ?? []) balances.set(`${c.id}/${month}`, c);
        } catch {
          return rows;
        }
      }
      return rows.map(row => {
        const r = preview.rows.find(p => p.key === row.key);
        if (!r || r.kind !== 'amount') return row;
        const b = balances.get(r.key);
        if (!b) return row;
        const next = b.balance + (r.after - r.before);
        if (next >= 0 || r.after >= r.before) return row;
        return {
          ...row,
          note: row.note ?? t('{{spent}} spent so far, so this would be {{over}} over.', { spent: format(-b.spent, 'financial'), over: format(-next, 'financial') }),
        };
      });
    },
    [format, t],
  );

  const revertBudget = useCallback(
    async (entry: JournalEntry, cells: Cell[]) => {
      if (!budgetId) return;
      const applied = (await send('budgetier/apply' as never, { cells: engineCells(reverse(cells)) } as never)) as Cell[];
      await queryClient.invalidateQueries();
      markUndone(budgetId, entry.id);
      addEntry(budgetId, {
        label: entry.label,
        source: 'undo',
        month: entry.month,
        kind: entry.kind === 'bill' ? 'bill' : 'budget',
        cells: applied,
        bill: entry.bill ? { lines: entry.bill.lines.map(l => ({ ...l, before: l.after, after: l.before })) } : undefined,
        undoOf: entry.id,
      });
    },
    [budgetId, queryClient],
  );

  const revertTransactions = useCallback(
    async (entry: JournalEntry, keep: Set<string>) => {
      if (!budgetId || !entry.tx) return;
      const { tx } = entry;
      if (tx.kind === 'edit') {
        const updated = tx.rows.filter(r => keep.has(r.id)).map(r => ({ id: r.id, ...r.before }));
        await send('transactions-batch-update', { updated } as never);
      } else if (tx.kind === 'duplicate') {
        const deleted = tx.rows.filter(r => keep.has(r.id)).map(r => ({ id: r.id }));
        await send('transactions-batch-update', { deleted } as never);
      } else {
        // Deleted transactions come back as copies with new ids.
        const ids = new Map<string, string>();
        const list = (tx.deleted ?? []).filter(d => keep.has(d.id) || (d.parent_id && keep.has(d.parent_id)));
        for (const d of list) ids.set(d.id, crypto.randomUUID());
        const added = list.map(d => {
          const copy: Record<string, unknown> = { ...d, id: ids.get(d.id), tombstone: false };
          if (d.parent_id) copy.parent_id = ids.get(d.parent_id) ?? d.parent_id;
          delete copy.transfer_id;
          delete copy.subtransactions;
          delete copy._unmatched;
          return copy;
        });
        await send('transactions-batch-update', { added } as never);
        // A receipt linked to a deleted transaction goes with its copy.
        for (const [was, now] of ids) await moveReceiptLink(was, now);
      }
      await queryClient.invalidateQueries();
      markUndone(budgetId, entry.id);
      addEntry(budgetId, { label: entry.label, source: 'undo', kind: 'transactions', undoOf: entry.id, tx: { kind: tx.kind, field: tx.field, rows: tx.rows.filter(r => keep.has(r.id)).map(r => ({ ...r, before: r.after, after: r.before })) } });
    },
    [budgetId, queryClient],
  );

  // Sorting and cleanup read their own writes as they go, so they can't be
  // worked out ahead exactly. Sorting shows the new order (worked out the
  // same way Actual does); cleanup says what it does. Both run for real on
  // Apply and log exactly what changed, with Undo.
  const runRecorded = useCallback(
    async (call: { name: string; args: Record<string, unknown> }, action: AppBudgetAction, options: BudgetActionOptions): Promise<Outcome> => {
      if (!budgetId) return 'unsupported';
      let order: Preview['order'];
      if (call.name === 'categories-sort') {
        const inGroup = names.current.categories.filter(c => c.group === call.args.groupId);
        const before = [...inGroup].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)).map(c => c.name);
        const after = [...inGroup]
          .sort((a, b) => (call.args.direction === 'desc' ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name)))
          .map(c => c.name);
        if (before.join('\n') === after.join('\n')) {
          toast(t('Nothing would change, so nothing was done.'));
          return 'nothing';
        }
        order = { group: inGroup[0]?.groupName, before, after };
      }
      return new Promise<Outcome>(resolve => {
        show({
          title: options.title,
          subtitle: order
            ? t('Nothing changes until you tap Apply.')
            : t('{{month}}. Cleanup moves leftover money between the categories with cleanup notes. The amounts depend on this month’s balances, so they’re worked out when it runs. You’ll see every change afterwards, with Undo.', {
                month: monthName(action.month),
              }),
          rows: [],
          order,
          danger: options.danger,
          actionLabel: () => (order ? t('Apply new order') : t('Run cleanup')),
          hint: t('You can undo this later from Recent changes.'),
          onCancel: () => {
            close();
            resolve('cancelled');
          },
          onConfirm: async () => {
            const { changes, result } = (await send('budgetier/run' as never, call as never)) as {
              changes: Cell[];
              result?: { type?: string; message?: string; pre?: string } | null;
            };
            await queryClient.invalidateQueries();
            close();
            if (result?.type === 'error' && result.message) {
              dispatch(addNotification({ notification: { type: 'error', message: result.message, pre: result.pre } }));
            }
            if (changes.length === 0) {
              if (result?.type !== 'error') toast(t('Nothing needed to change, so nothing was done.'));
              resolve('nothing');
              return;
            }
            const entry = addEntry(budgetId, { label: options.label, source: options.source, month: action.month, kind: 'budget', cells: changes });
            toast(options.done, entry, () => undoRef.current(entry));
            resolve('applied');
          },
        });
      });
    },
    [budgetId, close, dispatch, monthName, queryClient, show, t, toast],
  );

  // Shows changes worked out already (a preview's, or several joined) and
  // applies the ticked ones, recorded in Recent changes with one Undo.
  const showChanges = useCallback(
    async (changes: Cell[], month: string, options: BudgetActionOptions & ExtraOptions): Promise<Outcome> => {
      if (!budgetId) return 'unsupported';
      const problems = options.problems ?? '';
      const preview = buildPreview(changes, names.current.categories);
      if (preview.rows.length === 0 && !preview.order) {
        if (problems) {
          dispatch(addNotification({ notification: { type: 'error', message: t('Some goals could not be read, so nothing changed.'), pre: problems } }));
        } else {
          toast(options.nothing ?? t('Nothing would change, so nothing was done.'));
        }
        return 'nothing';
      }
      let rows = rowsFor(preview);
      if (options.notes) {
        rows = rows.map(row => {
          const note = options.notes?.get(row.key.split('/')[0]);
          return note ? { ...row, note: row.note ?? note } : row;
        });
      }
      rows = await overNotes(preview, rows);
      const multi = preview.rows.length > 1;

      return new Promise<Outcome>(resolve => {
        show({
          title: options.title,
          subtitle:
            options.subtitle ??
            (preview.months.length === 1
              ? t('{{month}}. Nothing changes until you tap Apply.', { month: monthName(preview.months[0]) })
              : t('Nothing changes until you tap Apply.')),
          rows,
          tickable: multi,
          order: preview.order,
          stats: preview.order ? undefined : statsFor(preview, options.budgetType, preview.rows.length),
          warning: problems ? t('Some goals could not be read and are left out: {{problems}}', { problems }) : undefined,
          danger: options.danger,
          actionLabel: n => (preview.order ? t('Apply new order') : n === 1 ? t('Apply 1 change') : t('Apply {{count}} changes', { count: n })),
          hint: options.hint ?? t('You can undo this later from Recent changes.'),
          onCancel: () => {
            close();
            resolve('cancelled');
          },
          onConfirm: async keys => {
            const cells = cellsFor(preview, keys);
            const applied = (await send('budgetier/apply' as never, { cells: engineCells(cells) } as never)) as Cell[];
            await queryClient.invalidateQueries();
            const entry = addEntry(budgetId, { label: options.label, source: options.source, month, kind: 'budget', cells: applied });
            close();
            toast(options.done, entry, () => undoRef.current(entry));
            resolve('applied');
          },
        });
      });
    },
    [budgetId, close, dispatch, monthName, overNotes, queryClient, rowsFor, show, statsFor, t, toast],
  );

  const runBudgetAction = useCallback(
    async (action: AppBudgetAction, options: BudgetActionOptions): Promise<Outcome> => {
      const call = engineCall(action);
      if (!call || !budgetId) return 'unsupported';
      if (RECORDED.has(call.name)) return runRecorded(call, action, options);
      const { changes, result } = (await send('budgetier/preview' as never, call as never)) as {
        changes: Cell[];
        result?: { type?: string; message?: string; pre?: string } | null;
      };
      const problems = result?.message === 'template-errors' || result?.type === 'error' ? result.pre ?? '' : '';
      return showChanges(changes, action.month, { ...options, problems });
    },
    [budgetId, runRecorded, showChanges],
  );

  const fieldText = useCallback(
    (field: string | undefined, value: unknown): ReactNode => {
      const { categories, payees, accounts } = names.current;
      if (value == null || value === '') return t('None');
      switch (field) {
        case 'category':
          return categories.find(c => c.id === value)?.name ?? t('None');
        case 'payee':
          return payees.find(p => p.id === value)?.name ?? t('None');
        case 'account':
          return accounts.find(a => a.id === value)?.name ?? '?';
        case 'amount':
          return <Money value={Number(value)} />;
        case 'cleared':
          return value ? t('Cleared') : t('Not cleared');
        default:
          return String(value);
      }
    },
    [t],
  );

  const txRowView = useCallback(
    (r: TxRow, field: string | undefined, kind: string): SheetRow => ({
      key: r.id,
      label: r.payee ?? t('No payee'),
      sub: (
        <>
          {[r.date, r.account].filter(Boolean).join(' · ')}
          {r.amount != null && <> · <Money value={r.amount} /></>}
        </>
      ),
      beforeText: kind === 'edit' ? fieldText(field, r.before[field as keyof TransactionEntity]) : kind === 'duplicate' ? t('None') : t('There'),
      afterText: kind === 'edit' ? fieldText(field, r.after[field as keyof TransactionEntity]) : kind === 'duplicate' ? t('New copy') : t('Deleted'),
    }),
    [fieldText, t],
  );

  const txRows = useCallback(
    (batch: Parameters<TransactionBatchConfirm>[0]): TxRow[] => {
      const byId = new Map(batch.before.map(b => [b.id, b]));
      const info = txInfo;
      if (batch.kind === 'duplicate') {
        return (batch.changes.added ?? []).map(a => ({ id: a.id, ...info(a), before: {}, after: {} }));
      }
      if (batch.kind === 'delete') {
        return (batch.changes.deleted ?? []).flatMap(d => {
          const b = byId.get(d.id);
          return b ? [{ id: b.id, ...info(b), before: {}, after: {} }] : [];
        });
      }
      return (batch.changes.updated ?? []).flatMap(u => {
        const b = byId.get(u.id);
        if (!b) return [];
        const keys = Object.keys(u).filter(k => k !== 'id') as Array<keyof TransactionEntity>;
        const before = Object.fromEntries(keys.map(k => [k, b[k] ?? null])) as Partial<TransactionEntity>;
        const after = Object.fromEntries(keys.map(k => [k, u[k]])) as Partial<TransactionEntity>;
        return [{ id: b.id, ...info(b), before, after }];
      });
    },
    [txInfo],
  );

  // Batch edits and copies of selected transactions show a preview; deletes
  // keep Actual's own question. All three are recorded.
  useEffect(() => {
    const confirm: TransactionBatchConfirm = async batch => {
      if (!budgetId) return true;
      const rows = txRows(batch);
      const field = batch.name as string | undefined;
      const shown = batch.kind === 'edit' ? rows.filter(r => field && field in r.after && String(r.after[field as keyof TransactionEntity]) !== String(r.before[field as keyof TransactionEntity])) : rows;
      const fieldName = field && TX_FIELDS.includes(field as (typeof TX_FIELDS)[number]) ? t(field) : field;
      const label =
        batch.kind === 'edit'
          ? t('Changed {{field}} on {{count}} transactions', { field: fieldName, count: shown.length })
          : batch.kind === 'duplicate'
            ? t('Copied {{count}} transactions', { count: rows.length })
            : t('Deleted {{count}} transactions', { count: rows.length });
      const record = () =>
        addEntry(budgetId, {
          label,
          source: 'transactions',
          kind: 'transactions',
          tx: {
            kind: batch.kind,
            field,
            rows,
            deleted: batch.kind === 'delete' ? batch.before.filter(b => rows.some(r => r.id === b.id || r.id === b.parent_id)) : undefined,
          },
        });
      // One transaction at a time (a tap on cleared, duplicating the one
      // open) isn't a bulk change: no preview, and not recorded.
      if (shown.length <= 1) return true;
      if (batch.kind === 'delete') {
        record();
        return true;
      }
      return new Promise<boolean>(resolve => {
        show({
          title: batch.kind === 'edit' ? t('Change {{field}} on {{count}} transactions?', { field: fieldName, count: shown.length }) : t('Copy {{count}} transactions?', { count: rows.length }),
          subtitle: t('Nothing changes until you tap Apply.'),
          rows: shown.map(r => txRowView(r, field, batch.kind)),
          actionLabel: () => (batch.kind === 'edit' ? t('Apply to {{count}}', { count: shown.length }) : t('Copy {{count}}', { count: rows.length })),
          hint: t('You can undo this later from Recent changes.'),
          onCancel: () => {
            close();
            resolve(false);
          },
          onConfirm: () => {
            record();
            close();
            resolve(true);
          },
        });
      });
    };
    setTransactionBatchConfirm(confirm);
    return () => setTransactionBatchConfirm(null);
  }, [budgetId, close, show, t, txRowView, txRows]);

  const billRows = useCallback(
    (entry: JournalEntry, undo = false): SheetRow[] =>
      (entry.bill?.lines ?? []).map(l => ({ key: l.key, label: l.label, beforeText: undo ? l.after : l.before, afterText: undo ? l.before : l.after })),
    [],
  );

  const describeEntry = useCallback(
    (entry: JournalEntry) => {
      if (entry.kind === 'bill') return { rows: billRows(entry) };
      if (entry.kind === 'budget') {
        const preview = buildPreview(entry.cells ?? [], names.current.categories);
        return { rows: rowsFor(preview), order: preview.order };
      }
      return { rows: (entry.tx?.rows ?? []).map(r => txRowView(r, entry.tx?.field, entry.tx?.kind ?? 'edit')) };
    },
    [billRows, rowsFor, txRowView],
  );

  const openUndo = useCallback(
    async (entry: JournalEntry) => {
      if (entry.kind === 'bill') {
        const cells = entry.cells ?? [];
        const now = (await send('budgetier/read-cells' as never, { cells } as never)) as unknown[];
        const changed = cells.some((c, i) => String(now[i] ?? '') !== String(c.after ?? ''));
        show({
          title: t('Undo {{label}}?', { label: entry.label }),
          subtitle: changed
            ? t('The bill or its payment changed again since. Undo puts this step back anyway.')
            : t('Puts the bill back to what it was before. Nothing changes until you tap Undo.'),
          rows: billRows(entry, true),
          tickable: false,
          actionLabel: () => t('Undo it'),
          onCancel: close,
          onConfirm: async () => {
            await revertBudget(entry, cells);
            close();
            toast(t('Undid {{label}}.', { label: entry.label }));
          },
        });
        return;
      }
      if (entry.kind === 'budget') {
        const cells = entry.cells ?? [];
        const live = cells.filter(c => !c.identity);
        const now = (await send('budgetier/read-cells' as never, { cells: live } as never)) as unknown[];
        const changed = new Set(live.filter((c, i) => String(now[i] ?? '') !== String(c.after ?? '')).map(c => `${c.dataset}/${c.row}/${c.column}`));
        const preview = buildPreview(reverse(cells), names.current.categories);
        preview.rows = preview.rows.map((r: PreviewRow) => ({ ...r, changedSince: r.cells.some(c => changed.has(`${c.dataset}/${c.row}/${c.column}`)) }));
        show({
          title: t('Undo {{label}}?', { label: entry.label }),
          subtitle: t('Puts each one back to what it was before. Nothing changes until you tap Undo.'),
          rows: rowsFor(preview),
          tickable: preview.rows.length > 1,
          order: preview.order,
          actionLabel: n => (preview.order ? t('Put the old order back') : n === 1 ? t('Undo 1 change') : t('Undo {{count}} changes', { count: n })),
          onCancel: close,
          onConfirm: async keys => {
            const chosen = cellsFor(preview, keys);
            // cellsFor returns the reversed cells; flip back so revert reverses them once.
            await revertBudget(entry, reverse(chosen));
            close();
            toast(t('Undid {{label}}.', { label: entry.label }));
          },
        });
        return;
      }
      if (!entry.tx) return;
      const { tx } = entry;
      const ids = tx.rows.map(r => r.id);
      const { data } = (await aqlQuery(q('transactions').filter({ id: { $oneof: ids } }).options({ splits: 'all' }).select('*'))) as { data: TransactionEntity[] };
      const now = new Map(data.map(d => [d.id, d]));
      const rows: SheetRow[] = tx.rows.flatMap(r => {
        const cur = now.get(r.id);
        if (tx.kind !== 'delete' && !cur) return [];
        const changedSince =
          tx.kind === 'edit' && cur && Object.entries(r.after).some(([k, v]) => String(cur[k as keyof TransactionEntity] ?? '') !== String(v ?? ''));
        const view = txRowView({ ...r, before: r.after, after: r.before }, tx.field, tx.kind);
        return [
          {
            ...view,
            beforeText: tx.kind === 'edit' ? view.beforeText : tx.kind === 'duplicate' ? t('Copy') : t('Deleted'),
            afterText: tx.kind === 'edit' ? view.afterText : tx.kind === 'duplicate' ? t('Deleted') : t('Back, as a copy'),
            off: changedSince || undefined,
            note: changedSince ? t('Changed again since. Left out unless you tick it.') : undefined,
          },
        ];
      });
      if (rows.length === 0) {
        toast(t('These transactions are gone, so there is nothing to undo.'));
        return;
      }
      show({
        title: t('Undo {{label}}?', { label: entry.label }),
        subtitle: tx.kind === 'delete' ? t('Deleted transactions come back as copies.') : t('Nothing changes until you tap Undo.'),
        rows,
        tickable: rows.length > 1,
        actionLabel: n => (n === 1 ? t('Undo 1 change') : t('Undo {{count}} changes', { count: n })),
        onCancel: close,
        onConfirm: async keys => {
          await revertTransactions(entry, keys);
          close();
          toast(t('Undid {{label}}.', { label: entry.label }));
        },
      });
    },
    [billRows, close, revertBudget, revertTransactions, rowsFor, show, t, toast, txRowView],
  );

  // Undo straight away, unless it was undone already (from Recent changes,
  // say) or something in it has changed since. Then the Undo sheet shows
  // what changed and lets them choose.
  const undoEntry = useCallback(
    async (entry: JournalEntry): Promise<'undone' | 'sheet' | 'already'> => {
      const current = budgetId ? findEntry(budgetId, entry.id) : undefined;
      if (!current || current.undoneAt) return 'already';
      if (current.kind === 'budget' || current.kind === 'bill') {
        const cells = current.cells ?? [];
        const live = cells.filter(c => !c.identity);
        const now = (await send('budgetier/read-cells' as never, { cells: live } as never)) as unknown[];
        if (live.some((c, i) => String(now[i] ?? '') !== String(c.after ?? ''))) {
          await openUndo(current);
          return 'sheet';
        }
        await revertBudget(current, cells);
        return 'undone';
      }
      const tx = current.tx;
      if (!tx || tx.kind !== 'edit') {
        await openUndo(current);
        return 'sheet';
      }
      const ids = tx.rows.map(r => r.id);
      const { data } = (await aqlQuery(q('transactions').filter({ id: { $oneof: ids } }).options({ splits: 'all' }).select('*'))) as { data: TransactionEntity[] };
      const now = new Map(data.map(d => [d.id, d]));
      const changed = tx.rows.some(r => {
        const cur = now.get(r.id);
        return !cur || Object.entries(r.after).some(([k, v]) => String(cur[k as keyof TransactionEntity] ?? '') !== String(v ?? ''));
      });
      if (changed) {
        await openUndo(current);
        return 'sheet';
      }
      await revertTransactions(current, new Set(ids));
      return 'undone';
    },
    [budgetId, openUndo, revertBudget, revertTransactions],
  );

  // A toast's Undo.
  undoRef.current = async (entry: JournalEntry) => {
    try {
      const outcome = await undoEntry(entry);
      if (outcome === 'undone') toast(t('Undid it.'));
      else if (outcome === 'already') toast(t('That was already undone.'));
    } catch (e) {
      showError(t('Couldn’t undo that. Recent changes has it if you want to try again.'), e);
    }
  };

  const recordChange = useCallback((entry: Omit<JournalEntry, 'id' | 'at'>) => (budgetId ? addEntry(budgetId, entry) : null), [budgetId]);

  const recordTransactions = useCallback(
    (entry: Omit<JournalEntry, 'id' | 'at'>, done: string) => {
      if (!budgetId) return null;
      const added = addEntry(budgetId, entry);
      toast(done, added, () => undoRef.current(added));
      return added;
    },
    [budgetId, toast],
  );

  const recordBudget = useCallback(
    (cells: Cell[], options: RecordOptions) => {
      if (!budgetId || cells.length === 0) return null;
      const entry = addEntry(budgetId, { label: options.label, source: options.source, month: options.month, kind: 'budget', cells });
      toast(options.done, entry, () => undoRef.current(entry));
      return entry;
    },
    [budgetId, toast],
  );

  const recordBill = useCallback(
    (cells: Cell[], options: { label: string; done: string; lines: BillLine[] }) => {
      if (!budgetId || cells.length === 0) return null;
      const entry = addEntry(budgetId, { label: options.label, source: 'bills', kind: 'bill', cells, bill: { lines: options.lines } });
      toast(options.done, entry, () => undoRef.current(entry));
      return entry;
    },
    [budgetId, toast],
  );

  const applyNow = useCallback(
    async (actions: AppBudgetAction[], options: RecordOptions): Promise<'applied' | 'nothing' | 'unsupported'> => {
      if (!budgetId) return 'unsupported';
      const calls = actions.map(engineCall);
      if (calls.some(c => !c || RECORDED.has(c.name))) return 'unsupported';
      const applied = await serial(async () => {
        const steps: Cell[][] = [];
        for (const call of calls) {
          const { changes } = (await send('budgetier/preview' as never, call as never)) as { changes: Cell[] };
          steps.push(changes);
        }
        const cells = mergeCells(steps);
        if (!cells.some(c => !c.identity && c.before !== c.after)) return null;
        return (await send('budgetier/apply' as never, { cells: engineCells(cells) } as never)) as Cell[];
      });
      if (!applied) {
        toast(t('Nothing would change, so nothing was done.'));
        return 'nothing';
      }
      await queryClient.invalidateQueries();
      const entry = addEntry(budgetId, { label: options.label, source: options.source, month: options.month, kind: 'budget', cells: applied });
      toast(options.done, entry, () => undoRef.current(entry));
      return 'applied';
    },
    [budgetId, queryClient, t, toast],
  );

  const api = useMemo(
    () => ({ runBudgetAction, runChanges: showChanges, recordBudget, recordBill, applyNow, recordChange, recordTransactions, undoEntry, txInfo, openUndo, budgetId, describeEntry }),
    [applyNow, budgetId, describeEntry, openUndo, recordBill, recordBudget, recordChange, recordTransactions, runBudgetAction, showChanges, txInfo, undoEntry],
  );

  return (
    <ChangesContext.Provider value={api}>
      {children}
      {sheet && <PreviewSheet key={sheet.id} {...sheet} />}
    </ChangesContext.Provider>
  );
}
