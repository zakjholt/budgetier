// Goals on the budget screen: each category with templates shows its goal
// under the budgeted amount, a short goal fills with Actual's own template
// engine, and categories without templates look as they always did.
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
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
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

const num = (el: HTMLElement) => Number((el.textContent ?? '').replace(/[^0-9.-]/g, ''));
const row = (name: string) => screen.getByTestId(`category-${name}`);

test('goals show under the budgeted amount, and a short goal fills by template', async () => {
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  const month = currentMonth();

  window.location.hash = '#/budget';
  await waitFor(() => expect(window.location.hash).toBe('#/budget'));
  await waitFor(() => expect(document.querySelectorAll('[data-testid^="category-"]').length).toBeGreaterThan(4), T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const [short, met, ranked, plain] = cats;

  // Templates written in notes, the way desktop users keep them.
  await act(async () => {
    await send('notes-save', { id: short.id, note: '#template 4321' });
    await send('notes-save', { id: met.id, note: '#template 1' });
    await send('notes-save', { id: ranked.id, note: '#template-3 50' });
    await send('notes-save', { id: plain.id, note: 'no goal here' });
    await send('budget/store-note-templates' as never);
    await send('budget/budget-amount', { month, category: short.id, amount: 0 });
    await send('budget/budget-amount', { month, category: met.id, amount: 500 });
    await send('budget/budget-amount', { month, category: ranked.id, amount: 0 });
  });

  // Goals stay hidden until the experimental feature is on.
  expect(within(row(short.name)).queryByTestId('goal')).toBeNull();
  await act(async () => {
    await app.signal.store.dispatch(saveSyncedPrefs({ prefs: { 'flags.goalTemplatesEnabled': 'true' } }) as never);
  });

  const fill = await within(row(short.name)).findByRole('button', { name: `Fill ${short.name} from its goal` }, T);
  expect(fill.textContent).toMatch(/of\s*4,321\.00/);
  await waitFor(() => expect(within(row(met.name)).getByTestId('goal').textContent).toMatch(/goal/), T);
  const rankedGoal = await within(row(ranked.name)).findByTestId('goal', {}, T);
  expect(rankedGoal.textContent).toMatch(/50\.00/);
  expect(rankedGoal.textContent).toMatch(/P3/);
  expect(within(row(plain.name)).queryByTestId('goal')).toBeNull();

  // Tapping the orange target runs Actual's template for that category.
  await app.user.click(fill);
  await waitFor(() => expect(num(within(row(short.name)).getByTestId('budgeted'))).toBe(4321), T);
  await waitFor(() => expect(within(row(short.name)).getByTestId('goal').textContent).toMatch(/goal/), T);
  expect(within(row(short.name)).queryByRole('button', { name: /Fill/ })).toBeNull();

  // The note templates themselves are left exactly as written.
  const notes = await aqlQuery(q('notes').filter({ id: short.id }).select('note'));
  expect((notes.data as { note: string }[])[0].note).toBe('#template 4321');
}, 240000);
