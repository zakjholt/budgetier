// Bulk changes show a preview first, can leave rows out, are kept in
// Recent changes, and can be undone from there through the same preview.
import { q } from '@actual-app/core/shared/query';
import { fireEvent } from '@testing-library/react';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const num = (el: HTMLElement) => Number((el.textContent ?? '').replace(/[^0-9.-]/g, ''));
const cell = (category: string, id: 'budgeted' | 'spent' | 'balance') =>
  within(screen.getByTestId(`category-${category}`)).getByTestId(id);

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

async function noDialogs() {
  await waitFor(() => expect((app.signal.store.getState() as { modals: { modalStack: unknown[] } }).modals.modalStack).toHaveLength(0), T);
}

test('copying last month shows each change first, and a row left out stays as it was', async () => {
  const { user } = app;
  await go('#/budget');
  await user.click(await screen.findByRole('button', { name: /next month/i }, T));
  await waitFor(() => expect(screen.getByTestId('next-step').dataset.step).toBe('fill'), T);
  const total = () => num(screen.getAllByTestId('total-budgeted')[0]);
  expect(total()).toBe(0);

  await user.click(within(screen.getByTestId('next-step')).getByTestId('month-tools'));
  await user.click(within(await screen.findByTestId('month-tools-sheet', {}, T)).getByRole('button', { name: /copy last month/i }));
  const sheet = await screen.findByTestId('preview-sheet', {}, T);
  const rows = within(sheet).getAllByTestId('preview-row');
  expect(rows.length).toBeGreaterThan(2);
  // Nothing has changed yet.
  expect(total()).toBe(0);

  // Leave the first one out.
  const left = rows[0].querySelector('.s-preview-name span')!.textContent!;
  await user.click(within(rows[0]).getByRole('checkbox'));
  expect(within(sheet).getByTestId('preview-confirm').textContent).toMatch(new RegExp(`Apply ${rows.length - 1} changes`));
  await user.click(within(sheet).getByTestId('preview-confirm'));
  await waitFor(() => expect(screen.queryByTestId('preview-sheet')).toBeNull(), T);
  await waitFor(() => expect(total()).not.toBe(0), T);
  expect(num(cell(left, 'budgeted'))).toBe(0);

  // The toast offers Undo and a link to the change.
  const toast = (await screen.findByText(/Copied last month/)).closest('.s-toast') as HTMLElement;
  expect(within(toast).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  await user.click(within(toast).getByRole('button', { name: 'See changes' }));
  const detail = await screen.findByTestId('change-detail', {}, T);
  expect(within(detail).getAllByTestId('preview-row')).toHaveLength(rows.length - 1);

  // Undo it from there, through the same preview.
  await user.click(within(detail).getByTestId('undo-entry'));
  const undo = await screen.findByTestId('preview-sheet', {}, T);
  expect(within(undo).getAllByTestId('preview-row')).toHaveLength(rows.length - 1);
  await user.click(within(undo).getByTestId('preview-confirm'));
  await waitFor(() => expect(screen.queryByTestId('preview-sheet')).toBeNull(), T);
  await waitFor(() => expect(within(screen.getByTestId('change-detail')).queryByTestId('undo-entry')).toBeNull(), T);

  // Recent changes lists both, the first marked undone.
  await go('#/changes');
  const list = await screen.findAllByTestId('change-entry', {}, T);
  expect(list[0].textContent).toMatch(/Undid: Copy last month/);
  expect(list[1].textContent).toMatch(/Undone/);
  await go('#/budget');
  await waitFor(() => expect(total()).toBe(0), T);
}, 240000);

test('a cancelled preview changes nothing, and sorting a group shows the new order', async () => {
  const { user } = app;
  await go('#/budget');
  const group = await screen.findByTestId('group-Usual Expenses', {}, T);
  const order = async () => {
    const { data } = (await aqlQuery(q('categories').filter({ 'group.name': 'Usual Expenses' }).select(['name', 'sort_order']))) as {
      data: Array<{ name: string; sort_order: number }>;
    };
    return data.sort((a, b) => a.sort_order - b.sort_order).map(c => c.name);
  };
  const before = await order();
  await noDialogs();
  await user.click(within(group).getByRole('button', { name: 'Usual Expenses options' }));
  await user.click(await screen.findByRole('button', { name: 'Sort Z to A' }, T));
  const sheet = await screen.findByTestId('preview-sheet', {}, T);
  const shown = within(within(sheet).getByTestId('preview-order')).getAllByRole('listitem').map(li => li.textContent);
  expect(shown.slice(before.length)).toEqual([...before].sort((a, b) => b.localeCompare(a)));
  await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByTestId('preview-sheet')).toBeNull(), T);
  expect(await order()).toEqual(before);

  await noDialogs();
  await user.click(within(screen.getByTestId('group-Usual Expenses')).getByRole('button', { name: 'Usual Expenses options' }));
  const sortBtn = await screen.findByRole('button', { name: 'Sort Z to A' }, T);
  await user.click(sortBtn);
  await user.click(within(await screen.findByTestId('preview-sheet', {}, T)).getByTestId('preview-confirm'));
  await waitFor(async () => expect(await order()).toEqual([...before].sort((a, b) => b.localeCompare(a))), T);
}, 240000);

test('clearing several transactions shows each one first and is kept in Recent changes', async () => {
  const { user } = app;
  const { data } = (await aqlQuery(q('accounts').filter({ offbudget: false, closed: false }).select(['id']))) as { data: Array<{ id: string }> };
  await noDialogs();
  await go(`#/accounts/${data[0].id}`);
  await screen.findByTestId('register', {}, T);
  for (const amount of ['3.21', '4.32']) {
    await user.click(screen.getByRole('button', { name: 'Add transaction' }));
    await screen.findByTestId('transaction-editor', {}, T);
    await user.type(screen.getByTestId('amount'), amount);
    await user.tab();
    await user.click(screen.getByTestId('save-transaction'));
    await screen.findByTestId('register', {}, T);
  }
  // A row's own amount is the first figure in its amount column.
  const row = (amount: string) =>
    screen.getAllByTestId('transaction').find(r => r.querySelector('.s-tx-amt .s-money')?.textContent?.replace('-', '') === amount)!;
  await waitFor(() => expect(row('4.32')).toBeTruthy(), T);
  fireEvent.contextMenu(within(row('3.21')).getAllByRole('button')[0]);
  const bar = await screen.findByTestId('bulk-bar', {}, T);
  await user.click(within(row('4.32')).getAllByRole('button')[0]);
  await waitFor(() => expect(bar.textContent).toMatch(/2 selected/), T);
  await user.click(within(bar).getByRole('button', { name: 'Cleared' }));
  const sheet = await screen.findByTestId('preview-sheet', {}, T);
  expect(within(sheet).getAllByTestId('preview-row')).toHaveLength(2);
  await user.click(within(sheet).getByTestId('preview-confirm'));
  await waitFor(() => expect(screen.queryByTestId('bulk-bar')).toBeNull(), T);
  await go('#/changes');
  await user.click(await screen.findByRole('tab', { name: 'Transactions' }, T));
  expect((await screen.findAllByTestId('change-entry', {}, T))[0].textContent).toMatch(/cleared on 2 transactions/);
}, 240000);
