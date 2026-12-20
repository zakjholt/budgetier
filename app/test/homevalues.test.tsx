// Home values from end to end with the demo budget: a RentCast key is pasted
// on More › Home values, an off-budget account starts tracking its address,
// the estimate becomes one adjustment in that account, a big change waits for
// an OK, checks on their own respect the month's schedule and the free limit,
// and a home kept by hand updates from the value typed in. RentCast is a
// stand-in here.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { AUTO_CHECKS, balanceOf, loadHome, loadUsage, needsYou, PAYEE_NAME, saveHome, USAGE_ID } from '../src/homevalues/homes';
import { setSearchTransportForTests, toSuggestions } from '../src/homevalues/addressSearch';
import { isConnected, resetConnectionForTests, setTransportForTests, type ApiResponse } from '../src/homevalues/rentcast';
import { checkDueHomes } from '../src/homevalues/useAutoCheck';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const ADDRESS = '1 Main St, Austin, TX 78701';

let app: Awaited<ReturnType<typeof renderApp>>;
let house: string;
let cabin: string;
const prices: Record<string, number> = { [ADDRESS]: 412000 };
const asked: string[] = [];

async function go(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
}

async function homeTransactions(account: string) {
  const { data } = (await aqlQuery(
    q('transactions').filter({ account }).select(['amount', 'notes', 'cleared', 'payee.name', 'category']),
  )) as { data: Array<{ amount: number; notes: string | null; cleared: boolean; 'payee.name': string | null; category: string | null }> };
  return data.filter(t => t['payee.name'] === PAYEE_NAME);
}

beforeAll(async () => {
  resetConnectionForTests();
  setSearchTransportForTests(async () => ({ features: [] }));
  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
  house = (await send('account-create', { name: 'Our house', balance: 400000, offBudget: true })) as string;
  cabin = (await send('account-create', { name: 'Lake cabin', balance: 150000, offBudget: true })) as string;
}, 120000);

afterAll(() => {
  setTransportForTests(null);
  setSearchTransportForTests(null);
  resetConnectionForTests();
  app?.unmount();
});

test('paste a RentCast key, track a home, and the estimate becomes one adjustment', async () => {
  const { user } = app;
  await go('#/more');
  await user.click(await screen.findByTestId('nav-home-values', {}, T));
  await screen.findByTestId('home-values', {}, T);

  // No key yet: the steps to make one, then a pasted key is kept in this browser.
  expect(await isConnected()).toBe(false);
  await user.type(await screen.findByTestId('rentcast-key', {}, T), 'rc-test-key');
  await user.click(screen.getByTestId('rentcast-save'));
  await screen.findByTestId('rentcast-connected', {}, T);
  expect(localStorage.getItem('budgetier.homevalues.key')).toBe('rc-test-key');

  // From here on RentCast is a stand-in.
  setTransportForTests(async (address): Promise<ApiResponse> => {
    asked.push(address);
    const price = prices[address];
    if (!price) return { status: 404, body: { message: 'No property found' } };
    return {
      status: 200,
      body: {
        price,
        priceRangeLow: price - 30000,
        priceRangeHigh: price + 30000,
        subjectProperty: { formattedAddress: address },
        comparables: [{}, {}, {}],
      },
    };
  });

  await user.click(screen.getByTestId('home-add'));
  await screen.findByTestId('home-setup', {}, T);
  const accountSelect = screen.getByTestId('home-account') as HTMLSelectElement;
  // Only off-budget accounts that no bank keeps up to date can be picked.
  const options = [...accountSelect.options].map(o => o.textContent);
  expect(options).toEqual(expect.arrayContaining(['Our house', 'Lake cabin', 'New account']));
  await user.selectOptions(accountSelect, house);

  // An address RentCast doesn't know says so, and still counts as a check.
  await user.type(screen.getByTestId('home-address'), '9 Nowhere Rd');
  await user.click(screen.getByTestId('home-estimate'));
  await screen.findByText(/couldn’t find a value for that address/, {}, T);

  await user.clear(screen.getByTestId('home-address'));
  await user.type(screen.getByTestId('home-address'), ADDRESS);
  await user.click(screen.getByTestId('home-estimate'));
  await screen.findByTestId('home-preview', {}, T);
  expect(screen.getByTestId('home-preview-change').textContent).toMatch(/\$400,000 to \$412,000/);
  await user.click(screen.getByTestId('home-track'));

  await screen.findByTestId('home-detail', {}, T);
  await waitFor(async () => expect(await balanceOf(house)).toBe(41200000), T);
  const added = await homeTransactions(house);
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ amount: 1200000, cleared: true, category: null });
  expect(added[0].notes).toMatch(/RentCast: \$412,000, range \$382,000 to \$442,000/);

  const home = await loadHome(house);
  expect(home).toMatchObject({ address: ADDRESS, share: 100, source: 'rentcast', every: 'month', pending: null });
  expect(home?.checkedAt).toBeTruthy();
  expect(await loadUsage()).toBe(2);
  expect(asked).toEqual(['9 Nowhere Rd', ADDRESS]);
});

test('a change over 10% waits for an OK; a small one is left out on its own', async () => {
  const { user } = app;
  await go(`#/home-values/${house}`);
  await screen.findByTestId('home-detail', {}, T);

  // Check now with a jump from $412,000 to $500,000: nothing changes yet.
  prices[ADDRESS] = 500000;
  await user.click(screen.getByTestId('home-check'));
  await screen.findByTestId('home-pending', {}, T);
  expect(await balanceOf(house)).toBe(41200000);
  expect((await loadHome(house))?.pending?.balance).toBe(50000000);

  // More › Home values and the More row show it needs you.
  await go('#/more');
  expect((await screen.findByTestId('homes-count', {}, T)).textContent).toMatch(/1 needs you/);

  // Keeping the balance forgets the change.
  await go(`#/home-values/${house}`);
  await user.click(await screen.findByTestId('home-keep', {}, T));
  await waitFor(async () => expect((await loadHome(house))?.pending).toBeNull(), T);
  expect(await balanceOf(house)).toBe(41200000);

  // The next check asks again, and Use takes it.
  await user.click(await screen.findByTestId('home-check', {}, T));
  await user.click(await screen.findByTestId('home-accept', {}, T));
  await waitFor(async () => expect(await balanceOf(house)).toBe(50000000), T);
  expect(await homeTransactions(house)).toHaveLength(2);

  // On its own: not due until a month has passed, and a $50 change is left out.
  prices[ADDRESS] = 500050;
  const before = asked.length;
  await checkDueHomes();
  expect(asked.length).toBe(before);
  const home = (await loadHome(house))!;
  await saveHome(house, { ...home, checkedAt: Date.now() - 31 * 24 * 60 * 60 * 1000 });
  await checkDueHomes();
  expect(asked.length).toBe(before + 1);
  expect(await balanceOf(house)).toBe(50000000);
  expect(await homeTransactions(house)).toHaveLength(2);
  expect((await loadHome(house))?.estimate?.price).toBe(500050);

  // Checks on their own stop at 45 this month.
  const month = new Date().toISOString().slice(0, 7);
  await send('notes-save', { id: USAGE_ID, note: JSON.stringify({ month, count: AUTO_CHECKS }) });
  await saveHome(house, { ...(await loadHome(house))!, checkedAt: null });
  await checkDueHomes();
  expect(asked.length).toBe(before + 1);
});

const photon = (props: Array<Record<string, string>>) => ({ features: props.map(properties => ({ type: 'Feature', properties })) });

test('the address box suggests US addresses while typing, and a pick fills it in', async () => {
  const searched: string[] = [];
  setSearchTransportForTests(async text => {
    searched.push(text);
    return photon([
      { housenumber: '12', street: 'Oak Street', city: 'Austin', state: 'Texas', postcode: '78701', county: 'Travis County', country: 'United States' },
      { housenumber: '12', street: 'Oak Street', city: 'Austin', state: 'Texas', postcode: '78701' },
      { housenumber: '12', street: 'Oakwood Drive', town: 'Round Rock', state: 'Texas', postcode: '78664' },
      { name: 'Oak Hill', city: 'Austin', state: 'Texas' },
    ]);
  });
  const { user } = app;
  await go('#/home-values/new');
  await screen.findByTestId('home-setup', {}, T);
  const box = screen.getByTestId('home-address') as HTMLInputElement;
  await user.type(box, '12 Oak');
  const list = await screen.findByTestId('home-address-suggestions', {}, T);
  // Whole addresses only, written the way RentCast reads them, without repeats.
  expect(within(list).getAllByRole('button').map(b => b.querySelector('.s-suggest-label')?.textContent)).toEqual([
    '12 Oak Street, Austin, TX 78701',
    '12 Oakwood Drive, Round Rock, TX 78664',
  ]);
  // Typing is waited out, so one search for what was typed by the pause.
  expect(searched).toEqual(['12 Oak']);
  await user.click(within(list).getAllByRole('button')[1]);
  expect(box.value).toBe('12 Oakwood Drive, Round Rock, TX 78664');
  expect(screen.queryByTestId('home-address-suggestions')).toBeNull();
  await new Promise(r => setTimeout(r, 400));
  expect(searched).toEqual(['12 Oak']);
  setSearchTransportForTests(async () => ({ features: [] }));

  expect(toSuggestions(null)).toEqual([]);
  expect(toSuggestions(photon([{ housenumber: '5', street: 'Elm St', city: 'Reno', state: 'Nevada', postcode: '89501;89502' }]))[0].label).toBe(
    '5 Elm St, Reno, NV 89501',
  );
});

test('a home kept by hand: your share of the value typed in, and a reminder after 3 months', async () => {
  const { user } = app;
  await go('#/home-values/new');
  await screen.findByTestId('home-setup', {}, T);
  await user.selectOptions(screen.getByTestId('home-account'), cabin);
  await user.click(screen.getByRole('tab', { name: 'By hand' }));
  await user.type(screen.getByTestId('home-address'), 'Lake Rd');
  await user.clear(screen.getByTestId('home-share'));
  await user.type(screen.getByTestId('home-share'), '50');
  await user.type(screen.getByTestId('home-value'), '320,000');
  await user.click(screen.getByTestId('home-track'));

  await screen.findByTestId('home-detail', {}, T);
  await waitFor(async () => expect(await balanceOf(cabin)).toBe(16000000), T);
  expect((await homeTransactions(cabin))[0].notes).toMatch(/set by hand: \$320,000 \(your 50%\)/);
  expect(screen.queryByTestId('home-check')).toBeNull();

  await user.type(screen.getByTestId('home-hand-value'), '340000');
  await user.click(screen.getByTestId('home-hand-save'));
  await waitFor(async () => expect(await balanceOf(cabin)).toBe(17000000), T);

  const home = (await loadHome(cabin))!;
  expect(needsYou(home)).toBe(false);
  expect(needsYou({ ...home, updatedAt: Date.now() - 92 * 24 * 60 * 60 * 1000 })).toBe(true);

  // Stopping leaves the account and its history.
  await user.click(screen.getByTestId('home-stop'));
  await screen.findByTestId('home-values', {}, T);
  expect(await loadHome(cabin)).toBeNull();
  expect(await balanceOf(cabin)).toBe(17000000);
});

test('adding an off-budget account for a home offers to track its value, with that account picked', async () => {
  const { user } = app;
  const name = `Town house ${Math.floor(Math.random() * 9000) + 1000}`;
  await go('#/accounts');
  await user.click(await screen.findByRole('button', { name: 'Add account or group' }, T));
  await user.click(within(await screen.findByTestId('add-account-menu', {}, T)).getByRole('button', { name: 'Add an account' }));
  const sheet = await screen.findByTestId('add-account-sheet', {}, T);
  const field = within(sheet).getByTestId('add-account-name');
  await user.clear(field);
  await user.type(field, name);
  await user.type(within(sheet).getByTestId('add-account-balance'), '250000');
  // The offer shows only once the account is kept off budget.
  expect(within(sheet).queryByTestId('add-account-home')).toBeNull();
  await user.click(within(sheet).getByRole('button', { name: /More options/ }));
  await user.click(within(sheet).getByTestId('add-account-offbudget'));
  await user.click(within(sheet).getByTestId('add-account-home'));
  await user.click(within(sheet).getByTestId('add-account-submit'));

  // Home values opens with the new account already picked.
  await screen.findByTestId('home-setup', {}, T);
  const { data } = (await aqlQuery(q('accounts').filter({ name }).select(['id', 'offbudget']))) as { data: Array<{ id: string; offbudget: boolean }> };
  expect(data[0].offbudget).toBeTruthy();
  await waitFor(() => expect((screen.getByTestId('home-account') as HTMLSelectElement).value).toBe(data[0].id), T);
  expect((screen.getByTestId('home-account') as HTMLSelectElement).selectedOptions[0].textContent).toBe(name);
});
