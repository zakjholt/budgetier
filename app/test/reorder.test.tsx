// Reordering by drag and drop, driven from the keyboard (react-aria gives the
// same drag a screen reader or keyboard user gets; a finger uses press and
// hold). Checks the order Actual's engine stores.
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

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

async function go(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
}

async function categoryOrder(groupName: string) {
  const { data } = (await aqlQuery(
    q('categories').filter({ 'group.name': groupName, tombstone: false }).orderBy({ sort_order: 'asc' }).select(['name']),
  )) as { data: Array<{ name: string }> };
  return data.map(c => c.name);
}

function rowNames(list: HTMLElement) {
  return within(list).getAllByRole('row').map(r => r.textContent?.trim());
}

// Pick up a row by its grip, move the drop target with the arrow keys, drop.
async function pickUp(name: string) {
  const grip = screen.getByRole('button', { name: `Drag ${name}` });
  await waitFor(() => {
    act(() => grip.focus());
    expect(document.activeElement).toBe(grip);
  }, T);
  await app.user.keyboard('{Enter}');
  await waitFor(() => expect(document.querySelectorAll('[aria-roledescription="drop indicator"]').length).toBeGreaterThan(0), T);
}

// Move the drop target with the arrow keys until it is the named indicator.
async function dropAt(label: string) {
  for (let i = 0; i < 12 && document.activeElement?.getAttribute('aria-label') !== label; i++) {
    await app.user.keyboard('{ArrowDown}');
  }
  expect(document.activeElement?.getAttribute('aria-label')).toBe(label);
  await app.user.keyboard('{Enter}');
  await dragEnded();
}

async function keyboardDrag(name: string, steps: number) {
  await pickUp(name);
  for (let i = 0; i < steps; i++) await app.user.keyboard('{ArrowDown}');
  await app.user.keyboard('{Enter}');
  await dragEnded();
}

// react-aria finishes a keyboard drag after the drop settles; a new drag
// can't start before then.
async function dragEnded() {
  await waitFor(() => expect(document.querySelectorAll('[aria-roledescription="drop indicator"]')).toHaveLength(0), T);
}

async function groupOrder() {
  const { data } = (await aqlQuery(
    q('category_groups').filter({ is_income: false, tombstone: false }).orderBy({ sort_order: 'asc' }).select(['name']),
  )) as { data: Array<{ name: string }> };
  return data.map(g => g.name);
}

async function accountOrder(offbudget: boolean) {
  const { data } = (await aqlQuery(
    q('accounts').filter({ offbudget, closed: false, tombstone: false }).orderBy({ sort_order: 'asc' }).select(['name']),
  )) as { data: Array<{ name: string }> };
  return data.map(a => a.name);
}

test('move a category down within its group', async () => {
  const before = await categoryOrder('Usual Expenses');
  expect(before.length).toBeGreaterThan(3);
  await go('#/reorder/categories');
  const list = await screen.findByRole('grid', { name: 'Usual Expenses categories' }, T);
  expect(rowNames(list)).toEqual(before);
  await keyboardDrag(before[0], 2);
  const expected = [before[1], before[2], before[0], ...before.slice(3)];
  await waitFor(async () => expect(await categoryOrder('Usual Expenses')).toEqual(expected), T);
  await waitFor(() => expect(rowNames(screen.getByRole('grid', { name: 'Usual Expenses categories' }))).toEqual(expected), T);
  // The budget shows the new order too.
  await go('#/budget');
  await screen.findByTestId('to-budget', {}, T);
  const shown = screen
    .getAllByTestId(/^category-/)
    .map(el => el.getAttribute('data-testid')!.replace(/^category-/, ''))
    .filter(name => expected.includes(name));
  expect(shown).toEqual(expected);
}, 240000);

test('move a category into another group', async () => {
  const usual = await categoryOrder('Usual Expenses');
  const bills = await categoryOrder('Bills');
  const moving = usual[usual.length - 1];
  await go('#/reorder/categories');
  await screen.findByRole('grid', { name: 'Bills categories' }, T);
  await pickUp(moving);
  // Tab moves the drop target to the next list (Bills), arrows within it.
  await app.user.keyboard('{Tab}');
  await app.user.keyboard('{ArrowDown}');
  expect(document.activeElement?.getAttribute('aria-label')).toBe(`Insert before ${bills[0]}`);
  await app.user.keyboard('{Enter}');
  await dragEnded();
  await waitFor(async () => expect(await categoryOrder('Bills')).toEqual([moving, ...bills]), T);
  expect(await categoryOrder('Usual Expenses')).toEqual(usual.slice(0, -1));
}, 240000);

test('move a category group', async () => {
  const before = await groupOrder();
  await go('#/reorder/categories');
  await screen.findByRole('grid', { name: 'Category groups' }, T);
  expect(before).toHaveLength(2);
  await pickUp(before[0]);
  await dropAt(`Insert after ${before[1]}`);
  await waitFor(async () => expect(await groupOrder()).toEqual([before[1], before[0]]), T);
}, 240000);

test('move an account', async () => {
  const before = await accountOrder(false);
  expect(before.length).toBeGreaterThan(2);
  await go('#/more');
  await app.user.click(await screen.findByTestId('nav-reorder-accounts', {}, T));
  await screen.findByRole('grid', { name: 'On budget accounts' }, T);
  await keyboardDrag(before[0], 2);
  const expected = [before[1], before[2], before[0], ...before.slice(3)];
  await waitFor(async () => expect(await accountOrder(false)).toEqual(expected), T);
  await go('#/accounts');
  await screen.findByTestId('accounts-screen', {}, T);
  const shown = screen
    .getAllByTestId(/^account-/)
    .map(el => el.getAttribute('data-testid')!.replace(/^account-/, ''))
    .filter(name => expected.includes(name));
  expect(shown).toEqual(expected);
}, 240000);
