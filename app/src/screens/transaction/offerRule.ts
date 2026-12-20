// After you pick a category for a charge, Budgetier offers to remember it
// for that payee as an Actual rule, unless the payee already has one. It
// waits for the payee's second charge: one spend says little about where a
// payee's charges always go.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';
import type { PayeeEntity, RuleEntity, TransactionEntity } from '@actual-app/core/types/models';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

export type Learned = { payee: string; category: string; id?: string };

/** The first charge whose category you just set, with a payee you can make a rule for. */
export function justCategorized(before: TransactionEntity[], after: TransactionEntity[], payees: PayeeEntity[]): Learned | null {
  for (const tx of after) {
    if (tx.is_parent || tx.is_child || !tx.category || !tx.payee) continue;
    const old = before.find(b => b.id === tx.id);
    if (old && old.category === tx.category) continue;
    const payee = payees.find(p => p.id === tx.payee);
    if (!payee || payee.transfer_acct) continue;
    return { payee: tx.payee, category: tx.category, id: tx.id };
  }
  return null;
}

export function setsCategoryFor(rule: Pick<RuleEntity, 'conditions' | 'actions'>, payeeId: string) {
  const onPayee = rule.conditions.some(
    c => c.field === 'payee' && (c.value === payeeId || (Array.isArray(c.value) && (c.value as string[]).includes(payeeId))),
  );
  return onPayee && rule.actions.some(a => a.op === 'set' && a.field === 'category');
}

export async function payeeHasCategoryRule(payeeId: string) {
  const rules = (await send('payees-get-rules', { id: payeeId })) as RuleEntity[];
  return rules.some(r => setsCategoryFor(r, payeeId));
}

export async function addCategoryRule({ payee, category }: Learned) {
  await send('rule-add', {
    stage: null,
    conditionsOp: 'and',
    conditions: [{ op: 'is', field: 'payee', value: payee, type: 'id' }],
    actions: [{ op: 'set', field: 'category', value: category, type: 'id' }],
  } as never);
}

/** Whether the payee has a charge other than the one just saved. */
export async function payeeSpentBefore(payeeId: string, except?: string) {
  const { data } = (await aqlQuery(
    q('transactions')
      .filter({ payee: payeeId, ...(except ? { id: { $ne: except } } : {}) })
      .select('id')
      .limit(1),
  )) as { data: unknown[] };
  return data.length > 0;
}
