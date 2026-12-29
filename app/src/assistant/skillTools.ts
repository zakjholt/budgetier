// The tools behind the bill, goal and pattern skills. Like the others, the
// read tools only look and the propose tools only queue a suggestion for the
// Review screen; apply.ts makes the change, and Undo takes it back.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import { amountToInteger } from '@actual-app/core/shared/util';
import type { CategoryEntity } from '@actual-app/core/types/models';

import type { Cell } from '../changes/model';
import { formatGoalLine, noteGoals, type GoalForm } from '../goals/goalLines';
import { goalsFromAutomations, latestGoalsNote } from '../goals/goalStore';
import { projectGoals } from '../goals/useGoalPlan';
import { amountRange, approxThreshold, billAmount, everyOf, monthsBetween } from '../screens/bills/bills';
import { billedPayees, findBills } from '../screens/bills/findBills';
import { addDays, addMonths, CADENCES, daysBetween, type Cadence } from '../screens/bills/recurring';

import { findDoubles, findOutliers, payeeFamilies, payeeKey, steadyPayees, type Tx } from './patterns';
import { formatMoney, isDate, isMonth, lookups, money, monthName, monthValues, newId, num, reasonProp, rows, str } from './toolkit';
import type { Proposal, ToolSpec } from './tools';

const CADENCE_WORDS: Record<Cadence, string> = { weekly: 'weekly', biweekly: 'every 2 weeks', monthly: 'monthly', quarterly: 'every 3 months', yearly: 'yearly' };
const day = (d: string) => monthUtils.format(d, 'MMM d');

// ---- Shared reads ----

type BillRow = { id: string; name: string | null; next_date: string | null; completed: boolean; _payee: string | null; _account: string | null; _amount: unknown; _amountOp: string | null; _date: unknown };

async function openBills(): Promise<BillRow[]> {
  return rows<BillRow>(q('schedules').filter({ completed: false }).select(['id', 'name', 'next_date', 'completed', '_payee', '_account', '_amount', '_amountOp', '_date']));
}

/** Money out on open accounts, not transfers, from `since` to today. */
async function spending(since: string, extra: Record<string, unknown> = {}): Promise<Tx[]> {
  return rows<Tx>(
    q('transactions')
      .filter({ date: { $gte: since }, amount: { $lt: 0 }, transfer_id: null, 'account.closed': false, 'payee.transfer_acct': null, ...extra })
      .options({ splits: 'none' })
      .limit(20000)
      .select(['id', 'date', 'amount', 'payee', 'account', 'category']),
  );
}

/** Payees that already have a rule setting their category. */
async function payeesWithCategoryRule(): Promise<Set<string>> {
  const rules = (await send('rules-get')) as Array<{ conditions: Array<{ field: string; op: string; value: unknown }>; actions: Array<{ field?: string; op: string }> }>;
  const out = new Set<string>();
  for (const r of rules) {
    if (r.actions.some(a => a.op === 'link-schedule') || !r.actions.some(a => a.op === 'set' && a.field === 'category')) continue;
    for (const c of r.conditions) {
      if (c.field !== 'payee') continue;
      if (c.op === 'is' && typeof c.value === 'string') out.add(c.value);
      if (c.op === 'oneOf' && Array.isArray(c.value)) for (const v of c.value) if (typeof v === 'string') out.add(v);
    }
  }
  return out;
}

/** Days between a bill's payments, roughly. */
function cycleDays(date: unknown): number | null {
  const months = monthsBetween(date);
  return months == null ? null : Math.round(months * 30.44);
}

/** What filling `month` from goals would set, by Actual's own engine, without changing anything. */
async function previewFill(month: string): Promise<Cell[]> {
  const { changes } = (await send('budgetier/preview' as never, { name: 'budget/apply-goal-template', args: { month } } as never)) as { changes: Cell[] };
  return changes ?? [];
}

const budgetCells = (cells: Cell[]) => cells.filter(c => c.column === 'amount' && c.category && (c.dataset === 'zero_budgets' || c.dataset === 'reflect_budgets'));

async function goalCategoryRows(): Promise<CategoryEntity[]> {
  const cats = await rows<CategoryEntity & { goal_def?: string | null }>(q('categories').filter({ hidden: false, is_income: false }).select('*'));
  return cats.filter(c => !!c.goal_def);
}

/** Goal kinds whose amount a skill may change: a monthly amount, "up to" and "by a date". */
const EDITABLE: ReadonlyArray<GoalForm['kind']> = ['monthly', 'upTo', 'by'];

// ---- Read tools ----

const readTools: ToolSpec[] = [
  {
    name: 'find_recurring_charges',
    description:
      'Charges from the last 13 months that repeat on a steady pattern (weekly to yearly) and have no bill yet, surest first. Each has its payee, account, how often, the usual amount, whether it moves, the next date and the category most of them went to. Payees the person marked as not a bill are left out.',
    parameters: { type: 'object', properties: {} },
    label: () => 'Looked for charges that repeat',
    async run() {
      const [found, look] = await Promise.all([findBills(), lookups()]);
      return {
        count: found.length,
        charges: found.slice(0, 25).map(r => ({
          payee_id: r.payee,
          payee: look.payees.get(r.payee)?.name ?? null,
          account_id: r.account,
          account: look.accounts.get(r.account)?.name ?? null,
          every: r.cadence,
          amount: money(r.amount),
          about: r.approx,
          range: r.range ? { low: money(r.range.low), high: money(r.range.high) } : null,
          price_change: r.priceChange ? { from: money(r.priceChange.from), to: money(r.priceChange.to) } : null,
          next_date: r.next,
          last_date: r.last,
          times: r.charges.length,
          category_id: r.category,
          category: r.category ? (look.categories.get(r.category)?.name ?? null) : null,
          confidence: r.confidence,
        })),
      };
    },
  },
  {
    name: 'check_bills',
    description:
      'Every bill that is still going, with its amount, how often, next date and its latest payments (linked to it, or from its payee on any account). Flags: price_changed (the latest two payments are outside what the bill expects), looks_stopped (no payment for more than two cycles), paid_elsewhere (recent payments come from another account), never_paid.',
    parameters: { type: 'object', properties: {} },
    label: () => 'Checked your bills',
    async run() {
      const today = monthUtils.currentDay();
      const since = addMonths(today, -13);
      const [bills, look] = await Promise.all([openBills(), lookups()]);
      const live = bills.filter(b => !b._account || !look.accounts.get(b._account)?.closed);
      if (!live.length) return { count: 0, bills: [] };
      const ids = live.map(b => b.id);
      const payees = [...new Set(live.map(b => b._payee).filter((p): p is string => !!p))];
      const [linked, loose] = await Promise.all([
        rows<Tx & { schedule: string }>(
          q('transactions').filter({ schedule: { $oneof: ids }, date: { $gte: since } }).options({ splits: 'none' }).orderBy({ date: 'desc' }).select(['id', 'date', 'amount', 'payee', 'account', 'category', 'schedule']),
        ),
        payees.length ? spending(since, { payee: { $oneof: payees }, schedule: null }) : Promise.resolve([] as Tx[]),
      ]);
      return {
        count: live.length,
        bills: live.map(b => {
          const every = everyOf(b._date);
          const cycle = cycleDays(b._date);
          const own = linked.filter(t => t.schedule === b.id);
          const ownIds = new Set(own.map(t => t.id));
          const other = loose.filter(t => t.payee === b._payee);
          const payments = [...own, ...other].sort((x, y) => (x.date < y.date ? 1 : -1));
          const range = amountRange(b._amount, b._amountOp);
          const outside = (t: Tx) => -t.amount < range.low || -t.amount > range.high;
          const [p1, p2] = payments;
          const priceChanged = !!p1 && !!p2 && outside(p1) && outside(p2) && Math.abs(p1.amount - p2.amount) <= approxThreshold(p1.amount);
          const lastPaid = payments[0]?.date ?? null;
          const looksStopped = every !== 'once' && !!cycle && !!lastPaid && daysBetween(lastPaid, today) > cycle * 2 + 10;
          const neverPaid = !payments.length && !!b.next_date && !!cycle && daysBetween(b.next_date, today) > cycle;
          const recent = payments.filter(t => daysBetween(t.date, today) <= 120);
          const paidElsewhere = !!b._account && recent.length > 0 && recent.every(t => t.account !== b._account);
          return {
            bill_id: b.id,
            name: b.name || (b._payee ? look.payees.get(b._payee)?.name : null) || 'Unnamed',
            payee: b._payee ? (look.payees.get(b._payee)?.name ?? null) : null,
            account: b._account ? (look.accounts.get(b._account)?.name ?? null) : null,
            every,
            amount: money(billAmount(b._amount)),
            about: b._amountOp === 'isapprox',
            next_date: b.next_date,
            flags: { price_changed: priceChanged, looks_stopped: looksStopped, paid_elsewhere: paidElsewhere, never_paid: neverPaid },
            latest_payments: payments.slice(0, 4).map(t => ({ date: t.date, amount: money(-t.amount), account: look.accounts.get(t.account)?.name ?? null, linked: ownIds.has(t.id) })),
          };
        }),
      };
    },
  },
  {
    name: 'preview_fill_from_goals',
    description:
      'What filling one month from the categories’ goals would budget, by the budget’s own goal engine, without changing anything: per category the amount now, the amount after and what its goals ask for, plus categories whose goals get less than they ask for (short) and the money left to budget before and after. Like the budget’s own Fill, it leaves categories that already have money budgeted as they are (already_budgeted).',
    parameters: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM. Defaults to this month.' } } },
    label: args => `Worked out filling ${monthName(isMonth(str(args.month)) ? str(args.month)! : monthUtils.currentMonth())} from goals`,
    async run(args, ctx) {
      const month = isMonth(str(args.month)) ? str(args.month)! : monthUtils.currentMonth();
      const cats = await goalCategoryRows();
      if (!cats.length) return { month, error: 'No category has a goal yet.' };
      const [cells, projection, values, look] = await Promise.all([previewFill(month), projectGoals(month, cats), monthValues(ctx.budgetType, month), lookups()]);
      const after = new Map(budgetCells(cells).map(c => [c.category!, Number(c.after) || 0]));
      const categories = cats.map(c => {
        const asks = (projection.byCategory.get(c.id) ?? []).reduce((s, a) => s + a, 0);
        const now = values.get(`budget-${c.id}`) ?? 0;
        const then = after.get(c.id) ?? now;
        // Filling leaves a category that already has money budgeted as it is.
        const already = now !== 0 && then === now;
        return { id: c.id, name: look.categories.get(c.id)?.name ?? c.name, now: money(now), after: money(then), goals_ask: money(asks), short: already ? 0 : money(Math.max(0, asks - then)), already_budgeted: already };
      });
      const change = categories.reduce((s, c) => s + amountToInteger(c.after) - amountToInteger(c.now), 0);
      const toBudget = values.get('to-budget') ?? 0;
      return {
        month,
        changes: categories.filter(c => c.now !== c.after).length,
        categories,
        short: categories.filter(c => c.short > 0).map(c => ({ name: c.name, short: c.short })),
        to_budget_before: ctx.budgetType === 'envelope' ? money(toBudget) : undefined,
        to_budget_after: ctx.budgetType === 'envelope' ? money(toBudget - change) : undefined,
      };
    },
  },
  {
    name: 'goals_vs_spending',
    description:
      'For each category with a goal: its goal lines (with goal_index for propose_change_goal and whether the amount can be changed), what the goals ask for in the month, and what was spent in each of the six months before it, with the average and the highest month. Spending is given as a positive number.',
    parameters: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM. Defaults to this month.' } } },
    label: () => 'Compared goals with spending',
    async run(args) {
      const month = isMonth(str(args.month)) ? str(args.month)! : monthUtils.currentMonth();
      const cats = await goalCategoryRows();
      if (!cats.length) return { month, error: 'No category has a goal yet.' };
      const first = monthUtils.subMonths(month, 6);
      const last = monthUtils.subMonths(month, 1);
      const months = monthUtils.rangeInclusive(first, last);
      const [projection, txs] = await Promise.all([
        projectGoals(month, cats),
        rows<{ date: string; amount: number; category: string }>(
          q('transactions')
            .filter({ category: { $oneof: cats.map(c => c.id) }, date: { $gte: monthUtils.firstDayOfMonth(first), $lte: monthUtils.lastDayOfMonth(last) } })
            .options({ splits: 'inline' })
            .limit(20000)
            .select(['date', 'amount', 'category']),
        ),
      ]);
      return {
        month,
        months,
        categories: cats.map(c => {
          const spent = months.map(m => -txs.filter(t => t.category === c.id && t.date.startsWith(m)).reduce((s, t) => s + t.amount, 0));
          const goals = noteGoals(projection.notes.get(c.id) ?? '');
          return {
            category_id: c.id,
            name: c.name,
            goals: goals.map(g => ({ goal_index: g.index, line: g.line, kind: g.form.kind, amount: 'amount' in g.form ? g.form.amount : null, can_change: EDITABLE.includes(g.form.kind) })),
            goals_ask: money((projection.byCategory.get(c.id) ?? []).reduce((s, a) => s + a, 0)),
            spent_by_month: spent.map(money),
            average: money(Math.round(spent.reduce((s, v) => s + v, 0) / months.length)),
            highest: money(Math.max(0, ...spent)),
          };
        }),
      };
    },
  },
  {
    name: 'rule_ideas',
    description:
      'Ideas for rules from the last 12 months: payees filed in the same category every time (at least 3 times) with no category rule yet, and groups of payees that look like one shop under several bank names (store numbers, card processors), busiest first, for propose_add_rule and propose_combine_payees.',
    parameters: { type: 'object', properties: {} },
    label: () => 'Looked for rules to suggest',
    async run() {
      const today = monthUtils.currentDay();
      const [txs, withRule, look] = await Promise.all([
        rows<Tx>(
          q('transactions')
            .filter({ date: { $gte: addMonths(today, -12) }, transfer_id: null, payee: { $ne: null }, 'payee.transfer_acct': null })
            .options({ splits: 'inline' })
            .limit(20000)
            .select(['id', 'date', 'amount', 'payee', 'account', 'category']),
        ),
        payeesWithCategoryRule(),
        lookups(),
      ]);
      const counts = new Map<string, number>();
      for (const t of txs) if (t.payee) counts.set(t.payee, (counts.get(t.payee) ?? 0) + 1);
      const steady = steadyPayees(txs, withRule).slice(0, 30);
      const families = payeeFamilies([...counts].map(([id, count]) => ({ id, name: look.payees.get(id)?.name ?? '', count }))).slice(0, 15);
      return {
        always_same_category: steady.map(s => ({
          payee_id: s.payee,
          payee: look.payees.get(s.payee)?.name ?? null,
          category_id: s.category,
          category: look.categories.get(s.category)?.name ?? null,
          times: s.count,
        })),
        same_shop_names: families.map(f => ({ shared_name: f.key, payees: f.payees.map(p => ({ payee_id: p.id, payee: p.name, times: p.count })) })),
      };
    },
  },
  {
    name: 'unusual_charges',
    description:
      'Charges in the last days that may need a look: likely double charges (same payee, amount and account within 3 days), charges at least 2.5 times the payee’s usual, and charges that started repeating in the last 4 months.',
    parameters: { type: 'object', properties: { days: { type: 'number', description: 'How far back, default 60, at most 120' } } },
    label: args => `Looked for unusual charges in the last ${Math.min(Math.max(Math.round(num(args.days) ?? 60), 7), 120)} days`,
    async run(args) {
      const days = Math.min(Math.max(Math.round(num(args.days) ?? 60), 7), 120);
      const today = monthUtils.currentDay();
      const start = addDays(today, -days);
      const [history, found, look] = await Promise.all([spending(addMonths(today, -13)), findBills(today), lookups()]);
      const recent = history.filter(t => t.date >= start);
      const name = (id: string | null) => (id ? (look.payees.get(id)?.name ?? null) : null);
      return {
        since: start,
        doubles: findDoubles(recent).slice(0, 15).map(d => ({ transaction_ids: d.ids, payee: name(d.payee), amount: money(d.amount), dates: d.dates })),
        bigger_than_usual: findOutliers(recent, history).slice(0, 15).map(o => ({ transaction_id: o.id, payee: name(o.payee), amount: money(o.amount), usual: money(o.usual), date: o.date })),
        new_repeating: found
          .filter(r => daysBetween(r.charges[r.charges.length - 1].date, today) <= 125)
          .slice(0, 10)
          .map(r => ({ payee: name(r.payee), amount: money(r.amount), every: r.cadence, first_date: r.charges[r.charges.length - 1].date })),
      };
    },
  },
];

// ---- Propose tools ----

const proposeTools: ToolSpec[] = [
  {
    name: 'propose_add_bill',
    description:
      'Suggest a new bill for a charge that repeats, usually one from find_recurring_charges. The past charges found for it are linked so its page shows them as paid. Nothing changes until the person approves it on the Review screen.',
    parameters: {
      type: 'object',
      properties: {
        payee_id: { type: 'string' },
        account_id: { type: 'string' },
        every: { type: 'string', enum: CADENCES },
        amount: { type: 'number', description: 'Positive: what each payment is' },
        about: { type: 'boolean', description: 'True when the amount moves a little, so charges within 7.5% count' },
        next_date: { type: 'string', description: 'YYYY-MM-DD' },
        category_id: { type: 'string', description: 'Where its payments are filed' },
        name: { type: 'string', description: 'Optional; the payee’s name is used when left out' },
        ...reasonProp,
      },
      required: ['payee_id', 'account_id', 'every', 'amount', 'next_date'],
    },
    label: () => 'Suggested a bill',
    async run(args, ctx) {
      const look = await lookups();
      const payee = look.payees.get(str(args.payee_id) ?? '');
      const account = look.accounts.get(str(args.account_id) ?? '');
      const every = str(args.every) as Cadence | undefined;
      const amount = num(args.amount);
      const next = str(args.next_date);
      const categoryId = str(args.category_id);
      const category = categoryId ? look.categories.get(categoryId) : undefined;
      if (!payee || payee.transferAcct) return { error: 'Unknown payee_id (transfers can’t be bills).' };
      if (!account || account.closed) return { error: 'Unknown or closed account_id.' };
      if (!every || !CADENCES.includes(every)) return { error: `every must be one of ${CADENCES.join(', ')}.` };
      if (amount === undefined || amount <= 0 || amount > 1e9) return { error: 'amount must be positive.' };
      if (!isDate(next) || next < addDays(monthUtils.currentDay(), -2)) return { error: 'next_date must be YYYY-MM-DD, from today on.' };
      if (categoryId && (!category || category.isIncome)) return { error: 'Unknown category_id.' };
      if ((await billedPayees()).has(payee.id)) return { error: 'That payee already has a bill. Use check_bills to change it.' };
      if (ctx.proposals.some(p => p.kind === 'add-bill' && p.bill.payee === payee.id)) return { error: 'A bill for that payee is already suggested.' };
      const cents = amountToInteger(amount);
      const found = (await findBills()).find(r => r.payee === payee.id && r.account === account.id);
      const charges = found ? found.charges.map(c => c.id) : [];
      const proposal: Proposal = {
        id: newId(),
        kind: 'add-bill',
        bill: { payee: payee.id, account: account.id, cadence: every, amount: cents, approx: args.about === true, next, category: category?.id ?? null, name: str(args.name) ?? null, charges },
        title: `New bill: ${str(args.name) ?? payee.name}, ${args.about === true ? 'about ' : ''}${formatMoney(cents)} ${CADENCE_WORDS[every]}`,
        detail: [`Next ${day(next)}`, account.name, category?.name, charges.length ? `${charges.length} past charges linked` : null].filter(Boolean).join(' · '),
        reason: str(args.reason) ?? '',
      };
      ctx.addProposal(proposal);
      return { ok: true, proposal_id: proposal.id, shown_to_person: proposal.title };
    },
  },
  {
    name: 'propose_change_bill_amount',
    description: 'Suggest a new amount for a bill whose price changed (from check_bills). Nothing changes until approved.',
    parameters: {
      type: 'object',
      properties: { bill_id: { type: 'string' }, amount: { type: 'number', description: 'Positive' }, about: { type: 'boolean' }, ...reasonProp },
      required: ['bill_id', 'amount'],
    },
    label: () => 'Suggested a new bill amount',
    async run(args, ctx) {
      const [bills, look] = await Promise.all([openBills(), lookups()]);
      const bill = bills.find(b => b.id === str(args.bill_id));
      if (!bill) return { error: 'Unknown bill_id. Use check_bills.' };
      if (typeof bill._amount !== 'number') return { error: 'That bill’s amount is a range; it is changed on its own page.' };
      const amount = num(args.amount);
      if (amount === undefined || amount <= 0 || amount > 1e9) return { error: 'amount must be positive.' };
      const cents = amountToInteger(amount);
      const approx = typeof args.about === 'boolean' ? args.about : bill._amountOp === 'isapprox';
      const name = bill.name || (bill._payee ? look.payees.get(bill._payee)?.name : null) || 'Bill';
      const proposal: Proposal = {
        id: newId(),
        kind: 'bill-amount',
        billId: bill.id,
        amount: cents,
        approx,
        title: `Change ${name} to ${approx ? 'about ' : ''}${formatMoney(cents)}`,
        detail: `${formatMoney(billAmount(bill._amount))} → ${formatMoney(cents)}`,
        reason: str(args.reason) ?? '',
      };
      ctx.addProposal(proposal);
      return { ok: true, proposal_id: proposal.id, shown_to_person: proposal.title };
    },
  },
  {
    name: 'propose_end_bill',
    description: 'Suggest ending a bill that has stopped (a cancelled subscription). It moves to Ended and can be taken back. Nothing changes until approved.',
    parameters: { type: 'object', properties: { bill_id: { type: 'string' }, ...reasonProp }, required: ['bill_id'] },
    label: () => 'Suggested ending a bill',
    async run(args, ctx) {
      const [bills, look] = await Promise.all([openBills(), lookups()]);
      const bill = bills.find(b => b.id === str(args.bill_id));
      if (!bill) return { error: 'Unknown bill_id. Use check_bills.' };
      const name = bill.name || (bill._payee ? look.payees.get(bill._payee)?.name : null) || 'Bill';
      const proposal: Proposal = {
        id: newId(),
        kind: 'end-bill',
        billId: bill.id,
        title: `End ${name}`,
        detail: `${formatMoney(billAmount(bill._amount))}${bill.next_date ? ` · was next due ${day(bill.next_date)}` : ''}`,
        reason: str(args.reason) ?? '',
      };
      ctx.addProposal(proposal);
      return { ok: true, proposal_id: proposal.id, shown_to_person: proposal.title };
    },
  },
  {
    name: 'propose_fill_from_goals',
    description: 'Suggest filling one month’s budget from the goals, exactly as preview_fill_from_goals worked out. Nothing changes until approved.',
    parameters: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM' }, ...reasonProp }, required: ['month'] },
    label: () => 'Suggested filling from goals',
    async run(args, ctx) {
      const month = str(args.month);
      if (!isMonth(month)) return { error: 'month must be YYYY-MM.' };
      if (ctx.proposals.some(p => p.kind === 'fill-goals' && p.month === month)) return { error: 'Filling that month is already suggested.' };
      const changed = budgetCells(await previewFill(month)).filter(c => c.before !== c.after);
      if (!changed.length) return { error: 'The goals wouldn’t change anything in that month.' };
      const total = changed.reduce((s, c) => s + (Number(c.after) || 0) - (Number(c.before) || 0), 0);
      const proposal: Proposal = {
        id: newId(),
        kind: 'fill-goals',
        month,
        title: `Fill ${monthUtils.format(month, 'MMMM')} from your goals`,
        detail: `${changed.length} ${changed.length === 1 ? 'category' : 'categories'} · ${total >= 0 ? '+' : ''}${formatMoney(total)} budgeted`,
        reason: str(args.reason) ?? '',
      };
      ctx.addProposal(proposal);
      return { ok: true, proposal_id: proposal.id, shown_to_person: proposal.title };
    },
  },
  {
    name: 'propose_change_goal',
    description:
      'Suggest a new amount for one goal line of a category, by its goal_index from goals_vs_spending. Only monthly, "up to" and "by a date" goals can be changed. Nothing changes until approved.',
    parameters: {
      type: 'object',
      properties: { category_id: { type: 'string' }, goal_index: { type: 'number' }, amount: { type: 'number', description: 'The goal’s new amount' }, ...reasonProp },
      required: ['category_id', 'goal_index', 'amount'],
    },
    label: () => 'Suggested a goal change',
    async run(args, ctx) {
      const [cats] = await Promise.all([goalCategoryRows()]);
      const category = cats.find(c => c.id === str(args.category_id));
      if (!category) return { error: 'Unknown category_id, or it has no goal.' };
      const note = await latestGoalsNote(category.id, goalsFromAutomations(category as never));
      const index = num(args.goal_index);
      const goal = noteGoals(note).find(g => g.index === index);
      if (!goal) return { error: 'Unknown goal_index. Use goals_vs_spending.' };
      if (!EDITABLE.includes(goal.form.kind) || !('amount' in goal.form)) return { error: 'Only monthly, "up to" and "by a date" goals can be changed here.' };
      const amount = num(args.amount);
      if (amount === undefined || amount <= 0 || amount > 1e9) return { error: 'amount must be positive.' };
      const rounded = Math.round(amount * 100) / 100;
      if (rounded === goal.form.amount) return { error: 'That is already the goal’s amount.' };
      if (ctx.proposals.some(p => p.kind === 'goal-amount' && p.categoryId === category.id && p.index === goal.index)) return { error: 'A change to that goal is already suggested.' };
      const next = formatGoalLine({ ...goal.form, amount: rounded } as GoalForm);
      const proposal: Proposal = {
        id: newId(),
        kind: 'goal-amount',
        categoryId: category.id,
        index: goal.index,
        line: goal.line,
        next,
        title: `Change ${category.name}’s goal to ${formatMoney(amountToInteger(rounded))}`,
        detail: `${formatMoney(amountToInteger(goal.form.amount))} → ${formatMoney(amountToInteger(rounded))}`,
        reason: str(args.reason) ?? '',
      };
      ctx.addProposal(proposal);
      return { ok: true, proposal_id: proposal.id, shown_to_person: proposal.title };
    },
  },
  {
    name: 'propose_combine_payees',
    description:
      'Suggest combining payees that are one shop under several bank names (from rule_ideas): past transactions move to the target payee, and a rule renames them from now on. Nothing changes until approved.',
    parameters: {
      type: 'object',
      properties: {
        target_payee_id: { type: 'string', description: 'The payee to keep' },
        payee_ids: { type: 'array', items: { type: 'string' }, description: 'The other payees, at most 10' },
        ...reasonProp,
      },
      required: ['target_payee_id', 'payee_ids'],
    },
    label: () => 'Suggested combining payees',
    async run(args, ctx) {
      const look = await lookups();
      const target = look.payees.get(str(args.target_payee_id) ?? '');
      const ids = [...new Set((Array.isArray(args.payee_ids) ? args.payee_ids : []).map(str).filter((v): v is string => !!v))].filter(id => id !== target?.id);
      if (!target || target.transferAcct) return { error: 'Unknown target_payee_id.' };
      if (!ids.length || ids.length > 10) return { error: 'Give between 1 and 10 other payee_ids.' };
      const others = ids.map(id => look.payees.get(id));
      if (others.some(p => !p || p.transferAcct)) return { error: 'Some payee_ids are unknown or are transfers.' };
      const taken = new Set(ctx.proposals.flatMap(p => (p.kind === 'combine-payees' ? [p.targetId, ...p.payeeIds] : [])));
      if ([target.id, ...ids].some(id => taken.has(id))) return { error: 'Some of those payees are already in a suggestion.' };
      const keys = new Set([target, ...others].map(p => payeeKey(p!.name)));
      const match = keys.size === 1 ? [...keys][0] : null;
      const proposal: Proposal = {
        id: newId(),
        kind: 'combine-payees',
        targetId: target.id,
        payeeIds: ids,
        match,
        title: `Combine ${ids.length + 1} payees as ${target.name}`,
        detail: `${others.map(p => p!.name).join(', ')} → ${target.name}`,
        reason: str(args.reason) ?? '',
      };
      ctx.addProposal(proposal);
      return { ok: true, proposal_id: proposal.id, shown_to_person: proposal.title };
    },
  },
];

export const skillTools: ToolSpec[] = [...readTools, ...proposeTools];
