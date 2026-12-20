// Actual's own phone screens shown inside Signal: rule editor, schedule
// editor, settings, payees, account and category sheets. Drives them through
// the Signal app and checks what Actual's engine stores.
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { send } from '@actual-app/core/platform/client/connection';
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

async function rules() {
  return (await send('rules-get')) as Array<{ id: string; conditions: Array<{ field: string; op: string; value: unknown }>; actions: Array<{ field: string; op: string; value: unknown }> }>;
}

async function idOf(table: 'payees' | 'categories' | 'accounts', name: string) {
  const { data } = (await aqlQuery(q(table).filter({ name }).select('id'))) as { data: Array<{ id: string }> };
  return data[0].id;
}

test('create a rule in Actual\'s rule editor', async () => {
  const before = await rules();
  await go('#/rules');
  await app.user.click(await screen.findByRole('button', { name: 'Add a rule' }, T));
  const payee = await screen.findByRole('textbox', { name: 'Payee' }, T);
  await app.user.type(payee, 'Kroger');
  await app.user.click(await screen.findByRole('option', { name: /Kroger/ }, T));
  const inputs = screen.getAllByRole('combobox');
  const catInput = within(inputs[1]).queryByRole('textbox') ?? inputs[1].querySelector('input')!;
  await app.user.type(catInput as HTMLElement, 'Food');
  await app.user.click(await screen.findByRole('option', { name: /^Food$/ }, T));
  await app.user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(async () => expect((await rules()).length).toBe(before.length + 1), T);
  const kroger = await idOf('payees', 'Kroger');
  const food = await idOf('categories', 'Food');
  const rule = (await rules()).find(r => !before.some(b => b.id === r.id))!;
  expect(rule.conditions).toMatchObject([{ field: 'payee', op: 'is', value: kroger }]);
  expect(rule.actions).toMatchObject([{ field: 'category', op: 'set', value: food }]);
  // Back on the rules list, which says it in a sentence.
  await waitFor(() => expect(window.location.hash).toMatch(/rules$/), T);
  await screen.findByText('When the payee is Kroger, put it in Food.', {}, T);
}, 240000);

test('create a repeating schedule in Actual\'s schedule editor', async () => {
  await go('#/schedules');
  await app.user.click(await screen.findByRole('button', { name: 'Add a bill' }, T));
  const name = await screen.findByLabelText('Schedule Name', {}, T).catch(() => null);
  const nameInput = (name as HTMLInputElement | null) ?? (screen.getByText('Schedule Name').parentElement!.querySelector('input') as HTMLInputElement);
  await app.user.type(nameInput, 'Signal Rent');
  await app.user.type(screen.getByRole('textbox', { name: 'Payee' }), 'Kroger');
  await app.user.click(await screen.findByRole('option', { name: /^Kroger$/ }, T));
  await app.user.type(screen.getByRole('textbox', { name: 'Account' }), 'Bank of America');
  await app.user.click(await screen.findByRole('option', { name: /Bank of America/ }, T));
  const amountFor = document.querySelector('label[for="amount-field"]')!.getAttribute('for')!;
  const amount = (document.getElementById(amountFor) ?? document.querySelector(`#${amountFor} input`)) as HTMLInputElement;
  await app.user.clear(amount);
  await app.user.type(amount, '1200.00');
  await app.user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(async () => {
    const { data } = (await aqlQuery(
      q('schedules').filter({ name: 'Signal Rent' }).select(['_payee', '_account', '_amount', '_date']),
    )) as { data: Array<{ _payee: string; _account: string; _amount: number; _date: { frequency?: string } }> };
    expect(data).toHaveLength(1);
    expect(data[0]._payee).toBe(await idOf('payees', 'Kroger'));
    expect(data[0]._account).toBe(await idOf('accounts', 'Bank of America'));
    expect(Math.abs(data[0]._amount)).toBe(120000);
    expect(data[0]._date.frequency).toBe('monthly');
  }, T);
  // Back on Bills, which lists it.
  await waitFor(() => expect(screen.getByTestId('bills-screen').textContent).toMatch(/Signal Rent/), T);
}, 240000);

async function pref(name: string) {
  const { data } = (await aqlQuery(q('preferences').filter({ id: name }).select('value'))) as { data: Array<{ value: string }> };
  return data[0]?.value;
}

async function choose(rowId: string, sheetId: string, option: RegExp) {
  await app.user.click(await screen.findByTestId(rowId, {}, T));
  const sheet = await screen.findByTestId(sheetId, {}, T);
  const choice = within(sheet).getAllByRole('button').find(c => option.test(c.textContent ?? ''));
  expect(choice).toBeDefined();
  await app.user.click(choice!);
  await waitFor(() => expect(screen.queryByTestId(sheetId)).toBeNull(), T);
}

test('settings: number format changes how Signal shows amounts; date format and week start are saved', async () => {
  await go('#/preferences/format');
  await choose('format-number', 'number-format-sheet', /1\.000,33/);
  await waitFor(async () => expect(await pref('numberFormat')).toBe('dot-comma'), T);
  await waitFor(() => expect(screen.getByTestId('format-sample').textContent).toMatch(/1\.250,50/), T);
  await choose('format-date', 'date-format-sheet', /YYYY-MM-DD/);
  await waitFor(async () => expect(await pref('dateFormat')).toBe('yyyy-MM-dd'), T);
  await choose('format-week', 'week-start-sheet', /Monday/);
  await waitFor(async () => expect(await pref('firstDayOfWeekIdx')).toBe('1'), T);

  await go('#/accounts');
  const netWorth = await screen.findByTestId('net-worth', {}, T);
  await waitFor(() => expect(netWorth.textContent).toMatch(/\d,\d\d$/), T);
  const account = (await aqlQuery(q('accounts').filter({ name: 'Bank of America' }).select('id'))) as { data: Array<{ id: string }> };
  await go(`#/accounts/${account.data[0].id}`);
  await screen.findByTestId('register', {}, T);
  await waitFor(() => {
    const amounts = [...screen.getByTestId('register').querySelectorAll('.s-tx-amt .s-money')].map(el => el.textContent ?? '');
    expect(amounts.length).toBeGreaterThan(0);
    for (const a of amounts) expect(a).toMatch(/,\d\d$/);
  }, T);

  // Put them back for the other tests.
  await go('#/preferences/format');
  await choose('format-number', 'number-format-sheet', /1,000\.33/);
  await choose('format-date', 'date-format-sheet', /MM\/DD\/YYYY/);
  await choose('format-week', 'week-start-sheet', /Sunday/);
  await waitFor(async () => expect(await pref('numberFormat')).toBe('comma-dot'), T);
}, 240000);
