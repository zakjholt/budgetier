// Budget end to end on the demo budget: month actions, categories and
// groups, moving money between categories, and switching budget type.
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { fireEvent } from '@testing-library/react';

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

const num = (el: HTMLElement) => Number((el.textContent ?? '').replace(/[^0-9.-]/g, ''));
const cell = (category: string, id: 'budgeted' | 'spent' | 'balance') =>
  within(screen.getByTestId(`category-${category}`)).getByTestId(id);

// Wait for any sheet that is still closing (Actual keeps it on the modal
// stack until its exit animation ends), so the next tap opens a new one.
async function noDialogs() {
  await waitFor(() => expect((app.signal.store.getState() as { modals: { modalStack: unknown[] } }).modals.modalStack).toHaveLength(0), T);
}

// Actual's balance sheets stay open after some actions; close them all.
async function closeAll() {
  const stack = () => (app.signal.store.getState() as { modals: { modalStack: unknown[] } }).modals.modalStack;
  await act(async () => {
    while (stack().length) app.signal.store.dispatch(closeModal());
  });
  await noDialogs();
}

async function tapInSheet(name: RegExp | string) {
  await app.user.click(await screen.findByRole('button', { name }, T));
}

async function monthMenu(label: RegExp | string) {
  await noDialogs();
  await app.user.click(screen.getByTestId('month'));
  await tapInSheet(label);
  await noDialogs();
}

test('month menu: set budgets to zero, then to the 3-month average', async () => {
  await go('#/budget');
  await screen.findByTestId('category-Food', {}, T);
  await waitFor(() => expect(num(screen.getAllByTestId('total-budgeted')[0])).not.toBe(0), T);

  await monthMenu(/set budgets to zero/i);
  await waitFor(() => expect(num(cell('Food', 'budgeted'))).toBe(0), T);
  await waitFor(() => expect(num(screen.getAllByTestId('total-budgeted')[0])).toBe(0), T);

  await monthMenu(/3 month average/i);
  await waitFor(() => expect(num(screen.getAllByTestId('total-budgeted')[0])).not.toBe(0), T);
}, 240000);

test('add a category to a group, rename it and hide it', async () => {
  const { user } = app;
  await go('#/budget');
  const group = await screen.findByTestId('group-Usual Expenses', {}, T);
  await user.click(within(group).getByRole('button', { name: 'Usual Expenses' }));
  await tapInSheet('Add category');
  const name = await screen.findByPlaceholderText(/category name/i, {}, T).catch(() => screen.findByRole('textbox', {}, T));
  await user.type(name, 'Coffee');
  await user.click(screen.getByRole('button', { name: 'Add' }));
  await screen.findByTestId('category-Coffee', {}, T);

  // Budget 15 into it.
  await user.click(cell('Coffee', 'budgeted'));
  const input = (await screen.findByTestId('amount-input', {}, T)) as HTMLInputElement;
  act(() => input.focus());
  // Like Actual on a phone, typed digits fill from the cents.
  fireEvent.change(input, { target: { value: '15.00' } });
  fireEvent.keyUp(input, { key: 'Enter' });
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBe(15), T);

  // Hide it from the category menu; it disappears unless hidden ones are shown.
  await noDialogs();
  await user.click(within(screen.getByTestId('category-Coffee')).getByRole('button', { name: 'Coffee' }));
  await tapInSheet('Hide');
  await waitFor(async () => {
    const { data } = (await aqlQuery(q('categories').filter({ name: 'Coffee' }).select(['hidden']))) as { data: Array<{ hidden: boolean }> };
    expect(data[0].hidden).toBe(true);
  }, T);
  // Actual's category sheet stays open after Hide; close it.
  act(() => {
    app.signal.store.dispatch(closeModal());
  });
  await noDialogs();
  await waitFor(() => expect(screen.queryByTestId('category-Coffee')).toBeNull(), T);
  await noDialogs();
  await user.click(screen.getByRole('button', { name: 'Budget menu' }));
  await tapInSheet('Show hidden categories');
  await screen.findByTestId('category-Coffee', {}, T);
  expect(screen.getByTestId('category-Coffee').className).toMatch(/hidden/);
}, 240000);

test('move money from one category to another', async () => {
  const { user } = app;
  await go('#/budget');
  await screen.findByTestId('category-Coffee', {}, T);
  const coffeeBefore = num(cell('Coffee', 'balance'));
  const foodBefore = num(cell('Food', 'balance'));

  await noDialogs();
  await user.click(cell('Coffee', 'balance'));
  await tapInSheet(/transfer to another category/i);
  const dialog = await screen.findByRole('dialog', { name: /Coffee/ }, T).catch(() => screen.getAllByRole('dialog').at(-1)!);
  const amount = within(dialog).getByRole('textbox') as HTMLInputElement;
  await user.clear(amount);
  // Enter with no destination opens Actual's category picker.
  await user.type(amount, '5.00{Enter}');
  const options = await screen.findAllByRole('option', {}, T);
  const food = options.find(o => /^\s*Food\b/.test(o.textContent ?? ''));
  expect(food).toBeTruthy();
  await user.click(food!);
  const transfer = await screen.findAllByRole('button', { name: 'Transfer' }, T);
  await user.click(transfer[transfer.length - 1]);

  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeCloseTo(coffeeBefore - 5, 2), T);
  await waitFor(() => expect(num(cell('Food', 'balance'))).toBeCloseTo(foodBefore + 5, 2), T);
}, 240000);

test('switch to tracking budget and back', async () => {
  const { user } = app;
  await go('#/settings/general');
  await user.click(await screen.findByRole('button', { name: /switch to tracking budgeting/i }, { timeout: 60000 }));
  await screen.findByRole('button', { name: /switch to envelope budgeting/i }, { timeout: 60000 });
  await go('#/budget');
  await screen.findByTestId('saved', {}, T);
  expect(screen.queryByTestId('to-budget')).toBeNull();

  await go('#/settings/general');
  await user.click(await screen.findByRole('button', { name: /switch to envelope budgeting/i }, { timeout: 60000 }));
  await screen.findByRole('button', { name: /switch to tracking budgeting/i }, { timeout: 60000 });
  await go('#/budget');
  await screen.findByTestId('to-budget', {}, T);
}, 240000);

test('cover overspending from another category, then turn on rollover', async () => {
  const { user } = app;
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  await go('#/budget');
  await screen.findByTestId('category-Coffee', {}, T);
  const { data } = await aqlQuery(q('categories').filter({ name: 'Coffee' }).select('id'));
  const coffee = (data as { id: string }[])[0].id;

  // Overspend Coffee by budgeting it below zero: its balance goes to -20.
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: coffee, amount: -3000 }));
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeLessThan(0), T);
  const owed = -num(cell('Coffee', 'balance'));
  const foodBefore = num(cell('Food', 'balance'));

  await noDialogs();
  await user.click(cell('Coffee', 'balance'));
  await tapInSheet(/cover overspending/i);
  // Actual's cover sheet opens its category picker for "From" right away.
  await screen.findByText(/cover this amount/i, {}, T);
  const options = await screen.findAllByRole('option', {}, T);
  await user.click(options.find(o => /^\s*Food\b/.test(o.textContent ?? ''))!);
  const transfer = await screen.findAllByRole('button', { name: 'Transfer' }, T);
  await user.click(transfer[transfer.length - 1]);

  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBe(0), T);
  await waitFor(() => expect(num(cell('Food', 'balance'))).toBeCloseTo(foodBefore - owed, 2), T);

  // Rollover overspending flips to its "remove" form once it is on.
  await closeAll();
  await user.click(cell('Coffee', 'balance'));
  await tapInSheet(/^rollover overspending/i);
  await closeAll();
  await user.click(cell('Coffee', 'balance'));
  await screen.findByRole('button', { name: /remove overspending rollover/i }, T);
  await tapInSheet(/remove overspending rollover/i);
  await closeAll();
  await user.click(cell('Coffee', 'balance'));
  await screen.findByRole('button', { name: /^rollover overspending/i }, T);
}, 240000);
