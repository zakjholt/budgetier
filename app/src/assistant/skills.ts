// Skills: written procedures for the assistant's common budget jobs. The model
// sees a one-line list of them in its instructions, and reads a skill's steps
// with the use_skill tool when a request matches, so everyday questions stay
// small and cheap. A chip on the Ask sheet starts a skill directly, with its
// steps already in the instructions.
//
// Skills only read and propose: every change still goes to the Review screen.
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { monthValues, type BudgetType, type ScreenContext } from './tools';

export type SkillId = 'categorize' | 'cover-overspending' | 'spending-questions' | 'month-end';

export type Skill = {
  id: SkillId;
  /** The skill's name, shown on its chip and in the conversation. */
  name: string;
  /** One line for the model's list of skills: when to use it. */
  when: string;
  /** Screens whose Ask sheet offers the skill as a chip. */
  screens: Array<ScreenContext['kind']>;
  /** The chip's icon. */
  icon: 'tag' | 'transfer' | 'reports' | 'calendar';
  /** The procedure, for the model. */
  steps: string;
};

export const SKILLS: Skill[] = [
  {
    id: 'categorize',
    icon: 'tag',
    name: 'Categorize new transactions',
    when: 'Categorizing transactions that have no category, or checking ones that look miscategorized.',
    screens: ['account', 'budget', 'general'],
    steps: [
      '1. Call find_transactions with uncategorized true (add account_id when the person is on an account), limit 60.',
      '2. If there are none, say so in one sentence and stop.',
      '3. Call payee_history with the payee_id of every transaction found, in one call.',
      '4. Call list_rules to see which payees already have a category rule.',
      '5. For each payee: if most of its past transactions (at least 2 of 3, and at least 2 in all) went to one category, suggest that category with propose_categorize, grouping that payee’s transactions in one suggestion. Give the history as the reason, like “Costco Gas went to Gas 9 of the last 10 times”.',
      '6. A payee with no history or mixed history: suggest a category only when the payee’s name makes it plain (a grocery chain, a fuel station). Otherwise leave it, and list those payees in your answer so the person can do them.',
      '7. When a payee went to the same category every time, at least 3 times, and list_rules shows no category rule for it, also suggest a rule with propose_add_rule.',
      '8. Never categorize transfers or income as spending. Call list_categories when you need an id you don’t have.',
      '9. Answer with how many you suggested, how many you left and why, and that the suggestions are ready to review.',
    ].join('\n'),
  },
  {
    id: 'cover-overspending',
    icon: 'transfer',
    name: 'Cover overspending',
    when: 'Covering categories that are overspent this month by moving money from categories with money left.',
    screens: ['budget', 'category'],
    steps: [
      '1. Call get_budget_month for the month the person is looking at.',
      '2. Overspent categories are expense categories with a negative balance. If there are none, say so and stop.',
      '3. Call upcoming_bills with days set to the days left in the month, to see money that bills still need.',
      '4. Sources are expense categories with a positive balance. Take first from categories whose names suggest flexible spending; avoid categories that look like savings goals, emergency funds or bills still due this month, and never take more than a source’s balance minus what its unpaid bills need.',
      '5. In an envelope budget, money left to budget (to_budget above zero) can also cover overspending: suggest raising the overspent category’s budgeted amount with propose_set_budget, by at most to_budget.',
      '6. Otherwise suggest moves with propose_move_money, one per source and target, each leaving the source at zero or above. Cover the largest overspending first.',
      '7. If there isn’t enough to cover everything, cover what you can and say what is still short.',
      '8. Answer with what each move covers and that the moves are ready to review.',
    ].join('\n'),
  },
  {
    id: 'spending-questions',
    icon: 'reports',
    name: 'Answer spending questions',
    when: 'Questions about how much was spent, why spending changed, or where money went.',
    screens: ['budget', 'category', 'account', 'general'],
    steps: [
      '1. Work out the period. Default to the month the person is looking at; say which period you used.',
      '2. Call spending_by_category from five months before that period to its end, so you can compare with an average.',
      '3. For the categories that matter to the question, compare the period with the average of the earlier months.',
      '4. Where a category changed a lot, call find_transactions for that category and period to name the biggest payees behind it.',
      '5. Suggest nothing; this skill only answers.',
      '6. Answer in a few short lines: the total or the answer first, then the comparison with the average, then the payees behind the biggest change. Spending is negative in the data; say amounts as positive spending.',
    ].join('\n'),
  },
  {
    id: 'month-end',
    icon: 'calendar',
    name: 'Month-end wrap-up',
    when: 'Wrapping up a month: a short summary, then tidying what’s left.',
    screens: ['budget', 'general'],
    steps: [
      '1. Use the month the person is looking at; in the first days of a month with nothing else said, use the month before.',
      '2. Call get_budget_month for that month, and spending_by_category from three months before it to the month itself.',
      '3. Write a summary of three or four short lines: income, spending against the average of the earlier months, the categories that ran over, and money left to budget.',
      '4. Then tidy up, using the other skills’ steps: read them with use_skill. First categorize what is uncategorized in that month (skill categorize), then cover overspending (skill cover-overspending).',
      '5. If money is left to budget in an envelope budget after that, say how much, and ask whether to set it aside for next month rather than suggesting where it goes.',
      '6. End by saying the suggestions are ready to review, with a count.',
    ].join('\n'),
  },
];

export function skillById(id: string): Skill | undefined {
  return SKILLS.find(s => s.id === id);
}

/** The model's list of skills, one line each. */
export function skillIndex() {
  return SKILLS.map(s => `- ${s.id}: ${s.when}`).join('\n');
}

export function skillsFor(screen: ScreenContext): Skill[] {
  return SKILLS.filter(s => s.screens.includes(screen.kind));
}

// ---- Hints: what the app notices that a skill can help with ----

export type SkillHints = Partial<Record<SkillId, { count?: number }>>;

async function count(query: ReturnType<typeof q>) {
  const { data } = (await aqlQuery(query)) as { data: number };
  return Number(data) || 0;
}

/**
 * Looks at the open budget for jobs a skill can do: uncategorized
 * transactions, overspent categories, and the turn of the month. Runs only
 * local queries; nothing is sent anywhere.
 */
export async function skillHints(screen: ScreenContext, budgetType: BudgetType, today = monthUtils.currentDay()): Promise<SkillHints> {
  const hints: SkillHints = {};
  if (screen.kind === 'account' || screen.kind === 'budget' || screen.kind === 'general') {
    const filter: Record<string, unknown> = { category: null, transfer_id: null, 'account.offbudget': false, 'account.closed': false };
    if (screen.kind === 'account') filter.account = screen.accountId;
    const waiting = await count(q('transactions').filter(filter).options({ splits: 'inline' }).calculate({ $count: '$id' }));
    if (waiting >= (screen.kind === 'account' ? 1 : 5)) hints.categorize = { count: waiting };
  }
  if (screen.kind === 'budget' || screen.kind === 'category') {
    const month = screen.month;
    const [values, cats] = await Promise.all([
      monthValues(budgetType, month),
      aqlQuery(q('categories').filter({ hidden: false, is_income: false }).select(['id'])) as Promise<{ data: Array<{ id: string }> }>,
    ]);
    const over = cats.data.filter(c => (values.get(`leftover-${c.id}`) ?? 0) < 0).length;
    if (over > 0) hints['cover-overspending'] = { count: over };
  }
  if (screen.kind === 'budget' || screen.kind === 'general') {
    const day = Number(today.slice(8, 10));
    const last = Number(monthUtils.lastDayOfMonth(today).slice(8, 10));
    const viewing = screen.kind === 'budget' ? screen.month : monthUtils.currentMonth();
    const thisMonth = monthUtils.monthFromDate(today);
    const endOfThis = viewing === thisMonth && day > last - 3;
    const startOfNext = viewing === monthUtils.subMonths(thisMonth, 1) && day <= 3;
    if (endOfThis || startOfNext) hints['month-end'] = {};
  }
  return hints;
}
