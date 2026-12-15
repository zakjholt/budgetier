// Turns an Actual rule into one plain sentence, like
// "When the payee is Amazon, put it in Household."
import type { TFunction } from 'i18next';

import type { RuleActionEntity, RuleConditionEntity, RuleEntity } from '@actual-app/core/types/models';

export type Names = {
  payee: (id: string) => string | undefined;
  account: (id: string) => string | undefined;
  category: (id: string) => string | undefined;
  money: (amount: number) => string;
};

export type RuleKind = 'category' | 'payee' | 'other';

export function ruleKind(rule: Pick<RuleEntity, 'actions'>): RuleKind {
  if (rule.actions.some(a => a.op === 'set' && a.field === 'category')) return 'category';
  if (rule.actions.some(a => a.op === 'set' && a.field === 'payee')) return 'payee';
  return 'other';
}

export function isScheduleRule(rule: Pick<RuleEntity, 'actions'>) {
  return rule.actions.some(a => a.op === 'link-schedule');
}

function fieldName(field: string, t: TFunction) {
  switch (field) {
    case 'payee':
      return t('the payee');
    case 'imported_payee':
      return t('the bank’s payee name');
    case 'account':
      return t('the account');
    case 'category':
      return t('the category');
    case 'amount':
    case 'amount-inflow':
    case 'amount-outflow':
      return t('the amount');
    case 'date':
      return t('the date');
    case 'notes':
      return t('the notes');
    default:
      return field;
  }
}

function valueText(field: string, value: unknown, names: Names, t: TFunction): string {
  if (Array.isArray(value)) return value.map(v => valueText(field, v, names, t)).join(t(' or '));
  if (value && typeof value === 'object') {
    const v = value as { num1?: number; num2?: number; start?: string; frequency?: string };
    if (v.num1 != null && v.num2 != null) return t('{{from}} to {{to}}', { from: names.money(v.num1), to: names.money(v.num2) });
    if (v.start) return v.start;
    return JSON.stringify(value);
  }
  if (value == null || value === '') return t('nothing');
  const s = String(value);
  if (field === 'payee') return names.payee(s) ?? t('a removed payee');
  if (field === 'account') return names.account(s) ?? t('a removed account');
  if (field === 'category') return names.category(s) ?? t('a removed category');
  if (field.startsWith('amount') && typeof value === 'number') return names.money(Math.abs(value));
  return `“${s}”`;
}

function opText(op: string, t: TFunction) {
  switch (op) {
    case 'is':
      return t('is');
    case 'isNot':
      return t('isn’t');
    case 'oneOf':
      return t('is');
    case 'notOneOf':
      return t('isn’t');
    case 'contains':
      return t('has');
    case 'doesNotContain':
      return t('doesn’t have');
    case 'matches':
      return t('matches');
    case 'isapprox':
      return t('is about');
    case 'isbetween':
      return t('is between');
    case 'gt':
      return t('is over');
    case 'gte':
      return t('is at least');
    case 'lt':
      return t('is under');
    case 'lte':
      return t('is at most');
    default:
      return op;
  }
}

export function describeCondition(c: RuleConditionEntity, names: Names, t: TFunction) {
  return `${fieldName(c.field as string, t)} ${opText(c.op, t)} ${valueText(c.field as string, c.value, names, t)}`;
}

export function describeAction(a: RuleActionEntity, names: Names, t: TFunction) {
  if (a.op === 'set') {
    const field = a.field as string;
    if (field === 'category') return t('put it in {{name}}', { name: valueText(field, a.value, names, t) });
    if (field === 'payee') return t('call it {{name}}', { name: valueText(field, a.value, names, t) });
    if (field === 'cleared') return a.value ? t('mark it cleared') : t('mark it not cleared');
    return t('set {{field}} to {{value}}', { field: fieldName(field, t), value: valueText(field, a.value, names, t) });
  }
  if (a.op === 'link-schedule') return t('link it to a bill');
  if (a.op === 'prepend-notes') return t('start the notes with {{text}}', { text: valueText('notes', a.value, names, t) });
  if (a.op === 'append-notes') return t('end the notes with {{text}}', { text: valueText('notes', a.value, names, t) });
  if (a.op === 'delete-transaction') return t('delete it');
  return t('change it');
}

export function describeRule(rule: Pick<RuleEntity, 'conditions' | 'conditionsOp' | 'actions'>, names: Names, t: TFunction) {
  const joiner = rule.conditionsOp === 'or' ? t(' or ') : t(' and ');
  const when = rule.conditions.map(c => describeCondition(c, names, t)).join(joiner);
  const then = rule.actions.map(a => describeAction(a, names, t)).join(t(', and '));
  const sentence = when ? t('When {{when}}, {{then}}.', { when, then }) : t('Always {{then}}.', { then });
  return sentence;
}
