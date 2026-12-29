// The bill, goal and pattern skills with the demo budget and Actual's real
// engine: the Bills screen's "Looks like a bill" card, the bill finder from the
// Ask sheet through Review and Undo, and each new tool's suggestion applied
// and taken back.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { applyProposals, undoExtra } from '../src/assistant/apply';
import { setTransportForTests, type ApiResponse } from '../src/assistant/openrouter';
import { resetAssistantSettings, updateSettings } from '../src/assistant/settings';
import { monthValues, toolByName, type Proposal, type ToolContext } from '../src/assistant/tools';
import { addMonths } from '../src/screens/bills/recurring';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const today = monthUtils.currentDay();

let app: Awaited<ReturnType<typeof renderApp>>;
let account: string;
let food: string;
const added: string[] = [];

type Body = { messages: Array<{ role: string; content: string | null }> };
let script: Array<(body: Body) => ApiResponse> = [];
const toolCall = (name: string, args: unknown) => ({
  status: 200,
  body: { choices: [{ message: { content: null, tool_calls: [{ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }], usage: { cost: 0.001 } },
});
const answer = (text: string) => ({ status: 200, body: { choices: [{ message: { content: text } }], usage: { cost: 0.0005 } } });
const lastTool = (body: Body) => JSON.parse([...body.messages].reverse().find(m => m.role === 'tool')!.content!) as Record<string, unknown>;

async function idOf(table: string, name: string) {
  const { data } = (await aqlQuery(q(table).filter({ name }).select('id'))) as { data: Array<{ id: string }> };
  return data[0].id;
}

/** Monthly charges from a new payee, ending this month. */
async function seedMonthly(name: string, cents: number, months: number, extra: Record<string, unknown> = {}) {
  const payee = (await send('payee-create', { name })) as string;
  const last = monthUtils.addDays(today, -3);
  const rows = Array.from({ length: months }, (_, i) => ({ id: crypto.randomUUID(), account, payee, category: food, amount: -cents, date: addMonths(last, -i), ...extra }));
  await send('transactions-batch-update', { added: rows } as never);
  added.push(...rows.map(r => r.id));
  return { payee, ids: rows.map(r => r.id) };
}

const proposals: Proposal[] = [];
const ctx: ToolContext = { budgetType: 'envelope', sendNotes: false, proposals, addProposal: p => proposals.push(p) };
const run = async (name: string, args: Record<string, unknown> = {}) => (await toolByName(name)!.run(args, ctx)) as Record<string, unknown>;
const billsFor = async (payee: string) =>
  ((await aqlQuery(q('schedules').filter({ _payee: payee }).select(['id', 'completed', '_amount', '_amountOp', '_date', 'next_date']))) as { data: Array<Record<string, unknown>> }).data;
const scheduleOf = async (ids: string[]) =>
  ((await aqlQuery(q('transactions').filter({ id: { $oneof: ids } }).select(['id', 'schedule']))) as { data: Array<{ schedule: string | null }> }).data.map(t => t.schedule);

beforeAll(async () => {
  resetAssistantSettings();
  updateSettings({ model: 'test/model' });
  setTransportForTests(async (path, init) => {
    if (path === '/key') return { status: 200, body: { data: { usage_monthly: 0, limit: 5, limit_remaining: 5 } } };
    if (path.startsWith('/models')) {
      return { status: 200, body: { data: [{ id: 'test/model', name: 'Test model', context_length: 200000, created: 1, pricing: { prompt: '0.000001', completion: '0.000002' } }] } };
    }
    if (path === '/endpoints/zdr') return { status: 200, body: { data: [{ model_id: 'test/model', supported_parameters: ['tools'] }] } };
    const next = script.shift();
    if (!next) throw new Error('No more scripted answers');
    return next(init.body as Body);
  });
  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
  account = await idOf('accounts', 'Bank of America');
  food = await idOf('categories', 'Food');
}, 240000);

afterAll(async () => {
  // Leave the demo budget as it was for the other test files.
  if (added.length) await send('transactions-batch-update', { deleted: added.map(id => ({ id })) } as never);
  await send('preferences/save', { id: 'budgetier.notBills' as never, value: '[]' });
  setTransportForTests(null);
  resetAssistantSettings();
  app?.unmount();
});

beforeEach(() => {
  script = [];
  proposals.length = 0;
});

afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

test('Bills shows charges that look like bills; Add makes one with its past charges, Not a bill hides one', async () => {
  const stream = await seedMonthly('Streamly Plus', 1549, 8);
  const gym = await seedMonthly('Iron Gym Club', 4200, 6);
  window.location.hash = '#/bills';
  const card = await screen.findByTestId('found-bills', {}, T);
  await waitFor(() => expect(within(card).getByTestId(`found-${stream.payee}`).textContent).toMatch(/Streamly Plus.*15\.49 monthly · next/), T);

  await app.user.click(within(card).getByTestId(`found-add-${stream.payee}`));
  await waitFor(async () => expect(await billsFor(stream.payee)).toHaveLength(1), T);
  const [bill] = await billsFor(stream.payee);
  expect(bill._amount).toBe(-1549);
  expect(bill.next_date! > today).toBe(true);
  expect(await scheduleOf(stream.ids)).toEqual(stream.ids.map(() => bill.id));
  await waitFor(() => expect(screen.queryByTestId(`found-${stream.payee}`)).toBeNull(), T);

  // Undo takes the bill away and unlinks its charges.
  await app.user.click(await screen.findByRole('button', { name: 'Undo' }, T));
  await waitFor(async () => expect(await billsFor(stream.payee)).toHaveLength(0), T);
  expect(await scheduleOf(stream.ids)).toEqual(stream.ids.map(() => null));

  // Not a bill: gone from the card, and remembered in the budget.
  await screen.findByTestId(`found-${gym.payee}`, {}, T);
  await app.user.click(screen.getByTestId(`found-not-${gym.payee}`));
  await waitFor(() => expect(screen.queryByTestId(`found-${gym.payee}`)).toBeNull(), T);
  const { data } = (await aqlQuery(q('preferences').filter({ id: 'budgetier.notBills' }).select(['value']))) as { data: Array<{ value: string }> };
  expect(JSON.parse(data[0].value)).toContain(gym.payee);
  expect(((await run('find_recurring_charges')).charges as Array<{ payee_id: string }>).some(c => c.payee_id === gym.payee)).toBe(false);
});

test('the bill finder from the Ask sheet on Bills: suggest, review, apply, undo', async () => {
  const internet = await seedMonthly('Fiberline Internet', 7999, 6);
  window.location.hash = '#/bills';
  await screen.findByTestId('bills-screen', {}, T);
  await app.user.click(await screen.findByTestId('ask-button', {}, T));
  const sheet = await screen.findByTestId('ask-sheet', {}, T);
  if (within(sheet).queryByTestId('ask-new')) await app.user.click(within(sheet).getByTestId('ask-new'));
  const chip = await within(sheet).findByTestId('ask-skill-find-bills', {}, T);
  await waitFor(() => expect(chip.textContent).toMatch(/Turn \d+ repeating charges? into (a )?bills?/), T);
  expect(within(sheet).getByTestId('ask-skill-bill-checkup')).toBeTruthy();
  expect(within(sheet).getByTestId('ask-context').textContent).toMatch(/Your bills/);

  script = [
    body => {
      expect(body.messages[0].content).toMatch(/Follow these steps now:\n1. Call find_recurring_charges/);
      return toolCall('find_recurring_charges', {});
    },
    body => {
      const found = (lastTool(body).charges as Array<Record<string, unknown>>).find(c => c.payee_id === internet.payee)!;
      expect(found).toMatchObject({ payee: 'Fiberline Internet', every: 'monthly', amount: 79.99, about: false, category: 'Food', times: 6 });
      return toolCall('propose_add_bill', {
        payee_id: found.payee_id,
        account_id: found.account_id,
        every: found.every,
        amount: found.amount,
        about: found.about,
        next_date: found.next_date,
        category_id: found.category_id,
        reason: '$79.99 every month for six months.',
      });
    },
    () => answer('I found one bill. It is ready to review.'),
  ];
  await app.user.click(chip);
  await screen.findByText(/It is ready to review/, {}, T);
  expect(screen.getByText(/Looked for charges that repeat/)).toBeTruthy();

  await app.user.click(screen.getByTestId('ask-review'));
  await screen.findByTestId('assistant-review', {}, T);
  const [item] = screen.getAllByTestId('review-item');
  expect(item.textContent).toMatch(/New bill: Fiberline Internet, \$?79\.99 monthly.*Next .* · Bank of America · Food · 6 past charges linked/);
  await app.user.click(screen.getByTestId('review-apply'));
  await waitFor(async () => expect(await billsFor(internet.payee)).toHaveLength(1), T);
  const [bill] = await billsFor(internet.payee);
  expect(await scheduleOf(internet.ids)).toEqual(internet.ids.map(() => bill.id));

  await app.user.click(await screen.findByRole('button', { name: 'Undo' }, T));
  await waitFor(async () => expect(await billsFor(internet.payee)).toHaveLength(0), T);
  expect(await scheduleOf(internet.ids)).toEqual(internet.ids.map(() => null));
  window.location.hash = '#/budget';
});

test('bill check-up: a price rise and a stopped bill, changed and ended, then undone', async () => {
  // Was 12.99; the last two charges are 14.99.
  const music = await seedMonthly('Tunebox', 1299, 5);
  await send('transactions-batch-update', { updated: music.ids.slice(0, 2).map(id => ({ id, amount: -1499 })) } as never);
  await run('find_recurring_charges');
  const old = await seedMonthly('Old Paper', 900, 3);
  // Old Paper's charges were long ago.
  await send('transactions-batch-update', { updated: old.ids.map((id, i) => ({ id, date: addMonths(monthUtils.addDays(today, -3), -6 - i) })) } as never);

  const make = async (payee: string, cents: number, next: string) => {
    const r = await run('propose_add_bill', { payee_id: payee, account_id: account, every: 'monthly', amount: cents / 100, next_date: next });
    expect(r.ok).toBe(true);
  };
  await make(music.payee, 1299, addMonths(monthUtils.addDays(today, -3), 1));
  await make(old.payee, 900, monthUtils.addDays(today, 5));
  const made = await applyProposals(proposals.splice(0), 'envelope');
  const musicBill = (await billsFor(music.payee))[0];
  const oldBill = (await billsFor(old.payee))[0];

  const checked = (await run('check_bills')).bills as Array<{ bill_id: string; flags: Record<string, boolean> }>;
  expect(checked.find(b => b.bill_id === musicBill.id)!.flags).toMatchObject({ price_changed: true, looks_stopped: false });
  expect(checked.find(b => b.bill_id === oldBill.id)!.flags).toMatchObject({ looks_stopped: true, price_changed: false });

  expect((await run('propose_change_bill_amount', { bill_id: musicBill.id, amount: 14.99 })).ok).toBe(true);
  expect((await run('propose_end_bill', { bill_id: oldBill.id })).ok).toBe(true);
  expect(proposals.map(p => p.title)).toEqual([expect.stringMatching(/Change Tunebox to \$?14\.99/), 'End Old Paper']);
  const applied = await applyProposals(proposals.splice(0), 'envelope');
  expect((await billsFor(music.payee))[0]._amount).toBe(-1499);
  expect((await billsFor(old.payee))[0].completed).toBe(true);

  await undoExtra(applied.extra);
  expect((await billsFor(music.payee))[0]._amount).toBe(-1299);
  expect((await billsFor(old.payee))[0].completed).toBe(false);
  await undoExtra(made.extra);
  expect(await billsFor(music.payee)).toHaveLength(0);
});

test('fill from goals and tune goals: preview, apply, undo', async () => {
  const month = monthUtils.currentMonth();
  const general = await idOf('categories', 'General');
  const before = (await aqlQuery(q('notes').filter({ id: general }).select('note'))) as { data: Array<{ note: string | null }> };
  await send('notes-save', { id: general, note: '#template 123' });
  await send('budget/store-note-templates');
  await send('preferences/save', { id: 'flags.goalTemplatesEnabled' as never, value: 'true' });
  const budgeted = (await monthValues('envelope', month)).get(`budget-${general}`) ?? 0;
  try {
    // Fill leaves budgeted categories alone, as the budget's own Fill does.
    expect(((await run('preview_fill_from_goals', { month })).categories as Array<{ id: string; already_budgeted: boolean }>).find(c => c.id === general)!.already_budgeted).toBe(budgeted !== 0);
    await send('budget/budget-amount', { month, category: general, amount: 0 });
    const values = await monthValues('envelope', month);
    const preview = await run('preview_fill_from_goals', { month });
    const row = (preview.categories as Array<{ id: string; after: number; goals_ask: number }>).find(c => c.id === general)!;
    expect(row).toMatchObject({ after: 123, goals_ask: 123 });
    // Nothing changed yet.
    expect((await monthValues('envelope', month)).get(`budget-${general}`)).toBe(values.get(`budget-${general}`));

    expect((await run('propose_fill_from_goals', { month })).ok).toBe(true);
    expect(proposals[0].title).toMatch(/^Fill .* from your goals$/);
    const filled = await applyProposals(proposals.splice(0), 'envelope');
    expect((await monthValues('envelope', month)).get(`budget-${general}`)).toBe(12300);
    expect(filled.cells.some(c => c.category === general)).toBe(true);

    // Tune: the goal line, by its index, to a new amount; Undo writes the old note back.
    const vs = (await run('goals_vs_spending', { month })).categories as Array<{ category_id: string; goals: Array<{ goal_index: number; can_change: boolean; amount: number }> }>;
    const goal = vs.find(c => c.category_id === general)!.goals[0];
    expect(goal).toMatchObject({ goal_index: 0, can_change: true, amount: 123 });
    expect((await run('propose_change_goal', { category_id: general, goal_index: 0, amount: 150 })).ok).toBe(true);
    expect(proposals[0].detail).toMatch(/123\.00 → \$?150\.00/);
    const tuned = await applyProposals(proposals.splice(0), 'envelope');
    const note = async () => ((await aqlQuery(q('notes').filter({ id: general }).select('note'))) as { data: Array<{ note: string }> }).data[0].note;
    expect(await note()).toBe('#template 150');
    await undoExtra(tuned.extra);
    expect(await note()).toBe('#template 123');
  } finally {
    await send('budget/budget-amount', { month, category: general, amount: budgeted });
    await send('notes-save', { id: general, note: before.data[0]?.note ?? '' });
    await send('budget/store-note-templates');
  }
});

test('rule ideas: one shop under two names is combined, and Undo puts the payees back', async () => {
  const a = await seedMonthly('SHELL OIL 57444', 4000, 3);
  const b = await seedMonthly('Shell Oil 12001', 4100, 4);
  const ideas = await run('rule_ideas');
  const family = (ideas.same_shop_names as Array<{ shared_name: string; payees: Array<{ payee_id: string }> }>).find(f => f.shared_name === 'shell oil')!;
  expect(family.payees.map(p => p.payee_id)).toEqual([b.payee, a.payee]);
  expect((ideas.always_same_category as Array<{ payee_id: string }>).some(p => p.payee_id === b.payee)).toBe(true);

  expect((await run('propose_combine_payees', { target_payee_id: b.payee, payee_ids: [a.payee] })).ok).toBe(true);
  expect(proposals[0].title).toBe('Combine 2 payees as Shell Oil 12001');
  const applied = await applyProposals(proposals.splice(0), 'envelope');
  const payeesOf = async () => ((await aqlQuery(q('transactions').filter({ id: { $oneof: a.ids } }).select(['payee']))) as { data: Array<{ payee: string }> }).data.map(t => t.payee);
  expect(await payeesOf()).toEqual(a.ids.map(() => b.payee));
  const rule = ((await send('rules-get')) as Array<{ id: string; stage: string | null; conditions: Array<{ field: string; value: unknown }> }>).find(r => r.id === applied.rules[0])!;
  expect(rule.stage).toBe('pre');
  expect(rule.conditions.map(c => c.field)).toEqual(['payee', 'imported_payee']);

  await undoExtra(applied.extra);
  for (const id of applied.rules) await send('rule-delete', id);
  expect(await payeesOf()).toEqual(a.ids.map(() => a.payee));
});

test('unusual charges: a doubled charge and one far above the payee’s usual', async () => {
  const cafe = await seedMonthly('Corner Bakery Test', 1250, 6);
  const twin = { id: crypto.randomUUID(), account, payee: cafe.payee, category: food, amount: -1250, date: monthUtils.addDays(today, -2) };
  const big = { id: crypto.randomUUID(), account, payee: cafe.payee, category: food, amount: -9900, date: monthUtils.addDays(today, -1) };
  await send('transactions-batch-update', { added: [twin, big] } as never);
  added.push(twin.id, big.id);
  const found = await run('unusual_charges', { days: 7 });
  expect((found.doubles as Array<{ transaction_ids: string[] }>).some(d => d.transaction_ids.includes(twin.id))).toBe(true);
  expect((found.bigger_than_usual as Array<{ transaction_id: string; usual: number }>).find(o => o.transaction_id === big.id)).toMatchObject({ usual: 12.5 });
});
