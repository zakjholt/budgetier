// Applies the suggestions the person approved on the Review screen. Budget
// changes go through the app's own preview and apply, so every cell is known
// before and after; with the categories changed, they go into Recent changes,
// where Undo checks for anything changed since. If one suggestion fails, the
// ones before it are taken back.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import type { RuleConditionEntity } from '@actual-app/core/types/models';

import { mergeCells, reverse, type Cell } from '../changes/model';
import { replaceGoalLine } from '../goals/goalLines';
import { goalsFromAutomations, latestGoalsNote, writeGoalsNote } from '../goals/goalStore';
import { createBill, deleteBill, ruleForBill } from '../screens/bills/findBills';
import { loadState, NOTE_PREFIX, saveLink, saveState } from '../receipts/store';
import { errorText } from '../ui/errors';

import { monthValues, type BudgetType, type Proposal } from './tools';

type Undo =
  | { kind: 'categories'; before: Array<{ id: string; category: string | null }> }
  | { kind: 'cells'; cells: Cell[] }
  | { kind: 'rule'; id: string }
  | { kind: 'receipt-links'; before: ReceiptNote[] }
  | { kind: 'hide'; messageId: string }
  | Extra;

/** Changes that Recent changes doesn't keep, which the assistant's own Undo takes back. */
export type Extra =
  | { kind: 'bill'; id: string; charges: string[] }
  | { kind: 'bill-amount'; id: string; condition: RuleConditionEntity }
  | { kind: 'end-bill'; id: string }
  | { kind: 'goal-note'; categoryId: string; fromAutomations: boolean; note: string }
  | { kind: 'payees'; before: Array<{ id: string; payee: string | null }> };

/** A transaction's receipt note as it was before a link was saved on it (null: it had none). */
type ReceiptNote = { txId: string; previousNote: string | null };

/** A transaction whose category the assistant changed, as it was before. */
export type Categorized = {
  id: string;
  category: string | null;
  date?: string;
  amount?: number;
  payee?: string | null;
  account?: string;
  /** The category it was given. */
  to: string;
};

export type Applied = {
  count: number;
  /** Budget changes, every cell before and after, for Recent changes. */
  cells: Cell[];
  categorized: Categorized[];
  rules: string[];
  /** Receipt links saved, with what each transaction's receipt note was before. */
  linkedReceipts: ReceiptNote[];
  /** Receipts that were hidden by this apply (not ones already hidden). */
  hiddenReceipts: string[];
  /** Bills, goals and payees changed, oldest first, for Undo. */
  extra: Extra[];
};

/** A failed apply. rolledBack says whether what went through was taken back. */
export class ApplyError extends Error {
  constructor(
    readonly reason: unknown,
    readonly rolledBack: boolean,
  ) {
    super(errorText(reason) || String(reason));
  }
}

const engineCells = (cells: Cell[]) => cells.map(({ dataset, row, column, after }) => ({ dataset, row, column, value: after }));

// Sets one budget amount through the same preview and apply as the rest of
// the app, so every cell it writes is known, before and after.
async function setAmount(month: string, category: string, amount: number): Promise<Cell[]> {
  const { changes } = (await send('budgetier/preview' as never, { name: 'budget/budget-amount', args: { month, category, amount } } as never)) as {
    changes: Cell[];
  };
  if (!changes.length) return [];
  return (await send('budgetier/apply' as never, { cells: engineCells(changes) } as never)) as Cell[];
}

export async function applyProposals(proposals: Proposal[], budgetType: BudgetType): Promise<Applied> {
  const undo: Undo[] = [];
  const steps: Cell[][] = [];
  const categorized: Categorized[] = [];
  const rules: string[] = [];
  const linkedReceipts: ReceiptNote[] = [];
  const hiddenReceipts: string[] = [];
  const extra: Extra[] = [];
  const keep = (step: Extra) => {
    undo.push(step);
    extra.push(step);
  };
  let count = 0;
  const budget = async (month: string, category: string, amount: number) => {
    const cells = await setAmount(month, category, amount);
    undo.push({ kind: 'cells', cells });
    steps.push(cells);
  };
  try {
    for (const p of proposals) {
      if (p.kind === 'categorize') {
        const { data } = (await aqlQuery(
          q('transactions')
            .filter({ id: { $oneof: p.transactionIds } })
            .options({ splits: 'all' })
            .select(['id', 'category', 'date', 'amount', 'payee', 'account']),
        )) as { data: Array<Omit<Categorized, 'to'>> };
        undo.push({ kind: 'categories', before: data.map(t => ({ id: t.id, category: t.category })) });
        await send('transactions-batch-update', { updated: data.map(t => ({ id: t.id, category: p.categoryId })) } as never);
        categorized.push(...data.map(t => ({ ...t, to: p.categoryId })));
      } else if (p.kind === 'set-budget') {
        await budget(p.month, p.categoryId, p.amount);
      } else if (p.kind === 'move') {
        // Moves are made from budgeted amounts, worked out now, so a move
        // between two categories is two plain budget changes that undo exactly.
        const values = await monthValues(budgetType, p.month);
        for (const [id, delta] of [[p.from, -p.amount], [p.to, p.amount]] as const) {
          if (id === 'to-budget') continue;
          await budget(p.month, id, (values.get(`budget-${id}`) ?? 0) + delta);
        }
      } else if (p.kind === 'rule') {
        const result = (await send('rule-add', {
          stage: null,
          conditionsOp: 'and',
          conditions: [{ op: 'is', field: 'payee', value: p.payeeId, type: 'id' }],
          actions: [{ op: 'set', field: 'category', value: p.categoryId, type: 'id' }],
        } as never)) as { id?: string; error?: unknown };
        if (!result?.id) throw new Error('The rule couldn’t be added.');
        undo.push({ kind: 'rule', id: result.id });
        rules.push(result.id);
      } else if (p.kind === 'link-receipt') {
        // Notes sit beside the transactions, so what was there before is kept to put back.
        const { data } = (await aqlQuery(q('transactions').filter({ id: { $oneof: p.transactionIds } }).options({ splits: 'all' }).select(['id', 'amount']))) as {
          data: Array<{ id: string; amount: number }>;
        };
        const { data: notes } = (await aqlQuery(q('notes').select(['id', 'note']))) as { data: Array<{ id: string; note: string | null }> };
        const amounts = new Map(data.map(t => [t.id, t.amount]));
        const before: ReceiptNote[] = [];
        undo.push({ kind: 'receipt-links', before });
        for (const txId of p.transactionIds) {
          const amount = amounts.get(txId);
          if (amount == null) throw new Error('A transaction to link a receipt to is gone.');
          const previousNote = notes.find(n => n.id === `${NOTE_PREFIX}${txId}`)?.note ?? null;
          before.push({ txId, previousNote });
          linkedReceipts.push({ txId, previousNote });
          // A receipt paid in several charges shows what each one was.
          await saveLink(txId, p.transactionIds.length > 1 ? { ...p.receipt, charged: Math.abs(amount) } : p.receipt, true);
        }
      } else if (p.kind === 'hide-receipt') {
        const state = loadState();
        if (!state.hidden.includes(p.messageId)) {
          saveState({ ...state, hidden: [...state.hidden, p.messageId] });
          undo.push({ kind: 'hide', messageId: p.messageId });
          hiddenReceipts.push(p.messageId);
        }
      } else if (p.kind === 'add-bill') {
        const id = await createBill(p.bill);
        keep({ kind: 'bill', id, charges: p.bill.charges ?? [] });
      } else if (p.kind === 'bill-amount') {
        const rule = await ruleForBill(p.billId);
        const condition = rule?.conditions.find(c => c.field === 'amount');
        if (!condition) throw new Error('That bill has no amount to change.');
        await send('schedule/update', { schedule: { id: p.billId }, conditions: [{ op: p.approx ? 'isapprox' : 'is', field: 'amount', value: -Math.abs(p.amount) } as RuleConditionEntity] });
        keep({ kind: 'bill-amount', id: p.billId, condition });
      } else if (p.kind === 'end-bill') {
        await send('schedule/update', { schedule: { id: p.billId, completed: true } });
        keep({ kind: 'end-bill', id: p.billId });
      } else if (p.kind === 'fill-goals') {
        const { changes } = (await send('budgetier/preview' as never, { name: 'budget/apply-goal-template', args: { month: p.month } } as never)) as { changes: Cell[] };
        if (changes.length) {
          const cells = (await send('budgetier/apply' as never, { cells: engineCells(changes) } as never)) as Cell[];
          undo.push({ kind: 'cells', cells });
          steps.push(cells);
        }
      } else if (p.kind === 'goal-amount') {
        const { data } = (await aqlQuery(q('categories').filter({ id: p.categoryId }).select('*'))) as { data: Array<{ template_settings?: unknown }> };
        const fromAutomations = goalsFromAutomations(data[0] as never);
        const note = await latestGoalsNote(p.categoryId, fromAutomations);
        const next = replaceGoalLine(note, p.index, p.line, p.next);
        if (next == null) throw new Error('That goal changed since it was suggested.');
        await writeGoalsNote(p.categoryId, fromAutomations, next);
        keep({ kind: 'goal-note', categoryId: p.categoryId, fromAutomations, note });
      } else if (p.kind === 'combine-payees') {
        const conditions: Array<Record<string, unknown>> = [{ op: 'oneOf', field: 'payee', value: p.payeeIds, type: 'id' }];
        if (p.match) conditions.push({ op: 'contains', field: 'imported_payee', value: p.match, type: 'string' });
        const result = (await send('rule-add', {
          stage: 'pre',
          conditionsOp: 'or',
          conditions,
          actions: [{ op: 'set', field: 'payee', value: p.targetId, type: 'id' }],
        } as never)) as { id?: string };
        if (!result?.id) throw new Error('The rule couldn’t be added.');
        undo.push({ kind: 'rule', id: result.id });
        rules.push(result.id);
        const { data } = (await aqlQuery(q('transactions').filter({ payee: { $oneof: p.payeeIds } }).options({ splits: 'all' }).select(['id', 'payee']))) as {
          data: Array<{ id: string; payee: string | null }>;
        };
        if (data.length) {
          keep({ kind: 'payees', before: data });
          await send('transactions-batch-update', { updated: data.map(t => ({ id: t.id, payee: p.targetId })) } as never);
        }
      } else {
        throw new Error(`Unknown change: ${(p as { kind?: string }).kind}`);
      }
      count++;
    }
  } catch (e) {
    // Leave nothing half done, and say so when that didn't work either.
    try {
      await rollback(undo);
    } catch {
      throw new ApplyError(e, false);
    }
    throw new ApplyError(e, true);
  }
  if (linkedReceipts.length) refreshReceipts();
  return { count, cells: mergeCells(steps), categorized, rules, linkedReceipts, hiddenReceipts, extra };
}

/** Puts back the receipt notes that links replaced; a transaction that had none gets an empty note. */
async function restoreReceiptNotes(before: ReceiptNote[]) {
  for (const { txId, previousNote } of [...before].reverse()) {
    await send('notes-save', { id: `${NOTE_PREFIX}${txId}`, note: previousNote ?? '' });
  }
}

/** Shows the hidden receipts again. Saving tells the Receipts screens to look again. */
function unhideReceipts(messageIds: string[]) {
  const state = loadState();
  saveState({ ...state, hidden: state.hidden.filter(id => !messageIds.includes(id)) });
}

// Receipt links are in the budget, not on this phone: saving the phone's own
// state tells the Receipts screens and badges to look again.
function refreshReceipts() {
  saveState(loadState());
}

/** Takes back the receipt links and hidden receipts of an apply, for its Undo. */
export async function undoReceipts(applied: Pick<Applied, 'linkedReceipts' | 'hiddenReceipts'>) {
  await restoreReceiptNotes(applied.linkedReceipts);
  if (applied.hiddenReceipts.length) unhideReceipts(applied.hiddenReceipts);
  if (applied.linkedReceipts.length) refreshReceipts();
}

// Takes back what an apply that failed partway had already done, newest first.
async function rollback(undo: Undo[]) {
  for (const step of [...undo].reverse()) {
    if (step.kind === 'categories') {
      await send('transactions-batch-update', { updated: step.before.map(t => ({ id: t.id, category: t.category })) } as never);
    } else if (step.kind === 'cells') {
      if (step.cells.length) await send('budgetier/apply' as never, { cells: engineCells(reverse(step.cells)) } as never);
    } else if (step.kind === 'receipt-links') {
      await restoreReceiptNotes(step.before);
      refreshReceipts();
    } else if (step.kind === 'hide') {
      unhideReceipts([step.messageId]);
    } else if (step.kind === 'rule') {
      await send('rule-delete', step.id);
    } else {
      await undoExtra([step]);
    }
  }
}

/** Takes back the bills, goals and payees an apply changed, newest first. */
export async function undoExtra(steps: readonly Extra[]) {
  for (const step of [...steps].reverse()) {
    if (step.kind === 'bill') {
      await deleteBill(step.id, step.charges);
    } else if (step.kind === 'bill-amount') {
      await send('schedule/update', { schedule: { id: step.id }, conditions: [step.condition] });
    } else if (step.kind === 'end-bill') {
      await send('schedule/update', { schedule: { id: step.id, completed: false } });
    } else if (step.kind === 'goal-note') {
      await writeGoalsNote(step.categoryId, step.fromAutomations, step.note);
    } else {
      await send('transactions-batch-update', { updated: step.before.map(t => ({ id: t.id, payee: t.payee })) } as never);
    }
  }
}
