// Sorting new charges: the budget's "need a category" card opens one screen
// with every charge, those with a usual category ready to file in one tap,
// and the category picker suggests where this payee's money usually goes.
import { send } from '@actual-app/core/platform/client/connection';
import { currentDay } from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { fireEvent } from '@testing-library/react';

import { act, renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };

let app: Awaited<ReturnType<typeof renderApp>>;
const fresh: string[] = [crypto.randomUUID(), crypto.randomUUID()];
let food: string;

beforeAll(async () => {
  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });

  const accounts = (await aqlQuery(q('accounts').filter({ name: 'Bank of America' }).select('id'))).data as Array<{ id: string }>;
  const account = accounts[0].id;
  food = ((await aqlQuery(q('categories').filter({ name: 'Food' }).select('id'))).data as Array<{ id: string }>)[0].id;
  const payee = (await send('payee-create', { name: 'Testmart' })) as string;
  const today = currentDay();
  await act(async () => {
    await send('transactions-batch-update', {
      added: [
        // History: Testmart usually goes to Food.
        ...[1, 2, 3].map(i => ({ id: crypto.randomUUID(), account, payee, category: food, amount: -1000 * i, date: '2020-01-0' + i })),
        // Two new ones that need a category.
        { id: fresh[0], account, payee, amount: -3606, date: today },
        { id: fresh[1], account, payee, amount: -1250, date: today },
      ],
    } as never);
  });
}, 240000);

afterAll(() => app?.unmount());
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

const sortRow = (id: string) => screen.getByTestId(`sort-${id}`);

test('sort new charges on one screen: sure ones file in one tap, the payee carries, and Always waits here', async () => {
  const { user } = app;
  window.location.hash = '#/budget';
  await user.click(await screen.findByTestId('categorize', {}, T));
  await screen.findByTestId('sort-screen', {}, T);

  // Testmart went to Food 3 of 3 times, so both new ones are ready to file there.
  await waitFor(() => expect(within(sortRow(fresh[0])).getByTestId('sort-file').textContent).toBe('Food'), T);
  expect(within(sortRow(fresh[1])).getByTestId('sort-file').textContent).toBe('Food');

  // Tapping the charge opens the picker, with Testmart's history as the suggestion.
  await user.click(within(sortRow(fresh[0])).getByRole('button', { name: /Choose a category for Testmart/ }));
  const picker = await screen.findByTestId('category-picker', {}, T);
  const suggestion = await within(picker).findByTestId('suggestion-0', {}, T);
  expect(suggestion.textContent).toMatch(/Food/);
  expect(suggestion.textContent).toMatch(/Testmart went here 3 of the last 3 times/);
  await user.click(suggestion);
  await waitFor(() => expect(screen.queryByTestId('category-picker')).toBeNull(), T);

  // Filed: it leaves the list, and Always is asked here, once.
  await waitFor(() => expect(screen.queryByTestId(`sort-${fresh[0]}`)).toBeNull(), T);
  await waitFor(async () => {
    const { data } = await aqlQuery(q('transactions').filter({ id: fresh[0] }).select(['category']));
    expect((data as Array<{ category: string }>)[0].category).toBe(food);
  }, T);
  await waitFor(() => expect(screen.getByTestId('sort-ask').textContent).toMatch(/Always put Testmart in Food\?/), T);

  // The other Testmart now says it's like the one just sorted; Later sets it aside.
  expect(sortRow(fresh[1]).textContent).toMatch(/like the one you just sorted/);
  await user.click(within(sortRow(fresh[1])).getByTestId('sort-later'));
  await waitFor(() => expect(screen.getByText('Later')).toBeTruthy(), T);
  expect(within(sortRow(fresh[1])).queryByTestId('sort-later')).toBeNull();

  // One tap on the category files it too.
  await user.click(within(sortRow(fresh[1])).getByRole('button', { name: 'Back' }));
  await user.click(await within(sortRow(fresh[1])).findByTestId('sort-file', {}, T));
  await waitFor(async () => {
    const { data } = await aqlQuery(q('transactions').filter({ id: fresh[1] }).select(['category']));
    expect((data as Array<{ category: string }>)[0].category).toBe(food);
  }, T);
}, 240000);

test('the tidy form: a cleared switch, search in the picker, and quiet actions', async () => {
  const { user } = app;
  window.location.hash = '#/budget';
  await screen.findByTestId('to-budget', {}, T);
  window.location.hash = `#/transactions/${fresh[1]}`;
  await screen.findByTestId('transaction-editor', {}, T);
  await waitFor(() => expect(screen.getByTestId('payee-field').textContent).toMatch(/Testmart/), T);
  expect(screen.queryByTestId('categorize-queue')).toBeNull();

  const cleared = screen.getByTestId('cleared-field');
  const was = cleared.getAttribute('aria-checked');
  await user.click(cleared);
  await waitFor(() => expect(screen.getByTestId('cleared-field').getAttribute('aria-checked')).not.toBe(was), T);

  await user.click(screen.getByTestId('category-field'));
  const picker = await screen.findByTestId('category-picker', {}, T);
  await user.type(within(picker).getByRole('searchbox', { name: 'Search categories' }), 'gen');
  await waitFor(() => expect(within(picker).queryByTestId('pick-Food')).toBeNull(), T);
  expect(within(picker).getByTestId('pick-General')).toBeInTheDocument();
  await user.click(within(picker).getByRole('button', { name: 'Close' }));

  // Split, Duplicate and Delete sit in one quiet row, and no split box shows
  // until you ask for one.
  expect(screen.queryByTestId('splits')).toBeNull();
  expect(screen.getByTestId('add-split')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Duplicate/ })).toBeInTheDocument();
  expect(screen.getByTestId('delete-transaction').textContent).toMatch(/Delete/);
}, 240000);

test('pulling down from the top of a list screen syncs', async () => {
  window.location.hash = '#/budget';
  const budget = await screen.findByTestId('budget-screen', {}, T);
  const body = budget.querySelector('.s-screen-body') as HTMLElement;
  fireEvent.touchStart(body, { touches: [{ clientY: 10 }] });
  fireEvent.touchMove(body, { touches: [{ clientY: 120 }] });
  fireEvent.touchMove(body, { touches: [{ clientY: 220 }] });
  fireEvent.touchEnd(body, { touches: [] });
  await screen.findByTestId('pull-syncing', {}, T);
  await waitFor(() => expect(screen.queryByTestId('pull-syncing')).toBeNull(), T);

  // A short pull does nothing.
  fireEvent.touchStart(body, { touches: [{ clientY: 10 }] });
  fireEvent.touchMove(body, { touches: [{ clientY: 50 }] });
  fireEvent.touchEnd(body, { touches: [] });
  expect(screen.queryByTestId('pull-syncing')).toBeNull();
}, 240000);
