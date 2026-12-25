// Goals from the category sheet: a category with no goal offers one, the
// first goal turns goals on for the budget, and Budgetier's fill stops at
// the monthly limit.
import { q } from '@actual-app/core/shared/query';

import { saveSyncedPrefs } from '@actual-app/web/src/prefs/prefsSlice';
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

const num = (el: HTMLElement) => Number((el.textContent ?? '').replace(/[^0-9.-]/g, ''));
const row = (name: string) => screen.getByTestId(`category-${name}`);

test('set a goal from the sheet, then fill the month up to the limit', async () => {
  const { user } = app;
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  const month = currentMonth();

  window.location.hash = '#/budget';
  await waitFor(() => expect(document.querySelectorAll('[data-testid^="category-"]').length).toBeGreaterThan(4), T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const [a, b, ...rest] = cats;

  // Nothing budgeted in the two goal categories, 400.00 freed up to budget, and a 300.00 limit.
  const values = (await send('envelope-budget-month', { month })) as Array<{ name: string; value: number }>;
  const budgetOf = (id: string) => Number(values.find(v => v.name.endsWith(`!budget-${id}`))?.value ?? 0);
  const donor = rest.sort((x, y) => budgetOf(y.id) - budgetOf(x.id))[0];
  await act(async () => {
    await send('budget/budget-amount', { month, category: a.id, amount: 0 });
    await send('budget/budget-amount', { month, category: b.id, amount: 0 });
    await send('budget/budget-amount', { month, category: donor.id, amount: Math.max(0, budgetOf(donor.id) - 40000) });
    await app.signal.store.dispatch(
      saveSyncedPrefs({ prefs: { 'budgetier.goalLimit': JSON.stringify({ method: 'median6', room: 10, fixed: 30000 }) } as never }) as never,
    );
  });

  // Goals are off in Actual's settings, and the sheet still offers one.
  const flag = async () =>
    ((await aqlQuery(q('preferences').filter({ id: 'flags.goalTemplatesEnabled' }).select('value'))).data as { value: string }[])[0]?.value;
  expect(await flag()).not.toBe('true');
  await user.click(row(a.name));
  let sheet = await screen.findByTestId('category-sheet', {}, T);
  expect(within(sheet).queryByRole('button', { name: 'Goals' })).toBeNull();
  await user.click(within(await within(sheet).findByTestId('goal-card-empty', {}, T)).getByTestId('goal-card-set'));

  // Straight to what the money is for, then the amount, with the fit shown before saving.
  await screen.findByText("What's this money for?", {}, T);
  await user.click(screen.getByRole('button', { name: /A bill or expense every month/ }));
  await user.type(screen.getByRole('textbox', { name: 'Amount' }), '200');
  await waitFor(() => expect(screen.getByTestId('goal-fit-text').textContent).toMatch(/It fits/), T);
  // And it says what To budget can do today, not only against the limit.
  await waitFor(() => expect(screen.getByTestId('goal-fit-now').textContent).toMatch(/enough to budget it/), T);
  // A new goal takes a number, not Top.
  expect(screen.getByTestId('goal-line').textContent).toBe('#template-1 200');
  await user.click(screen.getByRole('button', { name: 'Add goal' }));

  // Back on the budget with the sheet open, and goals now on for the budget.
  sheet = await screen.findByTestId('category-sheet', {}, T);
  await waitFor(() => expect(within(sheet).getByTestId('sheet-goal').textContent).toMatch(/It needs\s*\$?200\.00/), T);
  await waitFor(async () => expect(await flag()).toBe('true'), T);
  await user.click(within(sheet).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);

  // A second goal goes past the limit: its card says so.
  await act(async () => {
    await send('notes-save', { id: b.id, note: '#template-2 250' });
    await send('budget/store-note-templates' as never);
  });
  await user.click(row(b.name));
  sheet = await screen.findByTestId('category-sheet', {}, T);
  await waitFor(() => expect(within(sheet).getByTestId('sheet-goal-short').textContent).toMatch(/past your\s*\$?300\.00\s*limit, so filling gives it\s*\$?100\.00/), T);
  await user.click(within(sheet).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);

  // The plan fills the month in goal order and stops at the limit.
  await user.click(await screen.findByTestId('budget-goals', {}, T));
  await user.click(await screen.findByTestId('goal-plan-fill', {}, T));
  const preview = await screen.findByTestId('preview-sheet', {}, T);
  expect(preview.textContent).toMatch(/up to your\s*\$?300\.00\s*monthly limit/);
  expect(preview.textContent).toMatch(/Of the\s*\$?250\.00\s*its goals ask for\. Your limit runs out here\./);
  await user.click(within(preview).getByRole('button', { name: /Apply 2 changes/ }));
  await waitFor(() => expect(screen.queryByTestId('preview-sheet')).toBeNull(), T);

  window.location.hash = '#/budget';
  await waitFor(() => expect(num(within(row(a.name)).getByTestId('budgeted'))).toBe(200), T);
  await waitFor(() => expect(num(within(row(b.name)).getByTestId('budgeted'))).toBe(100), T);
}, 240000);

test('a goal that needs more than To budget offers to take the rest from another category first', async () => {
  const { user } = app;
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  const month = currentMonth();

  window.location.hash = '#/budget';
  await waitFor(() => expect(document.querySelectorAll('[data-testid^="category-"]').length).toBeGreaterThan(4), T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const cat = cats[3];
  const read = async () => {
    const values = (await send('envelope-budget-month', { month })) as Array<{ name: string; value: number }>;
    return (name: string) => Number(values.find(v => v.name.endsWith(`!${name}`))?.value ?? 0);
  };

  // A goal 50.00 more than To budget has, with no limit in the way.
  await act(async () => {
    await app.signal.store.dispatch(
      saveSyncedPrefs({ prefs: { 'budgetier.goalLimit': JSON.stringify({ method: 'median6', room: 10, fixed: 100000000 }) } as never }) as never,
    );
    await send('budget/budget-amount', { month, category: cat.id, amount: 0 });
  });
  // Late in a month the demo budget's categories have little left; give a
  // few of them enough that one can cover the 50.00, and put them back after.
  let v = await read();
  const topped: Array<{ id: string; budgeted: number }> = [];
  const others = cats.filter(c => c.id !== cat.id);
  if (!others.some(c => v(`leftover-${c.id}`) >= 10000)) {
    const c = others[0];
    const add = Math.min(10000 - v(`leftover-${c.id}`), Math.max(0, v('to-budget')));
    if (add > 0) {
      topped.push({ id: c.id, budgeted: v(`budget-${c.id}`) });
      await act(() => send('budget/budget-amount', { month, category: c.id, amount: v(`budget-${c.id}`) + add }));
    }
  }
  v = await read();
  const toBudget = Math.max(0, v('to-budget'));
  await act(async () => {
    await send('notes-save', { id: cat.id, note: `#template-9 ${(toBudget + 5000) / 100}` });
    await send('budget/store-note-templates' as never);
  });

  await user.click(row(cat.name));
  const sheet = await screen.findByTestId('category-sheet', {}, T);
  // Taking the rest from another category comes first, keeping the month over budget second.
  const take = await within(sheet).findByTestId('sheet-goal-take', {}, T);
  expect(take.textContent).toMatch(/with\s*\$?50\.00\s*from/);
  expect(within(sheet).getByTestId('sheet-goal-keep-over').textContent).toMatch(/over budget/);
  expect(within(sheet).getByTestId('sheet-goal-over').textContent).toMatch(/50\.00\s*over budget/);
  await user.click(take);

  await waitFor(() => expect(num(within(row(cat.name)).getByTestId('budgeted'))).toBe((toBudget + 5000) / 100), T);
  v = await read();
  // The month isn't left over budget.
  expect(v('to-budget')).toBeGreaterThanOrEqual(0);
  for (const c of topped) await act(() => send('budget/budget-amount', { month, category: c.id, amount: c.budgeted }));
}, 240000);
