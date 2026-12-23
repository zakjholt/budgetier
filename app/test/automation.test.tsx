// Rules and schedules as they show up in Signal's own screens: a rule fills
// in a new transaction while you type it, and a scheduled transaction shows
// in the register and can be posted from there.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { renderApp, screen, waitFor, within } from './harness/render';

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

test('a rule fills in the category while a transaction is typed', async () => {
  const { user } = app;
  const food = await idOf('categories', 'Food');
  const account = await idOf('accounts', 'Bank of America');
  const rule = await send('rule-add', {
    stage: null,
    conditionsOp: 'and',
    conditions: [{ op: 'contains', field: 'notes', value: 'latte', type: 'string' }],
    actions: [{ op: 'set', field: 'category', value: food, type: 'id' }],
  } as never);
  expect(rule).not.toHaveProperty('error');

  await go(`#/transactions/new?account=${account}`);
  await screen.findByTestId('transaction-editor', {}, T);
  await user.type(screen.getByTestId('amount'), '4.50');
  await user.tab();
  // Typing the amount runs the rules too; no rule matched, so no notice.
  await new Promise(r => setTimeout(r, 800));
  expect(screen.queryByText(/a rule filled in some fields/i)).toBeNull();
  await user.type(screen.getByRole('textbox', { name: 'Notes' }), 'oat latte');
  await user.tab();
  await waitFor(() => expect(screen.getByTestId('category-field').textContent).toMatch(/Food/), T);
  await screen.findByText(/a rule filled in some fields/i, {}, T);

  await user.click(screen.getByTestId('save-transaction'));
  await waitFor(async () => {
    const { data } = (await aqlQuery(
      q('transactions').filter({ account, amount: -450, notes: 'oat latte' }).select(['category']),
    )) as { data: Array<{ category: string }> };
    expect(data).toMatchObject([{ category: food }]);
  }, T);
}, 240000);

test('a scheduled transaction shows in the register and can be posted from its bill', async () => {
  const { user } = app;
  const account = await idOf('accounts', 'Bank of America');
  const payee = (await send('payee-create', { name: 'Signal Gym' } as never)) as string;
  const tomorrow = monthUtils.addDays(monthUtils.currentDay(), 1);
  await send('schedule/create', {
    schedule: { name: 'Signal Gym', posts_transaction: false },
    conditions: [
      { op: 'is', field: 'account', value: account },
      { op: 'is', field: 'payee', value: payee },
      { op: 'is', field: 'date', value: tomorrow },
      { op: 'is', field: 'amount', value: -3333 },
    ],
  } as never);

  await go(`#/accounts/${account}`);
  await screen.findByTestId('register', {}, T);
  const preview = await waitFor(() => {
    const row = screen.getAllByTestId('transaction').find(r => /Signal Gym/.test(r.textContent ?? ''));
    if (!row) throw new Error('no scheduled row yet');
    return row;
  }, T);
  expect(preview.textContent).toMatch(/33\.33/);
  // A scheduled row has no cleared toggle: it isn't a transaction yet.
  expect(within(preview).queryByRole('button', { name: /cleared/i })).toBeNull();

  // It opens the bill, where the payment can be added now.
  await user.click(within(preview).getAllByRole('button')[0]);
  await user.click(await screen.findByTestId('bill-post', {}, T));
  await waitFor(async () => {
    const { data } = (await aqlQuery(q('transactions').filter({ account, payee, amount: -3333 }).select(['date']))) as {
      data: Array<{ date: string }>;
    };
    expect(data).toMatchObject([{ date: monthUtils.currentDay() }]);
  }, T);
}, 240000);
