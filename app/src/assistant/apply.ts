// Applies the suggestions the person approved on the Review screen. Budget
// changes go through the app's own preview and apply, so every cell is known
// before and after; with the categories changed, they go into Recent changes,
// where Undo checks for anything changed since. If one suggestion fails, the
// ones before it are taken back.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { mergeCells, reverse, type Cell } from '../changes/model';
import { errorText } from '../ui/errors';

import { monthValues, type BudgetType, type Proposal } from './tools';

type Undo =
  | { kind: 'categories'; before: Array<{ id: string; category: string | null }> }
  | { kind: 'cells'; cells: Cell[] }
  | { kind: 'rule'; id: string };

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
  return { count, cells: mergeCells(steps), categorized, rules };
}

// Takes back what an apply that failed partway had already done, newest first.
async function rollback(undo: Undo[]) {
  for (const step of [...undo].reverse()) {
    if (step.kind === 'categories') {
      await send('transactions-batch-update', { updated: step.before.map(t => ({ id: t.id, category: t.category })) } as never);
    } else if (step.kind === 'cells') {
      if (step.cells.length) await send('budgetier/apply' as never, { cells: engineCells(reverse(step.cells)) } as never);
    } else {
      await send('rule-delete', step.id);
    }
  }
}
