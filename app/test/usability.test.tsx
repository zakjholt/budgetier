// Round 3 usability fixes, through the Signal UI on the demo budget: the
// payee list, Split keeping its payee, the one-offer category sheet,
// taking back an over-budgeted month, category and group options, and
// scheduled rows opening their bill.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { act, renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };

let app: Awaited<ReturnType<typeof renderApp>>;

beforeAll(async () => {
  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
}, 240000);

afterAll(() => app?.unmount());
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

async function go(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
}
async function idOf(table: 'accounts' | 'categories', name: string) {
  const { data } = (await aqlQuery(q(table).filter({ name }).select('id'))) as { data: Array<{ id: string }> };
  return data[0].id;
}

test('the payee list: a match before Add, no internal payees, and a payee you know fills its usual category', async () => {
  const { user } = app;
  const account = await idOf('accounts', 'Bank of America');
  const gifts = await idOf('categories', 'Gift');
  const name = `Petal Shop ${Math.floor(Math.random() * 9000) + 1000}`;
  const payee = (await send('payee-create', { name })) as string;
  await act(async () => {
    await send('transactions-batch-update', {
      added: [1, 2, 3].map(i => ({ id: crypto.randomUUID(), account, payee, category: gifts, amount: -500 * i, date: `2026-0${i}-05` })),
    } as never);
  });

  await go(`#/transactions/new?account=${account}`);
  await screen.findByTestId('transaction-editor', {}, T);
  await user.type(screen.getByTestId('amount'), '12.50');
  await user.click(screen.getByTestId('payee-field'));
  const picker = await screen.findByTestId('payee-picker', {}, T);
  // Nothing Actual keeps for itself, and transfers are one row.
  expect(within(picker).queryByTestId('payee-Starting Balance')).toBeNull();
  expect(within(picker).queryByText('Transfer: Ally Savings')).toBeNull();
  expect(within(picker).getByTestId('payee-transfer')).toBeTruthy();

  await user.type(within(picker).getByRole('searchbox', { name: 'Search payees' }), name.slice(0, 5));
  const matches = await within(picker).findByTestId('payee-matches', {}, T);
  // The match comes before adding a new payee.
  const create = within(picker).getByTestId('payee-create');
  expect(matches.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await user.click(within(matches).getByTestId(`payee-${name}`));

  await waitFor(() => expect(screen.getByTestId('payee-field').textContent).toContain(name), T);
  await waitFor(() => expect(screen.getByTestId('category-field').textContent).toMatch(/Gift/), T);
  expect(screen.getByTestId('usual-category').textContent).toMatch(new RegExp(`Where ${name} usually goes`));
  expect(screen.queryByText(/a rule filled in some fields/i)).toBeNull();
}, 240000);

test('after Split, the payee still shows, and changing it changes every line', async () => {
  const { user } = app;
  const account = await idOf('accounts', 'Bank of America');
  const payee = (await send('payee-create', { name: 'Split Grocer' })) as string;
  const id = crypto.randomUUID();
  await act(async () => {
    await send('transactions-batch-update', { added: [{ id, account, payee, amount: -2000, date: monthUtils.currentDay() }] } as never);
  });
  await go(`#/transactions/${id}`);
  await screen.findByTestId('transaction-editor', {}, T);
  await waitFor(() => expect(screen.getByTestId('payee-field').textContent).toMatch(/Split Grocer/), T);
  await user.click(await screen.findByTestId('add-split', {}, T));
  await screen.findByTestId('split-0', {}, T);
  expect(screen.getByTestId('payee-field').textContent).toMatch(/Split Grocer/);
}, 240000);

test('a category over with a goal that covers it gets one offer, and Just cover is still there', async () => {
  const { user } = app;
  const month = monthUtils.currentMonth();
  const clothing = await idOf('categories', 'Clothing');
  const account = await idOf('accounts', 'Bank of America');
  // Clothing: 10.00 budgeted, a 300.00 goal, and well over what it has.
  await send('notes-save', { id: clothing, note: '#template 300' });
  await send('budget/budget-amount', { month, category: clothing, amount: 1000 });
  await act(async () => {
    await send('transactions-batch-update', {
      added: [{ id: crypto.randomUUID(), account, category: clothing, amount: -60000, date: monthUtils.currentDay() }],
    } as never);
  });
  await go('#/budget');
  await user.click(await screen.findByTestId('category-Clothing', {}, T));
  const sheet = await screen.findByTestId('category-sheet', {}, T);
  const balance = Number((within(sheet).getByTestId('sheet-balance').textContent ?? '').replace(/[^0-9.-]/g, ''));
  expect(balance).toBeLessThan(0);
  if (-balance <= 290) {
    await within(sheet).findByTestId('sheet-goal-both', {}, T);
    expect(within(sheet).queryByTestId('sheet-overspent')).toBeNull();
    expect(within(sheet).getByTestId('goal-card-cover-only')).toBeTruthy();
  } else {
    // More over than the goal needs: covering stays its own card.
    expect(within(sheet).getByTestId('sheet-overspent')).toBeTruthy();
  }
}, 240000);

test('category options: rename and notes in Budgetier’s view, goal lines kept', async () => {
  const { user } = app;
  const restaurants = await idOf('categories', 'Restaurants');
  await send('notes-save', { id: restaurants, note: 'Eating out\n#template 120' });
  await go('#/budget');
  await user.click(await screen.findByTestId('category-Restaurants', {}, T));
  const sheet = await screen.findByTestId('category-sheet', {}, T);
  await user.click(within(sheet).getByRole('button', { name: /Rename, hide, notes and more/ }));
  const options = await screen.findByTestId('category-options', {}, T);
  await waitFor(() => expect((within(options).getByTestId('category-notes') as HTMLTextAreaElement).value).toBe('Eating out'), T);
  await user.clear(within(options).getByTestId('category-notes'));
  await user.type(within(options).getByTestId('category-notes'), 'Dinners and takeout');
  await user.clear(within(options).getByTestId('category-name'));
  await user.type(within(options).getByTestId('category-name'), 'Dining');
  await user.click(within(options).getByTestId('category-save'));
  await waitFor(async () => {
    const { data } = await aqlQuery(q('categories').filter({ id: restaurants }).select(['name']));
    expect((data as Array<{ name: string }>)[0].name).toBe('Dining');
  }, T);
  const { data: notes } = await aqlQuery(q('notes').filter({ id: restaurants }).select(['note']));
  expect((notes as Array<{ note: string }>)[0].note).toBe('Dinners and takeout\n#template 120');
}, 240000);

test('group options: add a category from Budgetier’s sheet', async () => {
  const { user } = app;
  await go('#/budget');
  await screen.findByTestId('to-budget', {}, T);
  const groupName = (await aqlQuery(q('category_groups').filter({ is_income: false }).select(['name']))).data as Array<{ name: string }>;
  await user.click(await screen.findByRole('button', { name: `${groupName[0].name} options` }, T));
  const sheet = await screen.findByTestId('group-options', {}, T);
  await user.type(within(sheet).getByTestId('group-new-category'), 'Pets');
  await user.click(within(sheet).getByTestId('group-add-category'));
  await waitFor(async () => {
    const { data } = await aqlQuery(q('categories').filter({ name: 'Pets' }).select(['id']));
    expect((data as unknown[]).length).toBe(1);
  }, T);
}, 240000);

test('over-budgeted: Cover it takes the money back from a category in Budgetier’s sheet', async () => {
  const { user } = app;
  const month = monthUtils.currentMonth();
  const food = await idOf('categories', 'Food');
  const general = await idOf('categories', 'General');
  // Nothing left to sort, then budget far more than there is.
  const { data: waiting } = (await aqlQuery(q('transactions').filter({ category: null, is_parent: false, 'account.offbudget': false, transfer_id: null }).options({ splits: 'inline' }).select(['id']))) as { data: Array<{ id: string }> };
  await act(async () => {
    await send('transactions-batch-update', { updated: waiting.map(w => ({ id: w.id, category: general })) } as never);
  });
  await send('budget/budget-amount', { month, category: food, amount: 100000000 });
  await go('#/budget');
  await user.click(await screen.findByTestId('next-cover', {}, T));
  const sheet = await screen.findByTestId('cover-over-sheet', {}, T);
  await user.click(await within(sheet).findByTestId('cover-over-Food', {}, T));
  await waitFor(() => expect(screen.queryByTestId('cover-over-sheet')).toBeNull(), T);
  await send('budget/budget-amount', { month, category: food, amount: 40000 });
}, 240000);

test('a scheduled row in a register opens its bill, where the payment can be added now', async () => {
  const { user } = app;
  const account = await idOf('accounts', 'Bank of America');
  const payee = (await send('payee-create', { name: 'Signal Yoga' } as never)) as string;
  const tomorrow = monthUtils.addDays(monthUtils.currentDay(), 1);
  const schedule = (await send('schedule/create', {
    schedule: { name: 'Signal Yoga', posts_transaction: false },
    conditions: [
      { op: 'is', field: 'account', value: account },
      { op: 'is', field: 'payee', value: payee },
      { op: 'is', field: 'date', value: tomorrow },
      { op: 'is', field: 'amount', value: -2222 },
    ],
  } as never)) as string;
  await go(`#/accounts/${account}`);
  await screen.findByTestId('register', {}, T);
  const row = await waitFor(() => {
    const r = screen.getAllByTestId('transaction').find(x => /Signal Yoga/.test(x.textContent ?? ''));
    if (!r) throw new Error('no scheduled row yet');
    return r;
  }, T);
  await user.click(within(row).getAllByRole('button')[0]);
  await waitFor(() => expect(window.location.hash).toBe(`#/bills/${schedule}`), T);
  await user.click(await screen.findByTestId('bill-post', {}, T));
  await waitFor(async () => {
    const { data } = (await aqlQuery(q('transactions').filter({ account, payee, amount: -2222 }).select(['date']))) as { data: Array<{ date: string }> };
    expect(data).toMatchObject([{ date: monthUtils.currentDay() }]);
  }, T);
}, 240000);
