// Reads the open budget for charges that repeat and have no bill yet, and makes
// a bill from one. Used by the Bills screen's "Looks like a bill" card, the
// new-bill form and the assistant's bill finder, so all three agree.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { RuleConditionEntity, RuleEntity } from '@actual-app/core/types/models';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { withCategoryAction } from './bills';
import { addMonths, cadenceDate, findRecurring, LOOK_BACK_MONTHS, type Cadence, type Charge, type Recurring } from './recurring';

/** Payees the person said aren't bills, kept in the budget so every phone knows. */
export const NOT_BILLS_PREF = 'budgetier.notBills';

export function parseNotBills(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

async function readNotBills(): Promise<string[]> {
  const { data } = (await aqlQuery(q('preferences').filter({ id: NOT_BILLS_PREF }).select(['value']))) as { data: Array<{ value: string | null }> };
  return parseNotBills(data[0]?.value);
}

/** Adds a payee to the "not a bill" list, so the finder stops offering it. */
export async function markNotBill(payee: string) {
  const list = await readNotBills();
  if (list.includes(payee)) return;
  await send('preferences/save', { id: NOT_BILLS_PREF as never, value: JSON.stringify([...list, payee]) });
}

/** Payees with a bill that is still going. */
export async function billedPayees(): Promise<Set<string>> {
  const { data } = (await aqlQuery(q('schedules').filter({ completed: false }).select(['_payee']))) as { data: Array<{ _payee: string | null }> };
  return new Set(data.map(s => s._payee).filter((p): p is string => !!p));
}

/** Money out from the last 13 months that no bill paid: not transfers, on open accounts. */
export async function chargesSince(since: string): Promise<Charge[]> {
  const { data } = (await aqlQuery(
    q('transactions')
      .filter({
        date: { $gte: since },
        amount: { $lt: 0 },
        transfer_id: null,
        schedule: null,
        payee: { $ne: null },
        'account.closed': false,
        'payee.transfer_acct': null,
      })
      .options({ splits: 'none' })
      .limit(20000)
      .select(['id', 'date', 'amount', 'payee', 'account', 'category']),
  )) as { data: Charge[] };
  return data;
}

/** Charges that repeat and have no bill, surest first. */
export async function findBills(today = monthUtils.currentDay()): Promise<Recurring[]> {
  const [charges, billed, notBills] = await Promise.all([chargesSince(addMonths(today, -LOOK_BACK_MONTHS)), billedPayees(), readNotBills()]);
  return findRecurring(charges, today, new Set([...billed, ...notBills]));
}

/** The bill's rule, read fresh, for its conditions and actions. */
export async function ruleForBill(id: string): Promise<RuleEntity | null> {
  const { data } = (await aqlQuery(q('schedules').filter({ id }).select(['rule']))) as { data: Array<{ rule: string }> };
  if (!data[0]?.rule) return null;
  return ((await send('rule-get', { id: data[0].rule })) as RuleEntity | null) ?? null;
}

/** Sets which category the bill's payments go to, on the bill's rule. */
export async function setBillCategory(id: string, category: string | null) {
  const rule = await ruleForBill(id);
  if (!rule) return;
  const actions = withCategoryAction(rule.actions as Array<{ op: string; field?: string }>, category) as RuleEntity['actions'];
  if (JSON.stringify(actions) === JSON.stringify(rule.actions)) return;
  const result = (await send('rule-update', { ...rule, actions })) as { error?: unknown } | null;
  if (result && 'error' in result && result.error) throw new Error(String((result.error as { message?: string }).message ?? result.error));
}

export type NewBill = {
  payee: string;
  account: string;
  cadence: Cadence;
  /** Positive cents, paid out. */
  amount: number;
  approx: boolean;
  next: string;
  category: string | null;
  name?: string | null;
  /** Past charges to link to the bill, so its page shows them as paid. */
  charges?: string[];
};

/** Makes a bill that pays out, links its past charges, and returns its id. */
export async function createBill(bill: NewBill): Promise<string> {
  const conditions = [
    { op: 'is', field: 'payee', value: bill.payee },
    { op: 'is', field: 'account', value: bill.account },
    { op: bill.approx ? 'isapprox' : 'is', field: 'amount', value: -Math.abs(bill.amount) },
    { op: 'isapprox', field: 'date', value: cadenceDate(bill.cadence, bill.next) },
  ] as RuleConditionEntity[];
  const id = (await send('schedule/create', { schedule: { name: bill.name || null, posts_transaction: false }, conditions } as never)) as string;
  try {
    await setBillCategory(id, bill.category);
    if (bill.charges?.length) await send('transactions-batch-update', { updated: bill.charges.map(t => ({ id: t, schedule: id })) } as never);
  } catch (e) {
    await deleteBill(id, bill.charges ?? []);
    throw e;
  }
  return id;
}

/** Takes away a bill made by createBill, and unlinks the charges linked to it. */
export async function deleteBill(id: string, charges: string[]) {
  if (charges.length) await send('transactions-batch-update', { updated: charges.map(t => ({ id: t, schedule: null })) } as never);
  await send('schedule/delete', { id });
}
