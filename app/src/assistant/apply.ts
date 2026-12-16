// Applies the suggestions the person approved on the Review screen, and keeps
// what's needed to undo all of them at once. Actual's own undo goes back one
// change at a time; this goes back to exactly how things were before.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { monthValues, type BudgetType, type Proposal } from './tools';

type Undo =
  | { kind: 'categories'; before: Array<{ id: string; category: string | null }> }
  | { kind: 'budget'; month: string; category: string; amount: number }
  | { kind: 'rule'; id: string };

export type Applied = { count: number; undo: Undo[] };

export async function applyProposals(proposals: Proposal[], budgetType: BudgetType): Promise<Applied> {
  const undo: Undo[] = [];
  let count = 0;
  try {
    for (const p of proposals) {
      if (p.kind === 'categorize') {
        const { data } = (await aqlQuery(
          q('transactions').filter({ id: { $oneof: p.transactionIds } }).options({ splits: 'all' }).select(['id', 'category']),
        )) as { data: Array<{ id: string; category: string | null }> };
        undo.push({ kind: 'categories', before: data });
        await send('transactions-batch-update', { updated: data.map(t => ({ id: t.id, category: p.categoryId })) } as never);
      } else if (p.kind === 'set-budget') {
        const values = await monthValues(budgetType, p.month);
        undo.push({ kind: 'budget', month: p.month, category: p.categoryId, amount: values.get(`budget-${p.categoryId}`) ?? 0 });
        await send('budget/budget-amount', { month: p.month, category: p.categoryId, amount: p.amount });
      } else if (p.kind === 'move') {
        // Moves are made from budgeted amounts, worked out now, so a move
        // between two categories is two plain budget changes that undo exactly.
        const values = await monthValues(budgetType, p.month);
        for (const [id, delta] of [[p.from, -p.amount], [p.to, p.amount]] as const) {
          if (id === 'to-budget') continue;
          const budgeted = values.get(`budget-${id}`) ?? 0;
          undo.push({ kind: 'budget', month: p.month, category: id, amount: budgeted });
          await send('budget/budget-amount', { month: p.month, category: id, amount: budgeted + delta });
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
      }
      count++;
    }
  } catch (e) {
    // Leave nothing half done.
    await undoApplied({ count, undo });
    throw e;
  }
  return { count, undo };
}

export async function undoApplied(applied: Applied) {
  for (const step of [...applied.undo].reverse()) {
    if (step.kind === 'categories') {
      await send('transactions-batch-update', { updated: step.before.map(t => ({ id: t.id, category: t.category })) } as never);
    } else if (step.kind === 'budget') {
      await send('budget/budget-amount', { month: step.month, category: step.category, amount: step.amount });
    } else {
      await send('rule-delete', step.id);
    }
  }
}
