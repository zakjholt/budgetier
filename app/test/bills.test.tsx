// Bills, one list by date: add a bill in Budgetier's form (with money set
// aside for it), see a late bill counted on More, link its late payment from
// the sheet, read a bill's page, and take a wrong link off a charge.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import { fireEvent } from '@testing-library/react';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { setBillCategory } from '../src/screens/bills/findBills';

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
  // A one-off bill that was paid is over too, so it's under Ended and not Late.
  const internet = await billFor('Signal Internet');
  await within(bills).findByTestId(`bill-${internet.id}`, {}, T);
  expect(within(bills).getAllByTestId(`bill-${internet.id}`)).toHaveLength(1);
}, 240000);

test('skipping a bill can be undone from its toast, and shows in Recent changes', async () => {
  const account = await idOf('accounts', 'Bank of America');
  const payee = (await send('payee-create', { name: 'Signal Phone' })) as string;
  const start = monthUtils.addDays(monthUtils.currentDay(), 4);
  await send('schedule/create', {
    schedule: { name: null, posts_transaction: false },
    conditions: [
      { op: 'is', field: 'payee', value: payee },
      { op: 'is', field: 'account', value: account },
      { op: 'is', field: 'amount', value: -6500 },
      { op: 'isapprox', field: 'date', value: { start, frequency: 'monthly', interval: 1, patterns: [], skipWeekend: false, weekendSolveMode: 'after', endMode: 'never' } },
    ],
  } as never);
  const bill = await billFor('Signal Phone');
  expect(bill.next_date).toBe(start);

  const { user } = await openApp(`#/bills/${bill.id}`);
  const page = await screen.findByTestId('bill-screen', {}, T);
  await user.click(within(page).getByTestId('bill-skip'));
  await waitFor(async () => expect((await billFor('Signal Phone')).next_date! > start).toBe(true), T);
  const toast = (await screen.findByText(/Skipped this Signal Phone/, {}, T)).closest('.s-toast') as HTMLElement;
  await user.click(within(toast).getByRole('button', { name: 'Undo' }));
  await waitFor(async () => expect((await billFor('Signal Phone')).next_date).toBe(start), T);

  await openApp('#/changes');
  const list = await screen.findAllByTestId('change-entry', {}, T);
  expect(list[0].textContent).toMatch(/Undid: Skipped Signal Phone/);
  expect(list[1].textContent).toMatch(/Skipped Signal Phone/);
  expect(list[1].textContent).toMatch(/Undone/);
}, 240000);

test('a payment added for a late bill can be undone from Recent changes', async () => {
  const account = await idOf('accounts', 'Bank of America');
  const payee = (await send('payee-create', { name: 'Signal Gas' })) as string;
  const due = monthUtils.subDays(monthUtils.currentDay(), 2);
  await send('schedule/create', {
    schedule: { name: null, posts_transaction: false },
    conditions: [
      { op: 'is', field: 'payee', value: payee },
      { op: 'is', field: 'account', value: account },
      { op: 'is', field: 'amount', value: -4200 },
      { op: 'is', field: 'date', value: due },
    ],
  } as never);
  const bill = await billFor('Signal Gas');
  const payments = async () =>
    ((await aqlQuery(q('transactions').filter({ schedule: bill.id }).select(['id', 'amount']))) as { data: Array<{ id: string; amount: number }> }).data;

  const { user } = await openApp('#/bills');
  await user.click(await screen.findByTestId(`bill-${bill.id}`, {}, T));
  const sheet = await screen.findByTestId('late-bill', {}, T);
  await user.click(within(sheet).getByTestId('post-bill'));
  await waitFor(async () => expect((await payments()).map(p => p.amount)).toEqual([-4200]), T);

  await openApp('#/changes');
  const entry = (await screen.findAllByTestId('change-entry', {}, T))[0];
  expect(entry.textContent).toMatch(/Added the Signal Gas payment/);
  await user.click(entry);
  const detail = await screen.findByTestId('change-detail', {}, T);
  await user.click(within(detail).getByTestId('undo-entry'));
  const undo = await screen.findByTestId('preview-sheet', {}, T);
  await user.click(within(undo).getByTestId('preview-confirm'));
  await waitFor(async () => expect(await payments()).toEqual([]), T);
  await waitFor(async () => expect((await billFor('Signal Gas')).next_date).toBe(due), T);
}, 240000);

test('rules made by bills show in Rules, labelled, and open their bill', async () => {
  const bill = await billFor('Signal Phone');
  const { user } = await openApp('#/rules');
  const page = await screen.findByTestId('rules-screen', {}, T);
  const row = await within(page).findByTestId(`bill-rule-${bill.id}`, {}, T);
  expect(page.textContent).toMatch(/From bills/);
  expect(row.textContent).toMatch(/From Signal Phone in Bank of America/);
  expect(row.textContent).toMatch(/Links to the Signal Phone bill/);
  await user.click(row);
  await screen.findByTestId('bill-screen', {}, T);
}, 240000);

test('a bill due next month counts next month’s money, and Fix opens that month', async () => {
  const account = await idOf('accounts', 'Bank of America');
  const food = await idOf('categories', 'Food');
  const { data: groups } = (await aqlQuery(q('categories').filter({ id: food }).select('group'))) as { data: Array<{ group: string }> };
  const category = (await send('category-create', { name: 'Signal Mortgage', groupId: groups[0].group })) as string;
  const next = monthUtils.addMonths(monthUtils.currentMonth(), 1);
  // Nothing in it this month; next month has the first bill's money and part of the second's.
  await send('budget/budget-amount', { month: monthUtils.currentMonth(), category, amount: 0 });
  await send('budget/budget-amount', { month: next, category, amount: 150000 });
  const due = monthUtils.firstDayOfMonth(next);
  const make = async (name: string, amount: number) => {
    const payee = (await send('payee-create', { name })) as string;
    await send('schedule/create', {
      schedule: { name: null, posts_transaction: false },
      conditions: [
        { op: 'is', field: 'payee', value: payee },
        { op: 'is', field: 'account', value: account },
        { op: 'is', field: 'amount', value: -amount },
        { op: 'is', field: 'date', value: due },
      ],
    } as never);
    const bill = await billFor(name);
    await setBillCategory(bill.id, category);
    return bill;
  };
  const first = await make('Signal Lender', 120000);
  const second = await make('Signal Escrow', 50000);

  const { user } = await openApp('#/bills');
  const page = await screen.findByTestId('bills-screen', {}, T);
  await waitFor(() => expect(within(page).getByTestId(`bill-${first.id}`).textContent).toMatch(/Ready/), T);
  // The second shares what's left of next month's 1,500.00 after the first: 300.00, so 200.00 short (or 300.00 saved, past 30 days).
  await waitFor(() => expect(within(page).getByTestId(`bill-${second.id}`).textContent).toMatch(/Short\s*\$?200\.00|\$?300\.00\s*saved/), T);

  const fix = within(page).queryByTestId('bills-fix');
  if (monthUtils.differenceInCalendarDays(due, monthUtils.currentDay()) < 30 && fix) {
    await user.click(fix);
    const month = await screen.findByTestId('month', {}, T);
    await waitFor(() => expect(month.textContent?.toLowerCase()).toContain(monthUtils.format(next, 'MMM yyyy').toLowerCase()), T);
  }
}, 240000);
