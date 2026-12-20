// Bills, one list by date: add a bill in Budgetier's form (with money set
// aside for it), see a late bill counted on More, link its late payment from
// the sheet, read a bill's page, and take a wrong link off a charge.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import { fireEvent } from '@testing-library/react';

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

async function idOf(table: string, name: string) {
  const { data } = (await aqlQuery(q(table).filter({ name }).select('id'))) as { data: Array<{ id: string }> };
  return data[0].id;
}

type Row = { id: string; name: string | null; next_date: string | null; rule: string; _payee: string; _amount: number; _date: unknown };
async function billFor(payeeName: string) {
  const payee = await idOf('payees', payeeName);
  const { data } = (await aqlQuery(q('schedules').filter({ _payee: payee }).select(['id', 'name', 'next_date', 'rule', '_payee', '_amount', '_date']))) as { data: Row[] };
  return data[0];
}

test('add a bill in Budgetier’s form, with its category and money set aside', async () => {
  const { user } = await openApp('#/bills');
  await screen.findByTestId('bills-screen', {}, T);
  await user.click(screen.getByRole('button', { name: 'Add a bill' }));
  const form = await screen.findByTestId('bill-form', {}, T);
  await user.type(within(form).getByTestId('bill-payee'), 'Signal Water');
  await user.type(within(form).getByTestId('bill-amount'), '60');
  await user.click(within(form).getByRole('tab', { name: '3 months' }));
  const next = monthUtils.addDays(monthUtils.currentDay(), 20);
  fireEvent.change(within(form).getByTestId('bill-date'), { target: { value: next } });
  const account = await idOf('accounts', 'Bank of America');
  const food = await idOf('categories', 'Food');
  await user.selectOptions(within(form).getByTestId('bill-account'), account);
  await user.selectOptions(within(form).getByTestId('bill-category'), food);
  // Less often than monthly, so setting money aside starts on.
  expect(within(form).getByTestId('bill-form-set-aside').getAttribute('aria-checked')).toBe('true');
  await user.click(within(form).getByTestId('bill-save'));

  await screen.findByTestId('bills-screen', {}, T);
  await waitFor(async () => expect(await billFor('Signal Water').catch(() => undefined)).toBeTruthy(), T);
  const bill = await billFor('Signal Water');
  expect(bill._amount).toBe(-6000);
  expect(bill._date).toMatchObject({ frequency: 'monthly', interval: 3, start: next });
  expect(bill.next_date).toBe(next);
  expect(bill.name).toBe('Signal Water');
  const rule = (await send('rule-get', { id: bill.rule })) as { actions: Array<{ op: string; field?: string; value: unknown }> };
  expect(rule.actions).toEqual(expect.arrayContaining([expect.objectContaining({ op: 'set', field: 'category', value: food })]));
  const { data } = (await aqlQuery(q('notes').filter({ id: food }).select('note'))) as { data: Array<{ note: string }> };
  expect(data[0].note).toMatch(/#template(-\d+)? schedule Signal Water/);

  // It shows on Bills, and its page says how payments link.
  await waitFor(() => expect(screen.getByTestId(`bill-${bill.id}`).textContent).toMatch(/Signal Water/), T);
  await user.click(screen.getByTestId(`bill-${bill.id}`));
  const page = await screen.findByTestId('bill-screen', {}, T);
  await waitFor(() => expect(within(page).getByTestId('bill-matching').textContent).toMatch(/A charge from Signal Water in Bank of America, of 60\.00, within 2 days of the date, links to this bill and goes to Food\./), T);
  await waitFor(() => expect(within(page).getByTestId('bill-set-aside').getAttribute('aria-checked')).toBe('true'), T);
  // Turning it off takes the goal away again.
  await user.click(within(page).getByTestId('bill-set-aside'));
  await waitFor(() => expect(within(page).getByTestId('bill-set-aside').getAttribute('aria-checked')).toBe('false'), T);
  const after = (await aqlQuery(q('notes').filter({ id: food }).select('note'))) as { data: Array<{ note: string }> };
  expect(after.data[0].note ?? '').not.toMatch(/schedule Signal Water/);
}, 240000);

const lateCount = () => Number(screen.queryByTestId('bills-count')?.textContent?.match(/\d+/)?.[0] ?? 0);

test('a late bill counts on More, and its late payment links from the sheet', async () => {
  await openApp('#/more');
  await screen.findByTestId('nav-bills', {}, T);
  // The demo budget may have late bills of its own.
  const { data: missed } = (await aqlQuery(q('schedules').filter({ completed: false, next_date: { $lt: monthUtils.currentDay() } }).select('id'))) as { data: unknown[] };
  await waitFor(() => expect(lateCount()).toBe(missed.length), T);
  const before = lateCount();
  const account = await idOf('accounts', 'Bank of America');
  const payee = (await send('payee-create', { name: 'Signal Internet' })) as string;
  const due = monthUtils.subDays(monthUtils.currentDay(), 5);
  await send('schedule/create', {
    schedule: { name: null, posts_transaction: false },
    conditions: [
      { op: 'is', field: 'payee', value: payee },
      { op: 'is', field: 'account', value: account },
      { op: 'is', field: 'amount', value: -14000 },
      { op: 'is', field: 'date', value: due },
    ],
  } as never);
  const bill = await billFor('Signal Internet');
  expect(bill.next_date).toBe(due);
  // Paid 3 days after the date, so Actual didn't link it.
  const charge = crypto.randomUUID();
  await send('transactions-batch-update', { added: [{ id: charge, account, payee, amount: -14000, date: monthUtils.addDays(due, 3) }] } as never);

  const { user } = await openApp('#/more');
  await waitFor(() => expect(lateCount()).toBe(before + 1), T);
  await user.click(screen.getByTestId('nav-bills'));
  await screen.findByTestId('bills-screen', {}, T);
  await user.click(await screen.findByTestId(`bill-${bill.id}`, {}, T));
  const sheet = await screen.findByTestId('late-bill', {}, T);
  const match = await within(sheet).findByTestId(`match-${charge}`, {}, T);
  expect(match.textContent).toMatch(/Same payee and amount, 3 days after the date/);
  await user.click(within(match).getByRole('button', { name: 'Link' }));
  await waitFor(async () => {
    const { data } = (await aqlQuery(q('transactions').filter({ id: charge }).select('schedule'))) as { data: Array<{ schedule: string | null }> };
    expect(data[0].schedule).toBe(bill.id);
  }, T);
  await waitFor(() => expect(screen.queryByTestId('late-bill')).toBeNull(), T);
  await openApp('#/more');
  await waitFor(() => expect(lateCount()).toBe(before), T);

  // The charge says which bill it paid, and the link can come off.
  await openApp(`#/transactions/${charge}`);
  const card = await screen.findByTestId('bill-link', {}, T);
  await waitFor(() => expect(card.textContent).toMatch(/Paid the Signal Internet bill/), T);
  await user.click(within(card).getByTestId('bill-unlink'));
  await user.click(await screen.findByTestId('save-transaction', {}, T));
  await waitFor(async () => {
    const { data } = (await aqlQuery(q('transactions').filter({ id: charge }).select('schedule'))) as { data: Array<{ schedule: string | null }> };
    expect(data[0].schedule).toBeNull();
  }, T);
}, 240000);

test('All schedules is gone: Actual’s schedules list opens Bills, with ended bills folded in', async () => {
  const bill = await billFor('Signal Water');
  await send('schedule/update', { schedule: { id: bill.id, completed: true } });
  const { user } = await openApp('#/settings/schedules');
  const bills = await screen.findByTestId('bills-screen', {}, T);
  expect(within(bills).queryByTestId('nav-schedules')).toBeNull();
  const ended = await within(bills).findByTestId('bills-ended', {}, T);
  expect(ended.textContent).toMatch(/Signal Water/);
  await user.click(ended);
  await within(bills).findByTestId(`bill-${bill.id}`, {}, T);
}, 240000);
