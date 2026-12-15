// Two devices on one sync server: Signal (this app) and a second device
// running desktop Actual's engine (test/harness/desktop-peer.cjs). Changes
// made in Signal must reach desktop Actual with the same numbers, and
// changes made on desktop must reach Signal.
import { q } from '@actual-app/core/shared/query';
import { fireEvent } from '@testing-library/react';

import { sync } from '@actual-app/web/src/app/appSlice';
import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { saveLink } from '../src/receipts/store';

import { desktop } from './harness/peer';
import { act, renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };

let app: Awaited<ReturnType<typeof renderApp>>;
let syncId: string;

const num = (el: HTMLElement) => Math.round(Number((el.textContent ?? '').replace(/[^0-9.-]/g, '')) * 100);
const cell = (category: string, id: 'budgeted' | 'spent' | 'balance') =>
  within(screen.getByTestId(`category-${category}`)).getByTestId(id);
const modalStack = () => (app.signal.store.getState() as { modals: { modalStack: unknown[] } }).modals.modalStack;

async function go(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
}

async function syncNow() {
  await act(async () => {
    await app.signal.store.dispatch(sync());
  });
  await waitFor(() => expect((app.signal.store.getState() as { app: { isSyncing?: boolean } }).app.isSyncing ?? false).toBe(false), T);
  // Give the server round trip a moment to settle.
  await new Promise(r => setTimeout(r, 1500));
}

beforeAll(async () => {
  app = await renderApp('#/');
  await screen.findByTestId('budget-files', {}, { timeout: 60000 });
  await app.user.click(screen.getByRole('button', { name: 'Create a budget' }));
  await screen.findByTestId('budget-screen', {}, { timeout: 60000 });
  syncId = (app.signal.store.getState() as { prefs: { local: { groupId: string } } }).prefs.local.groupId;
}, 240000);

afterAll(() => app?.unmount());
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

test('Signal changes reach desktop Actual with the same numbers', async () => {
  const { user } = app;
  expect(syncId).toBeTruthy();

  // An account with a starting balance of 1,000.
  await go('#/accounts');
  await user.click(await screen.findByRole('button', { name: 'Add account or group' }, T));
  await user.click(await screen.findByRole('button', { name: 'Add account' }, T));
  await user.click(await screen.findByRole('button', { name: /create a local account/i }, T));
  const name = await waitFor(() => document.querySelector<HTMLInputElement>('input[name="name"]') ?? Promise.reject(new Error('no field')), T);
  await user.type(name, 'Peer Checking');
  const balance = document.querySelector<HTMLInputElement>('input[name="balance"]')!;
  await user.clear(balance);
  await user.type(balance, '1000');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await waitFor(() => expect(screen.getByTestId('account-title').textContent).toContain('Peer Checking'), T);
  const { data } = (await aqlQuery(q('accounts').filter({ name: 'Peer Checking' }).select('id'))) as { data: Array<{ id: string }> };
  const accountId = data[0].id;

  // A 42.50 grocery purchase.
  await go(`#/transactions/new?account=${accountId}&category=Food`);
  await screen.findByTestId('transaction-editor', {}, T);
  await user.type(screen.getByTestId('amount'), '42.50');
  await user.tab();
  await user.click(screen.getByTestId('save-transaction'));
  await screen.findByTestId('register', {}, T);

  // Budget 300 for Food.
  await go('#/budget');
  await screen.findByTestId('category-Food', {}, T);
  await waitFor(() => expect(modalStack()).toHaveLength(0), T);
  await user.click(screen.getByTestId('category-Food'));
  await user.click(within(await screen.findByTestId('category-sheet', {}, T)).getByRole('button', { name: 'Change budgeted amount' }));
  const input = (await screen.findByTestId('amount-input', {}, T)) as HTMLInputElement;
  act(() => input.focus());
  fireEvent.change(input, { target: { value: '300.00' } });
  fireEvent.keyUp(input, { key: 'Enter' });
  await waitFor(() => expect(num(cell('Food', 'balance'))).toBe(25750), T);
  const signalToBudget = num(screen.getByTestId('to-budget'));

  await syncNow();
  const peer = await desktop(syncId);

  expect(peer.accounts).toContainEqual({ name: 'Peer Checking', balance: 95750 });
  const food = peer.categories.find(c => c.name === 'Food')!;
  expect(food).toEqual({ name: 'Food', budgeted: 30000, spent: -4250, balance: 25750 });
  expect(peer.toBudget).toBe(signalToBudget);
}, 300000);

test('desktop Actual changes reach Signal', async () => {
  const peer = await desktop(syncId, {
    write: { account: 'Peer Checking', amount: -1000, payee: 'Peer Cafe', category: 'Food', budget: 35000 },
  });
  expect(peer.categories.find(c => c.name === 'Food')).toMatchObject({ budgeted: 35000, spent: -5250 });

  await syncNow();
  await go('#/budget');
  await screen.findByTestId('category-Food', {}, T);
  await waitFor(() => expect(num(cell('Food', 'budgeted'))).toBe(35000), T);
  await waitFor(() => expect(num(cell('Food', 'spent'))).toBe(5250), T);
  expect(num(cell('Food', 'balance'))).toBe(peer.categories.find(c => c.name === 'Food')!.balance);
  expect(num(screen.getByTestId('to-budget'))).toBe(peer.toBudget);

  await go('#/accounts/onbudget');
  await waitFor(() => expect(screen.getAllByTestId('transaction').some(r => /Peer Cafe/.test(r.textContent ?? ''))).toBe(true), T);
}, 300000);

test('a receipt linked on the phone reaches the other device', async () => {
  const { data } = (await aqlQuery(q('transactions').filter({ amount: -4250 }).select('id'))) as { data: Array<{ id: string }> };
  const tx = data[0].id;
  const receipt = {
    messageId: 'g-sync', kind: 'order' as const, merchant: 'Corner Cafe', domain: 'squareup.com', orderId: '4K2Z1',
    date: '2026-12-01', total: 4250, subject: 'Your receipt from Corner Cafe', label: null, count: null,
  };
  await act(() => saveLink(tx, receipt));
  await syncNow();
  const peer = await desktop(syncId);
  const note = peer.receiptNotes.find(n => n.id === `receipt:${tx}`);
  expect(note && JSON.parse(note.note)).toMatchObject({ merchant: 'Corner Cafe', total: 4250, orderId: '4K2Z1' });
}, 300000);
