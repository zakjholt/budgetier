// Feature checks on the demo budget, through the Signal UI with Actual's
// real engine. Each test renders the app fresh; the backend keeps the
// demo budget open between tests, like reopening the app.
import { q } from '@actual-app/core/shared/query';
import { fireEvent } from '@testing-library/react';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';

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

// Close any of Actual's modals a failed step left open.
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

async function openApp(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
  return app;
}

function amountText(el: HTMLElement) {
  return Number((el.textContent ?? '').replace(/[^0-9.-]/g, ''));
}

test('budget: change a category budget and see the totals move', async () => {
  const { user } = await openApp('#/budget');
  const food = await screen.findByTestId('category-Food', {}, T);
  const toBudget = await screen.findByTestId('to-budget');
  const before = amountText(toBudget);

  await user.click(food);
  await user.click(within(await screen.findByTestId('category-sheet', {}, T)).getByRole('button', { name: 'Change budgeted amount' }));
  const input = (await screen.findByTestId('amount-input', {}, T)) as HTMLInputElement;
  act(() => input.focus());
  fireEvent.change(input, { target: { value: '987.65' } });
  fireEvent.keyUp(input, { key: 'Enter' });
  await waitFor(() => expect(within(screen.getByTestId('category-Food')).getByTestId('budgeted').textContent).toMatch(/987\.65/), T);
  await waitFor(() => expect(amountText(screen.getByTestId('to-budget'))).not.toBe(before), T);
}, 240000);

test('budget: move between months', async () => {
  const { user } = await openApp('#/budget');
  const month = await screen.findByTestId('month', {}, T);
  const label = month.textContent;
  await user.click(screen.getByRole('button', { name: /previous month/i }));
  await waitFor(() => expect(screen.getByTestId('month').textContent).not.toBe(label), T);
}, 240000);

test('register: search, filter and cleared toggle', async () => {
  const { user } = await openApp('#/accounts/onbudget');
  await screen.findByTestId('register', {}, T);
  await waitFor(() => expect(screen.getAllByTestId('transaction').length).toBeGreaterThan(5), T);

  await user.click(screen.getByRole('button', { name: 'Uncleared' }));
  await waitFor(() => {
    const rows = screen.queryAllByTestId('transaction');
    for (const row of rows) {
      const toggle = within(row).queryByRole('button', { name: /cleared|reconciled/i });
      if (toggle) expect(toggle).toHaveAttribute('aria-pressed', 'false');
    }
  }, T);

  await user.click(screen.getByRole('button', { name: 'All' }));
  await user.click(screen.getByRole('button', { name: 'Search' }));
  await user.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'Kroger');
  await waitFor(() => {
    const rows = screen.getAllByTestId('transaction');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.textContent).toMatch(/Kroger/i);
  }, T);
}, 240000);

test('transactions: a split, then a transfer', async () => {
  const { user } = await openApp('#/accounts');
  await user.click(await screen.findByTestId(/^account-Bank of America/, {}, T));
  await screen.findByTestId('register', {}, T);
  const accountName = screen.getByTestId('account-title').textContent!;

  // Split.
  await user.click(screen.getByRole('button', { name: 'Add transaction' }));
  await screen.findByTestId('transaction-editor', {}, T);
  await user.type(screen.getByTestId('amount'), '100');
  await user.tab();
  await user.click(await screen.findByTestId('add-split'));
  await screen.findByTestId('split-0', {}, T);
  await user.type(screen.getByTestId('split-amount-0'), '60');
  await user.tab();
  await waitFor(() => expect(screen.getByTestId('split-remaining').textContent).toMatch(/40/), T);
  expect(screen.getByTestId('save-transaction')).toBeDisabled();
  await user.click(screen.getByTestId('split-fill-1'));
  await waitFor(() => expect(screen.getByTestId('split-remaining').textContent).toMatch(/0\.00/), T);
  await waitFor(() => expect(screen.getByTestId('save-transaction')).toBeEnabled(), T);
  await user.click(screen.getByTestId('save-transaction'));
  await screen.findByTestId('register', {}, T);

  const { data } = (await aqlQuery(
    q('transactions').options({ splits: 'grouped' }).filter({ amount: -10000, is_parent: true }).select('*'),
  )) as { data: Array<{ subtransactions: Array<{ amount: number }> }> };
  expect(data.length).toBeGreaterThan(0);
  expect(data[0].subtransactions.map(s => s.amount).sort()).toEqual([-6000, -4000].sort());

  // Transfer.
  await user.click(screen.getByRole('button', { name: 'Add transaction' }));
  await screen.findByTestId('transaction-editor', {}, T);
  await user.type(screen.getByTestId('amount'), '25');
  await user.tab();
  await user.click(screen.getByRole('tab', { name: 'Transfer' }));
  // Actual's account picker opens; pick the savings account.
  const picker = await screen.findByRole('dialog', {}, T);
  await user.click(await within(picker).findByRole('option', { name: /Ally Savings/ }, T));
  await waitFor(() => expect(screen.getByTestId('transfer-field').textContent).toMatch(/Ally Savings/), T);
  expect(screen.getByTestId('account-field').textContent).toContain(accountName);
  await user.click(screen.getByTestId('save-transaction'));
  await screen.findByTestId('register', {}, T);
  const transfers = (await aqlQuery(
    q('transactions').filter({ amount: 2500 }).select(['id', 'account.name']),
  )) as { data: Array<Record<string, unknown>> };
  expect(transfers.data.some(t => t['account.name'] === 'Ally Savings')).toBe(true);
}, 240000);

test('reports overview shows net worth and cash flow', async () => {
  await openApp('#/reports');
  await waitFor(() => expect(screen.getAllByTestId('report-net-worth')[0].textContent).toMatch(/\d/), T);
  expect(await screen.findByTestId('cash-flow-card', {}, T)).toBeInTheDocument();
  expect(screen.getByTestId('avg-spend').textContent).toMatch(/\d/);
}, 240000);

test.each([
  ['nav-payees', /Kroger/],
  ['nav-rules', /rule/i],
  ['nav-schedules', /schedule/i],
  ['nav-settings', /settings/i],
])('more: %s opens Actual’s page', async (testId, text) => {
  const { user } = await openApp('#/more');
  await user.click(await screen.findByTestId(testId, {}, T));
  const page = await screen.findByTestId('actual-screen', {}, T);
  await waitFor(() => expect(page.textContent).toMatch(text), T);
}, 240000);
