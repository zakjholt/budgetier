// What the assistant's tools share: names for ids, the month's budget values,
// and small checks on the arguments a model sends.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import { integerToAmount, integerToCurrency } from '@actual-app/core/shared/util';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

export type BudgetType = 'envelope' | 'tracking';

// ---- Lookups ----

export type Lookups = {
  categories: Map<string, { id: string; name: string; group: string; isIncome: boolean; hidden: boolean }>;
  groups: Map<string, { id: string; name: string; isIncome: boolean; hidden: boolean }>;
  accounts: Map<string, { id: string; name: string; offbudget: boolean; closed: boolean }>;
  payees: Map<string, { id: string; name: string; transferAcct: string | null }>;
};

export async function rows<T>(query: ReturnType<typeof q>) {
  return ((await aqlQuery(query)) as { data: T[] }).data;
}

export async function lookups(): Promise<Lookups> {
  const [cats, groups, accounts, payees] = await Promise.all([
    rows<{ id: string; name: string; group: string; is_income: boolean; hidden: boolean }>(q('categories').select('*')),
    rows<{ id: string; name: string; is_income: boolean; hidden: boolean }>(q('category_groups').select('*')),
    rows<{ id: string; name: string; offbudget: boolean; closed: boolean }>(q('accounts').select('*')),
    rows<{ id: string; name: string; transfer_acct: string | null }>(q('payees').select('*')),
  ]);
  return {
    categories: new Map(cats.map(c => [c.id, { id: c.id, name: c.name, group: c.group, isIncome: !!c.is_income, hidden: !!c.hidden }])),
    groups: new Map(groups.map(g => [g.id, { id: g.id, name: g.name, isIncome: !!g.is_income, hidden: !!g.hidden }])),
    accounts: new Map(accounts.map(a => [a.id, { id: a.id, name: a.name, offbudget: !!a.offbudget, closed: !!a.closed }])),
    payees: new Map(payees.map(p => [p.id, { id: p.id, name: p.name, transferAcct: p.transfer_acct }])),
  };
}

export const money = (cents: number) => integerToAmount(cents);
export const formatMoney = (cents: number) => integerToCurrency(cents);

export const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
export const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
export const isMonth = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}$/.test(v);
export const isDate = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const monthName = (month: string) => monthUtils.format(month, 'MMMM yyyy');

let counter = 0;
export const newId = () => `p${Date.now().toString(36)}${(counter++).toString(36)}`;

// ---- Budget values ----

export type MonthValues = Map<string, number>;

export async function monthValues(budgetType: BudgetType, month: string): Promise<MonthValues> {
  const handler = budgetType === 'tracking' ? 'tracking-budget-month' : 'envelope-budget-month';
  const cells = (await send(handler, { month })) as Array<{ name: string; value: number | string }>;
  const values = new Map<string, number>();
  for (const cell of cells) values.set(cell.name.slice(cell.name.indexOf('!') + 1), Number(cell.value) || 0);
  return values;
}

export const reasonProp = { reason: { type: 'string', description: 'One short sentence the person sees, saying why.' } };
