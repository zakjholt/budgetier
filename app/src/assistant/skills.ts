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

import { filterOpenReceipts } from '../receipts/match';
import { findBills } from '../screens/bills/findBills';
import { loadLinks, loadState } from '../receipts/store';

import { monthValues, type BudgetType, type ScreenContext } from './tools';

export type SkillId =
  | 'categorize'
  | 'cover-overspending'
  | 'spending-questions'
  | 'month-end'
  | 'match-receipts'
  | 'find-bills'
  | 'bill-checkup'
  | 'fill-from-goals'
  | 'tune-goals'
  | 'rules-from-patterns'
  | 'unusual-charges';

export type Skill = {
  id: SkillId;
  /** The skill's name, shown on its chip and in the conversation. */
  name: string;
  /** One line for the model's list of skills: when to use it. */
  when: string;
  /** Screens whose Ask sheet offers the skill as a chip. */
  screens: Array<ScreenContext['kind']>;
  /** The chip's icon. */
  icon: 'tag' | 'transfer' | 'reports' | 'calendar' | 'receipt' | 'repeat' | 'bell' | 'target' | 'sliders' | 'rules' | 'alert';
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
  {
    id: 'match-receipts',
    icon: 'receipt',
    name: 'Match unmatched receipts',
    when: 'Matching receipts that didn’t match automatically, or hiding emails that aren’t real charges.',
    screens: ['receipts', 'general'],
    steps: [
      '1. Call list_unmatched_receipts to see the waiting receipts and the unlinked transactions near each.',
      '2. If there are none, say so in one sentence and stop.',
      '3. For each receipt, look at its merchant, domain, date, amount, subject, same_amount_linked and candidate_transactions. Call read_receipt_email when the subject isn’t enough to tell whether it’s a real charge (a free trial, a store-credit refund, a payment authorization, or a payment processor hiding the store). Use find_transactions if you need to look through a wider range of dates.',
      '4. Suggest linking with propose_link_receipt when the evidence is clear: an unlinked charge of the exact amount under another bank name (a parent company, a payment processor or a shortened name), a set of charges that add up to the receipt’s total (a split shipment or charge), or installments of a quarter of the total on PayPal Pay in 4. Put every matching transaction id in transaction_ids.',
      '5. Suggest hiding with propose_hide_receipt when the email will never have a transaction of its own: a duplicate email for a purchase that is already linked, a refund to store credit or a gift balance, a $0 trial, a payment authorization, or a follow-up or review notice.',
      '6. If a receipt looks real but no matching transaction has posted yet (a very recent purchase, or a card that isn’t in this budget), leave it alone and list it briefly in your answer.',
      '7. Answer with how many you suggested linking, how many hiding, and how many you left waiting and why, and say the suggestions are ready to review.',
    ].join('\n'),
  },
  {
    id: 'find-bills',
    icon: 'repeat',
    name: 'Find bills',
    when: 'Finding charges that repeat (subscriptions, rent, insurance, utilities) and turning them into bills.',
    screens: ['bills', 'general'],
    steps: [
      '1. Call find_recurring_charges.',
      '2. If there are none, say so in one sentence and stop.',
      '3. Suggest a bill with propose_add_bill for each charge that is plainly a bill: a subscription, rent, a loan or insurance payment, a utility, a phone or internet plan, a membership. Pass its payee_id, account_id, every, amount, about, next_date and category_id as found. Give the pattern as the reason, like “$15.49 on the 12th for the last 11 months”.',
      '4. Leave out charges that repeat but aren’t bills, like a weekly coffee or a grocery shop, and ones with confidence below 0.5 unless the payee’s name makes it plain. List the ones you left in a line so the person can add them on the Bills screen.',
      '5. For a charge with a price_change, use the new amount and say it went up (or down) in the reason. For one with a range, set about to true and say the range in the reason.',
      '6. Suggest at most 12 bills at a time, surest first.',
      '7. Answer with how many bills you suggested and that they are ready to review.',
    ].join('\n'),
  },
  {
    id: 'bill-checkup',
    icon: 'bell',
    name: 'Check my bills',
    when: 'Checking bills for price changes, bills that have stopped, or bills paid from another account.',
    screens: ['bills'],
    steps: [
      '1. Call check_bills.',
      '2. If no bill has a flag, say the bills look right in one sentence and stop.',
      '3. For a bill with price_changed, suggest the latest payment’s amount with propose_change_bill_amount, and say the old and new price in the reason.',
      '4. For a bill with looks_stopped or never_paid, suggest ending it with propose_end_bill, saying when it was last paid. Don’t end bills that come once a year or less unless they are more than 14 months since the last payment.',
      '5. For a bill with paid_elsewhere, suggest nothing; say which account its payments now come from, so the person can change it on the bill’s page.',
      '6. Answer with what you found in a short list and that the suggestions are ready to review.',
    ].join('\n'),
  },
  {
    id: 'fill-from-goals',
    icon: 'target',
    name: 'Fill from goals',
    when: 'Budgeting a month from the categories’ goals, and saying which goals come up short.',
    screens: ['budget'],
    steps: [
      '1. Use the month the person is looking at, else this month.',
      '2. Call preview_fill_from_goals for that month.',
      '3. If no category has a goal, say so and that goals are set on the Goals screen, and stop. If nothing would change, say the month already matches the goals and stop.',
      '4. Suggest the fill with propose_fill_from_goals for that month.',
      '5. Answer in a few short lines: how much the fill budgets, how much is left to budget after it (envelope budgets), and each category that comes up short with how much and the likely reason (not enough money left to budget, or a lower priority goal). If categories with goals are already_budgeted, say they were left as they are; propose_set_budget can change one if the person asks.',
      '6. End by saying the fill is ready to review.',
    ].join('\n'),
  },
  {
    id: 'tune-goals',
    icon: 'sliders',
    name: 'Tune my goals',
    when: 'Checking whether goals fit real spending, and suggesting higher or lower goal amounts.',
    screens: ['budget', 'category'],
    steps: [
      '1. Use the month the person is looking at, else this month. On a category, look only at that category.',
      '2. Call goals_vs_spending for that month.',
      '3. If no category has a goal, say so and stop.',
      '4. For each goal with can_change true, compare its amount with the spending: when the average of the last six months is more than 15% above the goal and at least four of the months went over, suggest raising it toward the average with propose_change_goal; when every month was well under (the highest month at least 25% below the goal), suggest lowering it toward the highest month. Round to a whole amount.',
      '5. Don’t change goals for savings, emergency funds or bills (schedule goals); spending there isn’t the point.',
      '6. Answer with a short list of goals that look too low or too high, with the numbers, and that the suggestions are ready to review.',
    ].join('\n'),
  },
  {
    id: 'rules-from-patterns',
    icon: 'rules',
    name: 'Suggest rules',
    when: 'Suggesting rules for payees always filed the same way, and combining one shop’s several bank names.',
    screens: ['account', 'general'],
    steps: [
      '1. Call rule_ideas.',
      '2. If both lists are empty, say there is nothing to suggest and stop.',
      '3. For each payee in always_same_category, suggest a rule with propose_add_rule, with how many times it was filed there as the reason. Leave out payees whose name is a person or a transfer, and categories that change by purchase (a big-box store).',
      '4. For each group in same_shop_names that is plainly one shop (the same shop with store numbers or a card processor added), suggest combining with propose_combine_payees, keeping the payee with the clearest name, usually the busiest. Leave groups that could be different shops, like two people with the same first name.',
      '5. Answer with how many rules and combines you suggested and that they are ready to review.',
    ].join('\n'),
  },
  {
    id: 'unusual-charges',
    icon: 'alert',
    name: 'Spot unusual charges',
    when: 'Looking for double charges, charges much bigger than usual, and new subscriptions.',
    screens: ['account', 'general'],
    steps: [
      '1. Call unusual_charges with days 60, unless the person asks about another period.',
      '2. Suggest nothing; this skill only answers.',
      '3. If nothing is found, say so in one sentence.',
      '4. Otherwise answer with a short list in three parts, leaving out empty parts: likely double charges (payee, amount, both dates), charges bigger than usual (payee, amount and the usual), and new charges that repeat. Say a double may be two real purchases, and that the bank or shop can tell.',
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
 * transactions, overspent categories, the turn of the month and receipts
 * waiting for a transaction. Runs only local queries; nothing is sent
 * anywhere.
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
  if (screen.kind === 'bills') {
    try {
      const found = await findBills(today);
      if (found.length) hints['find-bills'] = { count: found.length };
    } catch {
      // The finder couldn't read the budget: no hint.
    }
  }
  if (screen.kind === 'receipts' || screen.kind === 'general') {
    try {
      const state = loadState();
      if (state.receipts.length) {
        const { links, dismissed } = await loadLinks();
        const open = filterOpenReceipts(state.receipts, links.values(), dismissed, new Set(state.hidden));
        if (open.length > 0) hints['match-receipts'] = { count: open.length };
      }
    } catch {
      // No receipts to look at (storage or notes unavailable): no hint.
    }
  }
  return hints;
}
