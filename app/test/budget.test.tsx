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

// The cover screen starts with the best source picked; untick it to choose your own.
async function clearPicks(cover: HTMLElement) {
  const list = within(cover).getByRole('group', { name: /take it from/i });
  for (const b of within(list).queryAllByRole('button', { pressed: true })) await app.user.click(b);
  await waitFor(() => expect(within(list).queryAllByRole('button', { pressed: true })).toHaveLength(0));
}

// Tap a source on the cover screen, searching for it when it isn't one of
// the suggestions.
async function pickSource(cover: HTMLElement, name: string) {
  await clearPicks(cover);
  const shown = within(cover).queryByTestId(`source-${name}`);
  if (shown) return app.user.click(shown);
  await app.user.click(within(cover).getByRole('button', { name: /search \d+ more/i }));
  const sheet = await screen.findByTestId('cover-search', {}, T);
  await app.user.type(within(sheet).getByRole('textbox'), name);
  await app.user.click(within(sheet).getAllByRole('button').find(b => b.classList.contains('s-option'))!);
  await waitFor(() => expect(within(cover).getByTestId(`source-${name}`).getAttribute('aria-pressed')).toBe('true'));
}

// Open a category's sheet from its budget row.
/**
 * The demo budget's money left in each category runs out as the month goes
 * on, so late in a month a cover can have nowhere to take money from. This
 * gives a few categories money left for the test; the returned function puts
 * their budgets back.
 */
async function giveMoneyLeft(cats: Array<{ id: string; name: string }>, count = 4) {
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  const month = currentMonth();
  const changed: Array<{ id: string; budgeted: number }> = [];
  for (const c of cats) {
    if (changed.length >= count) break;
    if (!screen.queryByTestId(`category-${c.name}`)) continue;
    const balance = num(cell(c.name, 'balance'));
    if (balance >= 50) continue;
    const budgeted = num(cell(c.name, 'budgeted'));
    changed.push({ id: c.id, budgeted });
    await act(() => send('budget/budget-amount', { month, category: c.id, amount: Math.round((budgeted + 200 - balance) * 100) }));
  }
  for (const c of changed) {
    const name = cats.find(x => x.id === c.id)!.name;
    await waitFor(() => expect(num(cell(name, 'balance'))).toBeGreaterThanOrEqual(50), T);
  }
  return async () => {
    for (const c of changed) await act(() => send('budget/budget-amount', { month, category: c.id, amount: Math.round(c.budgeted * 100) }));
  };
}

async function openSheet(category: string) {
  await app.user.click(screen.getByTestId(`category-${category}`));
  return screen.findByTestId('category-sheet', {}, T);
}

async function closeSheet() {
  const sheet = screen.queryByTestId('category-sheet');
  if (sheet) await app.user.click(within(sheet).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);
}

// Open a category's sheet and pick one of its actions that leaves the sheet.
async function sheetAction(category: string, action: string | RegExp) {
  const sheet = await openSheet(category);
  await app.user.click(within(sheet).getByRole('button', { name: action }));
  await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);
}

// Type a new budgeted amount right in the category sheet.
async function budgetInSheet(category: string, amount: string) {
  const sheet = await openSheet(category);
  await app.user.click(within(sheet).getByRole('button', { name: 'Change budgeted amount' }));
  const input = (await screen.findByTestId('amount-input', {}, T)) as HTMLInputElement;
  fireEvent.change(input, { target: { value: amount } });
  return input;
}

// Pick a row in Move money, searching for it when it isn't suggested.
async function pickMoveRow(move: HTMLElement, name: string) {
  const shown = within(move).queryByTestId(`move-${name}`);
  if (!shown) {
    await app.user.click(within(move).getByRole('button', { name: /search \d+ more/i }));
    await app.user.type(within(move).getByRole('textbox', { name: 'Search categories' }), name);
  }
  await app.user.click(await within(move).findByTestId(`move-${name}`, {}, T));
  await waitFor(() => expect(within(move).getByTestId(`move-${name}`).getAttribute('aria-checked')).toBe('true'));
}

async function tapInSheet(name: RegExp | string) {
  await app.user.click(await screen.findByRole('button', { name }, T));
}

async function monthTools(label: RegExp | string) {
  await noDialogs();
  await app.user.click(await screen.findByTestId('month-tools', {}, T));
  const sheet = await screen.findByTestId('month-tools-sheet', {}, T);
  await app.user.click(within(sheet).getByRole('button', { name: label }));
  await waitFor(() => expect(screen.queryByTestId('month-tools-sheet')).toBeNull(), T);
  // Each tool shows its changes first.
  await app.user.click(within(await screen.findByTestId('preview-sheet', {}, T)).getByTestId('preview-confirm'));
  await waitFor(() => expect(screen.queryByTestId('preview-sheet')).toBeNull(), T);
}

test('month tools: set budgets to zero, then to the 3-month average', async () => {
  await go('#/budget');
  await screen.findByTestId('category-Food', {}, T);
  await waitFor(() => expect(num(screen.getAllByTestId('total-budgeted')[0])).not.toBe(0), T);

  await monthTools(/set every budget to zero/i);
  await waitFor(() => expect(num(cell('Food', 'budgeted'))).toBe(0), T);
  await waitFor(() => expect(num(screen.getAllByTestId('total-budgeted')[0])).toBe(0), T);

  await monthTools(/3 month average/i);
  await waitFor(() => expect(num(screen.getAllByTestId('total-budgeted')[0])).not.toBe(0), T);
}, 240000);

test('add a category to a group, rename it and hide it', async () => {
  const { user } = app;
  await go('#/budget');
  const group = await screen.findByTestId('group-Usual Expenses', {}, T);
  await user.click(within(group).getByRole('button', { name: 'Usual Expenses options' }));
  const groupSheet = await screen.findByTestId('group-options', {}, T);
  await user.type(within(groupSheet).getByTestId('group-new-category'), 'Coffee');
  await user.click(within(groupSheet).getByTestId('group-add-category'));
  await screen.findByTestId('category-Coffee', {}, T);

  // Budget 15 into it, typed right in its sheet.
  const input = await budgetInSheet('Coffee', '15');
  fireEvent.keyUp(input, { key: 'Enter' });
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBe(15), T);
  await waitFor(() => expect(screen.queryByTestId('amount-editor')).toBeNull(), T);
  await closeSheet();

  // Hide it from the category's options; it disappears unless hidden ones are shown.
  await noDialogs();
  const sheet = await openSheet('Coffee');
  await user.click(within(sheet).getByRole('button', { name: 'Rename, hide, notes and more' }));
  await user.click(await within(sheet).findByTestId('category-hide', {}, T));
  await waitFor(async () => {
    const { data } = (await aqlQuery(q('categories').filter({ name: 'Coffee' }).select(['hidden']))) as { data: Array<{ hidden: boolean }> };
    expect(data[0].hidden).toBe(true);
  }, T);
  await closeSheet();
  await waitFor(() => expect(screen.queryByTestId('category-Coffee')).toBeNull(), T);
  await noDialogs();
  await user.click(screen.getByRole('button', { name: 'Budget menu' }));
  await tapInSheet('Show hidden categories');
  await screen.findByTestId('category-Coffee', {}, T);
  expect(screen.getByTestId('category-Coffee').className).toMatch(/hidden/);
}, 240000);

test('move money from one category to another, in the sheet', async () => {
  const { user } = app;
  await go('#/budget');
  await screen.findByTestId('category-Coffee', {}, T);
  const coffeeBefore = num(cell('Coffee', 'balance'));
  const foodBefore = num(cell('Food', 'balance'));

  await noDialogs();
  const sheet = await openSheet('Coffee');
  await user.click(within(sheet).getByRole('button', { name: /^Move money/ }));
  const move = await screen.findByTestId('move-money', {}, T);
  // Moving out of Coffee, starting at nothing.
  expect(within(move).getByRole('tablist', { name: /out of or into Coffee/ })).toBeTruthy();
  expect(within(move).getByRole('tab', { name: 'Move out' }).getAttribute('aria-selected')).toBe('true');
  const amount = within(move).getByTestId('move-amount');
  await user.clear(amount);
  await user.type(amount, '5.00');
  await pickMoveRow(move, 'Food');
  await user.click(within(move).getByRole('button', { name: /^Move 5\.00 to Food$/ }));

  await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeCloseTo(coffeeBefore - 5, 2), T);
  await waitFor(() => expect(num(cell('Food', 'balance'))).toBeCloseTo(foodBefore + 5, 2), T);
  // It's in Recent changes, with Undo.
  await screen.findByText(/Moved 5\.00 from Coffee to Food\./, {}, T);
  await noDialogs();
}, 240000);

test('switch to tracking budget and back, with one confirm each way', async () => {
  const { user } = app;
  await go('#/preferences/budget-type');
  await user.click(await screen.findByTestId('budget-type-switch', {}, { timeout: 60000 }));
  const confirm = await screen.findByTestId('budget-type-confirm', {}, T);
  expect(confirm.textContent).toMatch(/every phone and computer/);
  await user.click(within(confirm).getByTestId('budget-type-confirm-switch'));
  await waitFor(() => expect(screen.getByTestId('budget-type-current').textContent).toMatch(/Tracking/), { timeout: 60000 });
  await go('#/budget');
  await screen.findByTestId('saved', {}, T);
  expect(screen.queryByTestId('to-budget')).toBeNull();

  await go('#/preferences/budget-type');
  await user.click(await screen.findByTestId('budget-type-switch', {}, { timeout: 60000 }));
  await user.click(within(await screen.findByTestId('budget-type-confirm', {}, T)).getByTestId('budget-type-confirm-switch'));
  await waitFor(() => expect(screen.getByTestId('budget-type-current').textContent).toMatch(/Envelope/), { timeout: 60000 });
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
  // The demo budget's spending is random, so Food can be out of money by
  // itself. Give it plenty, so it can cover Coffee whatever the day.
  const food = ((await aqlQuery(q('categories').filter({ name: 'Food' }).select('id'))).data as { id: string }[])[0].id;
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: food, amount: 1000000 }));
  await waitFor(() => expect(num(cell('Food', 'balance'))).toBeGreaterThan(owed), T);
  const foodBefore = num(cell('Food', 'balance'));

  await noDialogs();
  // The sheet offers one-tap cover; other sources open the step-by-step cover screen, for just Coffee.
  await sheetAction('Coffee', /choose other sources|cover overspending/i);
  const coverScreen = await screen.findByTestId('cover-screen', {}, T);
  await pickSource(coverScreen, 'Food');
  await user.click(within(coverScreen).getByRole('button', { name: /^Cover$/ }));

  await screen.findByTestId('category-Coffee', {}, T);
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBe(0), T);
  await waitFor(() => expect(num(cell('Food', 'balance'))).toBeCloseTo(foodBefore - owed, 2), T);

  // Rollover is a switch in the sheet.
  await closeAll();
  const sheet = await openSheet('Coffee');
  const rollover = within(sheet).getByRole('switch', { name: /roll overspending into next month/i });
  expect(rollover.getAttribute('aria-checked')).toBe('false');
  await user.click(rollover);
  await waitFor(() => expect(within(screen.getByTestId('category-sheet')).getByRole('switch', { name: /roll overspending/i }).getAttribute('aria-checked')).toBe('true'), T);
  await user.click(within(screen.getByTestId('category-sheet')).getByRole('switch', { name: /roll overspending/i }));
  await waitFor(() => expect(within(screen.getByTestId('category-sheet')).getByRole('switch', { name: /roll overspending/i }).getAttribute('aria-checked')).toBe('false'), T);
  await closeSheet();
}, 240000);

test('cover can take a set amount from a source instead of all it can', async () => {
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  await go('#/budget');
  await screen.findByTestId('category-Coffee', {}, T);
  const id = async (name: string) => ((await aqlQuery(q('categories').filter({ name }).select('id'))).data as { id: string }[])[0].id;
  const [coffee, food] = await Promise.all([id('Coffee'), id('Food')]);
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: food, amount: 1000000 }));
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: coffee, amount: -3000 }));
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeLessThan(-10), T);
  const owed = -num(cell('Coffee', 'balance'));

  await noDialogs();
  await sheetAction('Coffee', /choose other sources|cover overspending/i);
  const cover = await screen.findByTestId('cover-screen', {}, T);
  await pickSource(cover, 'Food');
  // Only Food is picked, so it would cover all of it; set 10.00 instead.
  await app.user.click(within(cover).getByTestId('cover-amounts'));
  const sheet = await screen.findByTestId('cover-amounts-sheet', {}, T);
  const field = within(sheet).getByTestId('cover-amount-Food');
  await app.user.clear(field);
  await app.user.type(field, '10');
  await app.user.click(within(sheet).getByTestId('cover-amounts-save'));
  await waitFor(() => expect(screen.queryByTestId('cover-amounts-sheet')).toBeNull(), T);
  expect(within(cover).getByTestId('take').textContent).toMatch(/10\.00/);
  expect(within(cover).getByTestId('covered').textContent).toMatch(/^10\.00 of/);
  await app.user.click(within(cover).getByRole('button', { name: /^Cover$/ }));

  await screen.findByTestId('category-Coffee', {}, T);
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeCloseTo(-(owed - 10), 2), T);
  // Put Coffee back where the other tests expect it.
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: coffee, amount: 0 }));
}, 240000);

test('cover suggests spending money, not savings, and starts with the best source picked', async () => {
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  await go('#/budget');
  await screen.findByTestId('category-Coffee', {}, T);
  const id = async (name: string) => ((await aqlQuery(q('categories').filter({ name }).select('id'))).data as { id: string }[])[0].id;
  const [coffee, savings] = await Promise.all([id('Coffee'), id('Savings')]);
  const savingsBudget = Math.round(num(cell('Savings', 'budgeted')) * 100);
  // Savings holds the most of any category, which used to put it first.
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: savings, amount: 90000000 }));
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: coffee, amount: -2000 }));
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeLessThan(0), T);
  await waitFor(() => expect(num(cell('Savings', 'balance'))).toBeGreaterThan(100000), T);

  await noDialogs();
  // The sheet's one-tap cover doesn't pick Savings either.
  const catSheet = await openSheet('Coffee');
  const quick = await within(catSheet).findByTestId('quick-cover', {}, T);
  expect(quick.textContent).not.toMatch(/Savings/);
  await app.user.click(within(catSheet).getByRole('button', { name: /choose other sources/i }));
  await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);
  const cover = await screen.findByTestId('cover-screen', {}, T);
  const list = within(cover).getByRole('group', { name: /take it from/i });
  // One source is already picked, so Cover is one tap; it isn't Savings.
  await waitFor(() => expect(within(list).getAllByRole('button', { pressed: true })).toHaveLength(1), T);
  expect(within(list).queryByTestId('source-Savings')).toBeNull();
  expect(within(cover).getByRole('button', { name: /^Cover$/ })).toBeEnabled();
  // Savings can still be found with search.
  await app.user.click(within(cover).getByRole('button', { name: /search \d+ more/i }));
  const sheet = await screen.findByTestId('cover-search', {}, T);
  expect(within(sheet).getByText('Savings')).toBeInTheDocument();
  await app.user.click(within(sheet).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByTestId('cover-search')).toBeNull(), T);
  await app.user.click(within(cover).getByRole('button', { name: /^Cover$/ }));
  await screen.findByTestId('category-Coffee', {}, T);
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBe(0), T);
  // Unspent rows read 0.00, never -0.00.
  expect(document.body.textContent).not.toMatch(/-0\.00/);
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: savings, amount: savingsBudget }));
}, 240000);

test('cover overspending one at a time, split across categories and found by search', async () => {
  const { user } = app;
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  await go('#/budget');
  await screen.findByTestId('category-Coffee', {}, T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const coffee = cats.find(c => c.name === 'Coffee')!;
  const other = cats.find(c => !['Coffee', 'Food'].includes(c.name))!;
  const putBack = await giveMoneyLeft(cats.filter(c => c.id !== coffee.id && c.id !== other.id));

  // Coffee is over by far more than any one category holds; the other is
  // over by a little.
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: coffee.id, amount: -5000000 }));
  const otherBalance = num(cell(other.name, 'balance'));
  const otherBudgeted = num(cell(other.name, 'budgeted'));
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: other.id, amount: Math.round((otherBudgeted - otherBalance - 7) * 100) }));
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeLessThan(-1000), T);
  await waitFor(() => expect(num(cell(other.name, 'balance'))).toBeLessThan(0), T);

  const balancesBefore = new Map(cats.map(c => [c.name, num(cell(c.name, 'balance'))]));
  await noDialogs();
  const card = await screen.findByTestId('next-step', {}, T);
  await waitFor(() => expect(card.dataset.step).toBe('cover'), T);
  expect(card.textContent).toMatch(/categories went over/);
  await user.click(within(card).getByRole('button', { name: /^Cover$/ }));
  const cover = await screen.findByTestId('cover-screen', {}, T);
  const steps = Number((await within(cover).findByText(/^1 of \d+$/, {}, T)).textContent!.split(' of ')[1]);
  expect(steps).toBeGreaterThanOrEqual(2);

  const coveredSoFar = () => Number((within(cover).getByTestId('covered').textContent ?? '').split(' of ')[0].replace(/[^0-9.-]/g, ''));
  const moved = new Map<string, number>();

  for (let step = 0; step < steps; step++) {
    await within(cover).findByText(`${step + 1} of ${steps}`, {}, T);
    const need = num(await within(cover).findByTestId('cover-need', {}, T));
    const title = (await within(cover).findByText(/ is over by$/, {}, T)).textContent!.replace(/ is over by$/, '');
    const list = within(cover).getByRole('group', { name: /take it from/i });

    if (title === 'Coffee') {
      // Split it: tap two suggested categories, then add one from search.
      await waitFor(() => expect(within(list).getAllByRole('button', { pressed: true }).length).toBeGreaterThan(0), T);
      await clearPicks(cover);
      const options = within(list).getAllByRole('button', { pressed: false }).filter(b => b.dataset.testid !== 'source-To budget');
      await user.click(options[0]);
      await user.click(options[1]);
      await user.click(within(cover).getByRole('button', { name: /search \d+ more/i }));
      const sheet = await screen.findByTestId('cover-search', {}, T);
      const first = within(sheet).getAllByRole('button').find(b => b.classList.contains('s-option'))!;
      const name = first.querySelector('span')!.textContent!;
      await user.type(within(sheet).getByRole('textbox'), name);
      await user.click(within(sheet).getAllByRole('button').find(b => b.classList.contains('s-option'))!);
      await waitFor(() => expect(screen.queryByTestId('cover-search')).toBeNull());
      const picked = within(list).getAllByRole('button', { pressed: true });
      expect(picked).toHaveLength(3);
      // Each gives all it has, since Coffee needs more than all three hold.
      for (const b of picked) {
        const n = b.dataset.testid!.replace('source-', '');
        moved.set(n, num(within(b).getByTestId('take')));
        expect(moved.get(n)).toBeCloseTo(num(within(b).getByText(/ left$/)), 2);
      }
      const total = [...moved.values()].reduce((a, b) => a + b, 0);
      expect(coveredSoFar()).toBeCloseTo(total, 2);
      expect(total).toBeLessThan(need);
    } else {
      // Tap suggestions until it is covered.
      for (const b of within(list).getAllByRole('button', { pressed: false })) {
        if (coveredSoFar() >= need) break;
        await user.click(b);
      }
      if (title === other.name) expect(coveredSoFar()).toBeCloseTo(need, 2);
    }
    const action = step < steps - 1 ? /^Cover and go to / : /^Cover$/;
    if (coveredSoFar() > 0) await user.click(within(cover).getByRole('button', { name: action }));
    else await user.click(within(cover).getByRole('button', { name: /^(Skip|Leave it) for now$/ }));
  }

  // Back on the budget: the other category is covered, Coffee got the
  // three categories' money, and each of them is at zero.
  await screen.findByTestId('category-Coffee', {}, T);
  // One toast for the whole cover, with one Undo.
  const toast = (await screen.findByText(/^Covered /, {}, T)).closest('.s-toast') as HTMLElement;
  expect(within(toast).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  await waitFor(() => expect(num(cell(other.name, 'balance'))).toBe(0), T);
  const total = [...moved.values()].reduce((a, b) => a + b, 0);
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeCloseTo(balancesBefore.get('Coffee')! + total, 2), T);
  for (const n of moved.keys()) await waitFor(() => expect(num(cell(n, 'balance'))).toBe(0), T);

  // The whole cover is one entry in Recent changes, and undoing it puts
  // every category back, not just the last move.
  await noDialogs();
  await go('#/changes');
  const entries = await screen.findAllByTestId('change-entry', {}, T);
  expect(entries[0].textContent).toMatch(/Cover \d+ categories/);
  await user.click(entries[0]);
  await user.click(await screen.findByTestId('undo-entry', {}, T));
  const undo = await screen.findByTestId('preview-sheet', {}, T);
  await user.click(within(undo).getByTestId('preview-confirm'));
  await waitFor(() => expect(screen.queryByTestId('preview-sheet')).toBeNull(), T);
  await go('#/budget');
  await screen.findByTestId('category-Coffee', {}, T);
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeCloseTo(balancesBefore.get('Coffee')!, 2), T);
  await waitFor(() => expect(num(cell(other.name, 'balance'))).toBeCloseTo(balancesBefore.get(other.name)!, 2), T);
  for (const n of moved.keys()) await waitFor(() => expect(num(cell(n, 'balance'))).toBeCloseTo(balancesBefore.get(n)!, 2), T);
  await putBack();
}, 240000);

test('one tap in the sheet covers overspending from the best source', async () => {
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  await go('#/budget');
  await screen.findByTestId('category-Coffee', {}, T);
  const coffee = ((await aqlQuery(q('categories').filter({ name: 'Coffee' }).select('id'))).data as { id: string }[])[0].id;
  await act(() => send('budget/budget-amount', { month: currentMonth(), category: coffee, amount: -1500 }));
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeLessThan(0), T);

  const before = num(cell('Coffee', 'balance'));

  await noDialogs();
  const sheet = await openSheet('Coffee');
  const quick = await within(sheet).findByTestId('quick-cover', {}, T);
  // "Cover 15.00 from Food": all of it, or as much as the best source has.
  const take = Number((quick.textContent ?? '').match(/Cover ([\d,.]+)/)![1].replace(/,/g, ''));
  await app.user.click(quick);
  await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);
  await waitFor(() => expect(num(cell('Coffee', 'balance'))).toBeCloseTo(before + take, 2), T);
  await screen.findByText(/^Covered /, {}, T);
}, 240000);

test('raising a budget past To budget takes the rest from a category by default', async () => {
  await go('#/budget');
  await screen.findByTestId('category-Coffee', {}, T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false }).select(['id', 'name']));
  const putBack = await giveMoneyLeft((data as { id: string; name: string }[]).filter(c => c.name !== 'Coffee'));
  await noDialogs();
  const toBudgetBefore = num(screen.getByTestId('to-budget'));
  const budgetedBefore = num(cell('Coffee', 'budgeted'));
  const target = budgetedBefore + Math.max(0, toBudgetBefore) + 10;

  await budgetInSheet('Coffee', target.toFixed(2));
  await screen.findByTestId('amount-short', {}, T);
  // Done takes the rest from the suggested category; keeping it over-budgeted is the other choice.
  await screen.findByTestId('amount-keep-over', {}, T);
  await app.user.click(await screen.findByRole('button', { name: /^Done, 10\.00 from / }, T));

  await waitFor(() => expect(num(cell('Coffee', 'budgeted'))).toBeCloseTo(target, 2), T);
  // To budget ends at zero, or where it was if it was already below.
  await waitFor(() => expect(num(screen.getByTestId('to-budget'))).toBeCloseTo(Math.min(toBudgetBefore, 0), 2), T);
  await closeSheet();
  await putBack();
}, 240000);
