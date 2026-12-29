// Money in and out in the Reports tab counts what's still expected this
// month: a paycheck bill not paid yet shows as expected income next to
// what's in, and goes away once the paycheck arrives.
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

async function openApp(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
  return app;
}

const cents = (el: HTMLElement | null) => (el ? Math.round(Number((el.textContent ?? '').replace(/[^0-9.-]/g, '')) * 100) : 0);
const expectedIn = () => cents(screen.queryByTestId('report-in-expected'));
const income = () => cents(screen.getByTestId('report-in'));

test('a paycheck bill not paid yet shows as expected income, and goes away once it arrives', async () => {
  const { data: accounts } = (await aqlQuery(q('accounts').filter({ name: 'Bank of America' }).select('id'))) as { data: Array<{ id: string }> };
  const account = accounts[0].id;
  const payee = (await send('payee-create', { name: 'Signal Payroll' })) as string;
  const payday = monthUtils.lastDayOfMonth(monthUtils.currentMonth());
  const bill = (await send('schedule/create', {
    schedule: { name: 'Signal paycheck', posts_transaction: false },
    conditions: [
      { op: 'is', field: 'payee', value: payee },
      { op: 'is', field: 'account', value: account },
      { op: 'is', field: 'amount', value: 300000 },
      { op: 'is', field: 'date', value: payday },
    ],
  } as never)) as string;

  await openApp('#/reports');
  const card = await screen.findByTestId('report-kept-card', {}, T);
  await waitFor(() => expect(expectedIn()).toBeGreaterThanOrEqual(300000), T);
  expect(card.textContent).toMatch(/on track to (keep|spend)/);
  expect(screen.getByTestId('report-so-far').textContent).toMatch(/So far you've (kept|spent)/);
  expect(screen.getByTestId('report-so-far').textContent).toMatch(/bills/);
  const before = { expected: expectedIn(), income: income() };

  // The paycheck arrives and links to its bill: it moves from expected to in.
  await send('transactions-batch-update', {
    added: [{ id: crypto.randomUUID(), account, payee, amount: 300000, date: payday, schedule: bill, category: null }],
  } as never);
  await waitFor(() => expect(income()).toBe(before.income + 300000), T);
  await waitFor(() => expect(expectedIn()).toBe(before.expected - 300000), T);
});

test('a finished month shows only what happened', async () => {
  const { user } = await openApp('#/reports');
  await screen.findByTestId('report-kept-card', {}, T);
  await user.click(screen.getByRole('button', { name: 'Previous month' }));
  await waitFor(() => expect(screen.getByText('Finished')).toBeInTheDocument(), T);
  expect(screen.queryByTestId('report-in-expected')).toBeNull();
  expect(screen.queryByTestId('report-out-expected')).toBeNull();
  expect(screen.queryByTestId('report-so-far')).toBeNull();
});
