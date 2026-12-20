// The journey audit's quick fixes that are pure logic: a view's own order,
// split day totals, which categories Cover keeps out of its suggestions, the
// Review screen's combined previews, the assistant's starting model, stale
// home values and the reconcile balance.
import { combinedDetails } from '../src/assistant/combined';
import { buildCatalog, defaultModel, ensureModel } from '../src/assistant/models';
import { getSettings, resetAssistantSettings, updateSettings } from '../src/assistant/settings';
import type { Proposal } from '../src/assistant/tools';
import { isStale, needsYou, type Home } from '../src/homevalues/homes';
import { parseBalance } from '../src/screens/accounts/ReconcileSheet';
import { dayTotal } from '../src/screens/accounts/TransactionList';
import { billsDueCategories, hasSetAsideGoal, looksLikeSavings, setAsideCategories } from '../src/screens/budget/coverSources';
import { moveBefore } from '../src/views/views';

test('a view keeps its own order, changed one move at a time', () => {
  expect(moveBefore(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
  expect(moveBefore(['a', 'b', 'c'], 'a', null)).toEqual(['b', 'c', 'a']);
  expect(moveBefore(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'a', 'c']);
  expect(moveBefore(['a', 'b', 'c'], 'x', 'a')).toEqual(['a', 'b', 'c']);
  expect(moveBefore(['a', 'b', 'c'], 'b', 'b')).toEqual(['a', 'b', 'c']);
});

test('a day total counts a split once when search lists it and its lines', () => {
  const rows = [
    { id: 'p', amount: -396, is_child: false, parent_id: null },
    { id: 'c1', amount: -196, is_child: true, parent_id: 'p' },
    { id: 'c2', amount: -200, is_child: true, parent_id: 'p' },
    { id: 'o', amount: -100, is_child: false, parent_id: null },
  ];
  expect(dayTotal(rows as never)).toBe(-496);
  // Only a line matched: it counts on its own.
  expect(dayTotal([rows[1]] as never)).toBe(-196);
});

test('Cover keeps savings, savings goals and bills still due out of its suggestions', () => {
  expect(looksLikeSavings('Emergency fund')).toBe(true);
  expect(looksLikeSavings('Savings')).toBe(true);
  expect(looksLikeSavings('Vacation', 'Savings goals')).toBe(true);
  expect(looksLikeSavings('Restaurants', 'Everyday')).toBe(false);
  expect(looksLikeSavings('General')).toBe(false);

  expect(hasSetAsideGoal(JSON.stringify([{ type: 'goal', amount: 1000 }]))).toBe(true);
  expect(hasSetAsideGoal(JSON.stringify([{ type: 'by', amount: 500, month: '2027-06' }]))).toBe(true);
  expect(hasSetAsideGoal(JSON.stringify([{ type: 'schedule', name: 'Rent' }]))).toBe(true);
  expect(hasSetAsideGoal(JSON.stringify([{ type: 'simple', monthly: 100 }]))).toBe(false);
  expect(hasSetAsideGoal(null)).toBe(false);
  expect(hasSetAsideGoal('not json')).toBe(false);

  const schedules = [
    { next_date: '2026-12-28', _actions: [{ op: 'set', field: 'category', value: 'rent' }] },
    { next_date: '2027-01-03', _actions: [{ op: 'set', field: 'category', value: 'phone' }] },
    { next_date: '2026-12-02', _actions: [{ op: 'set', field: 'notes', value: 'x' }] },
  ];
  expect([...billsDueCategories(schedules, '2026-12')]).toEqual(['rent']);

  const cats = [
    { id: 'food', name: 'Food', group: 'g1' },
    { id: 'save', name: 'Savings', group: 'g2' },
    { id: 'rent', name: 'Rent', group: 'g1' },
    { id: 'trip', name: 'Trip', group: 'g1', goal_def: JSON.stringify([{ type: 'by' }]) },
  ];
  const aside = setAsideCategories(cats as never, () => '', new Set(['rent']));
  expect([...aside].sort()).toEqual(['rent', 'save', 'trip']);
});

const move = (id: string, from: string, to: string, amount: number): Proposal => ({
  id,
  kind: 'move',
  month: '2026-12',
  from,
  to,
  amount,
  title: '',
  detail: 'alone',
  reason: '',
});

test('Review previews budget changes together, the way applying them all ends', () => {
  const values = new Map([
    [
      '2026-12',
      new Map([
        ['budget-food', 40000],
        ['leftover-food', 57262],
        ['budget-general', 50000],
        ['leftover-general', 85254],
        ['budget-fun', 10000],
        ['leftover-fun', -9030],
        ['to-budget', 0],
      ]),
    ],
  ]);
  const name = (id: string) => ({ food: 'Food', general: 'General', fun: 'Fun', 'to-budget': 'To budget' })[id] ?? id;
  const proposals = [move('a', 'food', 'general', 1000), move('b', 'general', 'fun', 10030)];
  const both = combinedDetails(proposals, new Set(['a', 'b']), values, 'envelope', name);
  expect(both.get('a')).toBe('Food 572.62 → 562.62 · General 852.54 → 862.54');
  // The second starts from where the first left General.
  expect(both.get('b')).toBe('General 862.54 → 762.24 · Fun -90.30 → 10.00');
  // Untick the first: the second starts from General as it is now.
  const second = combinedDetails(proposals, new Set(['b']), values, 'envelope', name);
  expect(second.get('b')).toBe('General 852.54 → 752.24 · Fun -90.30 → 10.00');
  // A plan change after a move sees the move.
  const plan: Proposal = { id: 'c', kind: 'set-budget', month: '2026-12', categoryId: 'general', amount: 60000, title: '', detail: '', reason: '' };
  const withPlan = combinedDetails([proposals[0], plan], new Set(['a', 'c']), values, 'envelope', name);
  expect(withPlan.get('c')).toBe('510.00 → 600.00');
  // To budget moves change To budget.
  const fromPot = combinedDetails([move('d', 'to-budget', 'fun', 500), move('e', 'to-budget', 'food', 500)], new Set(['d', 'e']), values, 'envelope', name);
  expect(fromPot.get('e')).toBe('To budget -5.00 → -10.00 · Food 572.62 → 577.62');
});

const raw = (id: string, prompt: number, created: number) => ({
  id,
  name: id,
  created,
  context_length: 200_000,
  pricing: { prompt: String(prompt / 1e6), completion: String((prompt * 4) / 1e6) },
});

test('connecting the assistant starts with a recommended model, kept once chosen', async () => {
  resetAssistantSettings();
  const catalog = buildCatalog(
    [raw('openai/sol-mini', 0.15, 2), raw('anthropic/claude-big', 3, 3), raw('google/gem-lite', 0.1, 1)],
    [{ model_id: 'openai/sol-mini', supported_parameters: ['tools'] }, { model_id: 'anthropic/claude-big', supported_parameters: ['tools'] }],
  );
  // The newest no-data-kept model in the lowest price band.
  expect(defaultModel(catalog, true)?.id).toBe('openai/sol-mini');
  expect(await ensureModel(catalog)).toBe('openai/sol-mini');
  expect(getSettings().model).toBe('openai/sol-mini');
  // A model picked by hand is never replaced.
  updateSettings({ model: 'anthropic/claude-big' });
  expect(await ensureModel(catalog)).toBe('anthropic/claude-big');
  resetAssistantSettings();
});

const DAY = 24 * 60 * 60 * 1000;
const home = (over: Partial<Home>): Home =>
  ({
    address: '1 Main St',
    share: 1,
    source: 'rentcast',
    every: 'month',
    addedAt: 0,
    checkedAt: null,
    updatedAt: null,
    estimate: null,
    pending: null,
    error: null,
    ...over,
  }) as Home;

test('a RentCast home that nobody checked for weeks past due needs you', () => {
  const now = 100 * DAY;
  expect(isStale(home({ checkedAt: now - 30 * DAY }), now)).toBe(false);
  expect(isStale(home({ checkedAt: now - 43 * DAY }), now)).toBe(false);
  expect(isStale(home({ checkedAt: now - 45 * DAY }), now)).toBe(true);
  expect(needsYou(home({ checkedAt: now - 45 * DAY }), now)).toBe(true);
  expect(isStale(home({ every: 'quarter', checkedAt: now - 60 * DAY }), now)).toBe(false);
  expect(isStale(home({ every: 'never', checkedAt: 0 }), now)).toBe(false);
  expect(isStale(home({ source: 'manual', checkedAt: 0 }), now)).toBe(false);
  // Never checked: counted from when it was added.
  expect(isStale(home({ addedAt: now - 50 * DAY }), now)).toBe(true);
});

test('a reconcile balance is read as typed, money owed with a minus', () => {
  expect(parseBalance('1,234.56')).toBe(123456);
  expect(parseBalance('-80.10')).toBe(-8010);
  expect(parseBalance('(80.10)')).toBe(-8010);
  expect(parseBalance('')).toBeNull();
  expect(parseBalance('abc')).toBeNull();
});
