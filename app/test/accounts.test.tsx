// Accounts end to end: create a local account, add transactions, clear
// them, reconcile, and bulk delete, all through the Signal UI against
// Actual's real engine.
import { q } from '@actual-app/core/shared/query';
import { fireEvent } from '@testing-library/react';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const NAME = 'Signal Test Checking';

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

type Tx = { id: string; amount: number; cleared: boolean; reconciled: boolean; tombstone?: boolean };

async function accountId() {
  const { data } = (await aqlQuery(q('accounts').filter({ name: NAME }).select('id'))) as { data: Array<{ id: string }> };
  return data[0]?.id;
}

async function txs(account: string) {
  const { data } = (await aqlQuery(
    q('transactions').filter({ account }).select(['id', 'amount', 'cleared', 'reconciled']),
  )) as { data: Tx[] };
  return data;
}

async function addTx(amount: string) {
  const { user } = app;
  await user.click(screen.getByRole('button', { name: 'Add transaction' }));
  await screen.findByTestId('transaction-editor', {}, T);
  await user.type(screen.getByTestId('amount'), amount);
  await user.tab();
  await user.click(screen.getByTestId('save-transaction'));
  await screen.findByTestId('register', {}, T);
}

test('create a local account with a starting balance', async () => {
  const { user } = app;
  await go('#/accounts');
  const worth = () => Number(screen.getByTestId('net-worth').textContent!.replace(/[^0-9.-]/g, ''));
  await screen.findByTestId('net-worth', {}, T);
  // Wait for the spreadsheet to fill in the demo budget's net worth.
  const before = await waitFor(() => {
    const v = worth();
    if (!v) throw new Error('net worth not loaded');
    return v;
  }, T);

  await user.click(screen.getByRole('button', { name: 'Add account or group' }));
  await user.click(await screen.findByRole('button', { name: 'Add account' }, T));
  await user.click(await screen.findByRole('button', { name: /create a local account/i }, T));
  const name = await waitFor(() => {
    const el = document.querySelector<HTMLInputElement>('input[name="name"]');
    if (!el) throw new Error('no name field');
    return el;
  }, T);
  await user.type(name, NAME);
  const balance = document.querySelector<HTMLInputElement>('input[name="balance"]')!;
  await user.clear(balance);
  await user.type(balance, '500');
  await user.click(screen.getByRole('button', { name: 'Create' }));

  // Actual opens the new account's register.
  await waitFor(() => expect(screen.getByTestId('account-title').textContent).toContain(NAME), T);
  await waitFor(() => expect(screen.getByTestId('register-balance').textContent).toMatch(/500\.00/), T);

  await go('#/accounts');
  await waitFor(() => {
    const after = worth();
    expect(Math.round((after - before) * 100)).toBe(50000);
  }, T);
}, 240000);

test('add transactions, clear one, then reconcile and lock', async () => {
  const id = (await accountId())!;
  expect(id).toBeTruthy();
  await go(`#/accounts/${id}`);
  await screen.findByTestId('register', {}, T);

  await addTx('20');
  await addTx('5');
  await waitFor(() => expect(screen.getAllByTestId('transaction').length).toBe(3), T);
  await waitFor(() => expect(screen.getByTestId('register-balance').textContent).toMatch(/475\.00/), T);

  // Clear the 20.00 outflow from its row.
  const row = screen.getAllByTestId('transaction').find(r => /20\.00/.test(r.textContent ?? ''))!;
  const toggle = within(row).getByRole('button', { name: /cleared/i });
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(within(row).getByText('Pending')).toBeInTheDocument();
  // Today's day header sums its rows: the 500 starting balance, -20 and -5.
  expect(screen.getAllByTestId('day-total').some(d => /475\.00/.test(d.textContent ?? ''))).toBe(true);
  await app.user.click(toggle);
  await waitFor(async () => {
    const t = (await txs(id)).find(x => x.amount === -2000)!;
    expect(t.cleared).toBe(true);
  }, T);
  await waitFor(() => {
    const cleared = screen.getAllByTestId('transaction').find(r => /20\.00/.test(r.textContent ?? ''))!;
    expect(within(cleared).queryByText('Pending')).toBeNull();
  }, T);

  // Reconcile at the statement's balance: starting balance (cleared) minus 20.
  // The balance starts empty, so it can't be confirmed without typing it.
  await app.user.click(screen.getByRole('button', { name: 'More options' }));
  await app.user.click(await screen.findByRole('button', { name: 'Reconcile' }, T));
  const sheet = await screen.findByTestId('reconcile-sheet', {}, T);
  const amount = within(sheet).getByTestId('reconcile-amount') as HTMLInputElement;
  expect(amount.value).toBe('');
  expect(within(sheet).getByTestId('reconcile-start')).toBeDisabled();
  await app.user.type(amount, '480.00');
  await app.user.click(within(sheet).getByTestId('reconcile-start'));
  const bar = await screen.findByTestId('reconcile-bar', {}, T);
  await waitFor(() => expect(bar.textContent).toMatch(/all reconciled/i), T);
  await app.user.click(within(bar).getByRole('button', { name: 'Lock reconciled' }));
  await waitFor(async () => {
    const list = await txs(id);
    const cleared = list.filter(x => x.cleared);
    expect(cleared.length).toBe(2);
    for (const t of cleared) expect(t.reconciled).toBe(true);
    expect(list.find(x => x.amount === -500)!.reconciled).toBe(false);
  }, T);
  await waitFor(() => expect(screen.queryByTestId('reconcile-bar')).toBeNull(), T);
}, 240000);

test('a new charge is dated today, and closing with changes asks first', async () => {
  const { currentDay } = await import('@actual-app/core/shared/months');
  const id = (await accountId())!;
  await go(`#/accounts/${id}`);
  await screen.findByTestId('register', {}, T);
  const before = (await txs(id)).length;

  // Dated today, not with the last date entered.
  await app.user.click(screen.getByRole('button', { name: 'Add transaction' }));
  await screen.findByTestId('transaction-editor', {}, T);
  const date = screen.getByTestId('date-field') as HTMLInputElement;
  expect(date.value).toBe(currentDay());

  // Nothing typed: Close just closes.
  await app.user.click(screen.getByRole('button', { name: 'Close' }));
  await screen.findByTestId('register', {}, T);

  // Something typed: Close asks, Keep editing stays, Discard leaves nothing behind.
  await app.user.click(screen.getByRole('button', { name: 'Add transaction' }));
  await screen.findByTestId('transaction-editor', {}, T);
  await app.user.type(screen.getByTestId('amount'), '12');
  await app.user.tab();
  await app.user.click(screen.getByRole('button', { name: 'Close' }));
  const ask = await screen.findByTestId('discard-changes', {}, T);
  await app.user.click(within(ask).getByRole('button', { name: 'Keep editing' }));
  await waitFor(() => expect(screen.queryByTestId('discard-changes')).toBeNull(), T);
  expect(screen.getByTestId('transaction-editor')).toBeInTheDocument();
  await app.user.click(screen.getByRole('button', { name: 'Close' }));
  await app.user.click(within(await screen.findByTestId('discard-changes', {}, T)).getByRole('button', { name: 'Discard it' }));
  await screen.findByTestId('register', {}, T);
  expect((await txs(id)).length).toBe(before);
}, 240000);

test('reconcile with a difference creates an adjustment', async () => {
  const id = (await accountId())!;
  await go(`#/accounts/${id}?reconcile=47000`);
  const bar = await screen.findByTestId('reconcile-bar', {}, T);
  // Cleared is 480.00, bank says 470.00.
  await waitFor(() => expect(bar.textContent).toMatch(/10\.00/), T);
  await app.user.click(within(bar).getByRole('button', { name: 'Create adjustment' }));
  await waitFor(() => expect(screen.getByTestId('reconcile-bar').textContent).toMatch(/all reconciled/i), T);
  await waitFor(async () => {
    const list = await txs(id);
    expect(list.some(x => x.amount === -1000 && x.cleared)).toBe(true);
  }, T);
  await app.user.click(within(screen.getByTestId('reconcile-bar')).getByRole('button', { name: 'Exit' }));
}, 240000);

test('select several transactions and delete them', async () => {
  const id = (await accountId())!;
  await go(`#/accounts/${id}`);
  await screen.findByTestId('register', {}, T);
  await addTx('1');
  await addTx('2');
  const countBefore = (await txs(id)).length;

  // A row's own amount is the first figure in its amount column.
  const row = (amount: string) =>
    screen.getAllByTestId('transaction').find(r => r.querySelector('.s-tx-amt .s-money')?.textContent?.replace('-', '') === amount)!;
  fireEvent.contextMenu(within(row('1.00')).getAllByRole('button')[0]);
  const bar = await screen.findByTestId('bulk-bar', {}, T);
  await app.user.click(within(row('2.00')).getAllByRole('button')[0]);
  await waitFor(() => expect(bar.textContent).toMatch(/2 selected/), T);
  await app.user.click(within(bar).getByRole('button', { name: 'Delete' }));
  const del = await screen.findAllByRole('button', { name: 'Delete' }, T);
  await app.user.click(del[del.length - 1]);
  await waitFor(async () => expect((await txs(id)).length).toBe(countBefore - 2), T);
  await waitFor(() => expect(screen.queryByTestId('bulk-bar')).toBeNull(), T);
}, 240000);

test('close an empty account from its menu, then reopen it', async () => {
  const { send } = await import('@actual-app/core/platform/client/connection');
  const id = (await send('account-create', { name: 'Signal Old Savings', balance: 0 })) as unknown as string;
  // Actual deletes an account with no transactions instead of closing it, so
  // give it two that cancel out: the balance stays 0 and no transfer is needed.
  await send('transactions-batch-update', {
    added: [1000, -1000].map(amount => ({ id: crypto.randomUUID(), account: id, amount, date: '2026-12-01' })),
  } as never);
  const closed = async () =>
    ((await aqlQuery(q('accounts').filter({ id }).select('closed'))) as { data: Array<{ closed: boolean | number }> }).data[0]?.closed;
  const menu = async (item: string) => {
    // Tapping the account's name opens Actual's account menu.
    await app.user.click(await screen.findByTestId('account-title', {}, T));
    await app.user.click(await screen.findByRole('button', { name: item }, T));
  };

  await go(`#/accounts/${id}`);
  await screen.findByTestId('register', {}, T);
  await waitFor(() => expect(screen.getByTestId('account-title').textContent).toMatch(/Signal Old Savings/), T);
  await menu('Close account');
  const confirm = await screen.findAllByRole('button', { name: 'Close Account' }, T);
  await app.user.click(confirm[confirm.length - 1]);
  await waitFor(async () => expect(!!(await closed())).toBe(true), T);
  app.signal.store.dispatch(closeModal());

  await go('#/accounts');
  await go(`#/accounts/${id}`);
  await screen.findByText(/Closed: Signal Old Savings/, {}, T);
  // The menu reads the account when it opens; open it again until it has
  // caught up with the close.
  await waitFor(async () => {
    app.signal.store.dispatch(closeModal());
    await app.user.click(screen.getByTestId('account-title'));
    await screen.findByRole('button', { name: 'Reopen account' }, { timeout: 2000 });
  }, T);
  await app.user.click(screen.getByRole('button', { name: 'Reopen account' }));
  await waitFor(async () => expect(!!(await closed())).toBe(false), T);
}, 240000);
