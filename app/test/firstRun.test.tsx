// A brand-new user's first run: from the welcome screen, a budget on this
// phone opens on Get started, which adds the first account with Budgetier's
// own sheet, gives the money a job in one list, and asks for a first spend.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { act, renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const num = (el: HTMLElement) => Number((el.textContent ?? '').replace(/[^0-9.-]/g, ''));
const card = () => screen.getByTestId('next-step');

let app: Awaited<ReturnType<typeof renderApp>>;

beforeAll(async () => {
  app = await renderApp('#/');
  await screen.findByTestId('budget-files', {}, { timeout: 60000 });
}, 240000);

afterAll(() => app?.unmount());
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

test('the welcome screen offers three equal ways in, and On this phone opens a new budget', async () => {
  const { user } = app;
  // Reach the welcome screen as a fresh install would: signed out, with no server.
  await user.click(within(screen.getByTestId('budget-files')).getByRole('button', { name: 'Sign out' }));
  await user.click(await screen.findByRole('button', { name: 'Use a different server' }, T));
  const setup = await screen.findByTestId('server-setup', {}, T);
  // The server screen explains what a server is, and offers no demo or phone-only buttons of its own.
  const explainer = within(setup).getByTestId('server-explainer');
  if (!/program you run yourself/.test(explainer.textContent ?? '')) await user.click(within(explainer).getByRole('button', { name: /What’s an Actual server/ }));
  expect(explainer.textContent).toMatch(/program you run yourself/);
  expect(within(setup).queryByRole('button', { name: 'Try the demo budget' })).toBeNull();
  await user.click(within(setup).getByRole('button', { name: 'Back' }));

  const welcome = await screen.findByTestId('welcome', {}, T);
  for (const id of ['start-local', 'start-server', 'start-demo']) expect(within(welcome).getByTestId(id)).toBeTruthy();
  await user.click(within(welcome).getByTestId('start-local'));

  // No budget list to pick from: the new budget opens on Get started.
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
  await waitFor(() => expect(card().dataset.step).toBe('start-account'), T);
  expect(card().textContent).toMatch(/Get started · 1 of 3/);
  expect(screen.queryByRole('button', { name: /Copy last month/ })).toBeNull();
}, 240000);

test('the first account comes from Budgetier’s sheet and stays on the budget', async () => {
  const { user } = app;
  await user.click(within(card()).getByTestId('start-add-account'));
  const sheet = await screen.findByTestId('add-account-sheet', {}, T);
  expect((within(sheet).getByTestId('add-account-name') as HTMLInputElement).value).toBe('Checking');
  // No server here, so no bank to link.
  expect(within(sheet).queryByTestId('add-account-link-bank')).toBeNull();
  await user.type(within(sheet).getByTestId('add-account-balance'), '2500');
  await user.click(within(sheet).getByTestId('add-account-submit'));
  await waitFor(() => expect(screen.queryByTestId('add-account-sheet')).toBeNull(), T);

  const { data } = (await aqlQuery(q('accounts').select(['name', 'offbudget']))) as { data: Array<{ name: string; offbudget: boolean }> };
  expect(data).toEqual([expect.objectContaining({ name: 'Checking', offbudget: false })]);
  await waitFor(() => expect(num(screen.getByTestId('to-budget'))).toBe(2500), T);
  await waitFor(() => expect(card().dataset.step).toBe('start-job'), T);
  expect(window.location.hash).toBe('#/budget');
}, 240000);

test('Give it a job takes normal decimals and saves every amount as one change', async () => {
  const { user } = app;
  await user.click(within(card()).getByTestId('start-give-job'));
  const assign = await screen.findByTestId('assign-screen', {}, T);
  await waitFor(() => expect(num(within(assign).getByTestId('assign-left'))).toBe(2500), T);

  const food = within(assign).getByTestId('assign-input-Food');
  await user.type(food, '400');
  await act(async () => food.blur());
  await waitFor(() => expect(num(within(assign).getByTestId('assign-left'))).toBe(2100), T);
  await user.click(within(assign).getByTestId('assign-rest'));
  await waitFor(() => expect(num(within(assign).getByTestId('assign-left'))).toBe(0), T);
  await user.click(within(assign).getByTestId('assign-done'));

  await screen.findByTestId('to-budget', {}, T);
  await waitFor(() => expect(num(screen.getByTestId('to-budget'))).toBe(0), T);
  const month = Number(monthUtils.currentMonth().replace('-', ''));
  const { data } = (await aqlQuery(q('zero_budgets').filter({ month, amount: { $ne: 0 } }).select(['category.name', 'amount']))) as {
    data: Array<{ 'category.name'?: string; category?: { name: string }; amount: number }>;
  };
  expect(data.map(r => r.amount).sort((a, b) => a - b)).toEqual([40000, 210000]);
  await waitFor(() => expect(card().dataset.step).toBe('start-spend'), T);
}, 240000);

test('after the first spend the card says you’re set up, then hands over to the usual steps', async () => {
  const { user } = app;
  const { data: accounts } = (await aqlQuery(q('accounts').select(['id']))) as { data: Array<{ id: string }> };
  const { data: cats } = (await aqlQuery(q('categories').filter({ name: 'Food' }).select(['id']))) as { data: Array<{ id: string }> };
  await send('transactions-batch-update', {
    added: [{ id: crypto.randomUUID(), account: accounts[0].id, amount: -2340, date: monthUtils.currentDay(), category: cats[0].id }],
  } as never);
  await waitFor(() => expect(card().dataset.step).toBe('start-finished'), T);
  await user.click(within(card()).getByTestId('start-finish'));
  await waitFor(() => expect(card().dataset.step).not.toMatch(/^start-/), T);

  // In the budget's first month, Month tools has nothing to copy or average.
  await user.click(within(card()).getByTestId('month-tools'));
  const tools = await screen.findByTestId('month-tools-sheet', {}, T);
  expect(within(tools).queryByRole('button', { name: /Copy last month/ })).toBeNull();
  expect(within(tools).queryByRole('button', { name: /3 month average/ })).toBeNull();
}, 240000);

test('Accounts adds accounts with the same sheet, from its + menu', async () => {
  const { user } = app;
  act(() => {
    window.location.hash = '#/accounts';
  });
  await screen.findByTestId('accounts-screen', {}, T);
  await user.click(screen.getByRole('button', { name: 'Add account or group' }));
  const menu = await screen.findByTestId('add-account-menu', {}, T);
  await user.click(within(menu).getByRole('button', { name: 'Add an account' }));
  const sheet = await screen.findByTestId('add-account-sheet', {}, T);
  await user.click(within(sheet).getByRole('button', { name: 'Credit card' }));
  expect((within(sheet).getByTestId('add-account-name') as HTMLInputElement).value).toBe('Credit card');
  await user.type(within(sheet).getByTestId('add-account-balance'), '300');
  await user.click(within(sheet).getByTestId('add-account-submit'));
  // A new account from Accounts opens its register, and a card's balance is what you owe.
  await screen.findByTestId('register', {}, T);
  const { data } = (await aqlQuery(q('transactions').filter({ 'account.name': 'Credit card' }).select(['amount']))) as { data: Array<{ amount: number }> };
  expect(data.map(r => r.amount)).toEqual([-30000]);
}, 240000);
