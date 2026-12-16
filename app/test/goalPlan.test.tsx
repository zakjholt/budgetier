// The goals screen: every goal in the order Actual fills them, against a
// monthly limit set from income or typed in, with a line where it runs out.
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

test('the goals screen lines goals up against the monthly limit', async () => {
  const { send } = await import('@actual-app/core/platform/client/connection');

  window.location.hash = '#/budget';
  await waitFor(() => expect(document.querySelectorAll('[data-testid^="category-"]').length).toBeGreaterThan(4), T);
  // The button only shows once goal templates are on.
  expect(screen.queryByTestId('budget-goals')).toBeNull();

  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const [always, first, second, refill] = cats;
  await act(async () => {
    await send('notes-save', { id: always.id, note: '#template 1000' });
    await send('notes-save', { id: first.id, note: '#template-1 500' });
    await send('notes-save', { id: second.id, note: '#template-2 400' });
    // A refill to a balance cap, with a long-term goal of the same balance.
    await send('notes-save', { id: refill.id, note: '#template-3 up to 50\n#goal 50' });
    await send('budget/store-note-templates' as never);
    await app.signal.store.dispatch(saveSyncedPrefs({ prefs: { 'flags.goalTemplatesEnabled': 'true' } }) as never);
  });

  await app.user.click(await screen.findByTestId('budget-goals', {}, T));
  await screen.findByTestId('goal-limit-card', {}, T);
  await waitFor(() => expect(screen.getAllByTestId('goal-plan-row')).toHaveLength(3), T);
  // The refill shows once, at its own priority, and not again as a long-term goal.
  // A refill at the last priority fills with what's left, outside the limit.
  expect(screen.getAllByTestId('goal-plan-leftover').map(r => r.textContent)).toEqual([expect.stringContaining(refill.name)]);
  expect(screen.getAllByTestId('goal-plan-row').filter(r => r.textContent?.includes(refill.name))).toHaveLength(0);
  expect(screen.queryAllByTestId('goal-plan-other').filter(r => r.textContent?.includes(refill.name))).toHaveLength(0);
  const names = () => screen.getAllByTestId('goal-plan-row').map(r => r.textContent ?? '');
  // Top priority first, then priority 1, then 2.
  expect(screen.getByText(/Top priority/)).toBeTruthy();
  expect(names()[0]).toContain(always.name);
  expect(names()[1]).toContain(first.name);
  expect(names()[2]).toContain(second.name);
  expect(screen.queryByText(/running/i)).toBeNull();

  // Set a fixed limit of 1,200: the goal with no priority still gets its 1,000,
  // priority 1 gets the last 200 of its 500, and priority 2 gets nothing.
  await app.user.click(screen.getByTestId('goal-limit'));
  await screen.findByTestId('goal-limit-screen', {}, T);
  await app.user.click(await screen.findByTestId('limit-follow', {}, T));
  const input = await screen.findByTestId('limit-fixed');
  await app.user.clear(input);
  await app.user.type(input, '1200');
  await waitFor(() => expect(screen.getByTestId('limit-save').textContent).toMatch(/1,?200/));
  await app.user.click(screen.getByTestId('limit-save'));

  await screen.findByTestId('goal-plan', {}, T);
  await waitFor(() => expect(screen.getByTestId('goal-limit').textContent).toMatch(/1,?200/), T);
  expect(screen.getByTestId('goal-over').textContent).toMatch(/700/);
  await waitFor(() => expect(screen.getAllByTestId('goal-plan-row').map(r => r.dataset.state)).toEqual(['in', 'partial', 'out']), T);
  expect(screen.getAllByTestId('goal-plan-row')[1].textContent).toMatch(/200.*of.*500/);
  expect(screen.getAllByTestId('goal-plan-line')).toHaveLength(1);

  expect(screen.getByText('Priority 2')).toBeTruthy();
  // Dragging the last goal into priority 1 moves its line there: and its
  // section goes away.
  const { moveGoalPriority } = await import('../src/goals/movePriority');
  await act(async () => {
    await moveGoalPriority(second.id, 2, 1);
  });
  await waitFor(async () => {
    const { data: n } = await aqlQuery(q('notes').filter({ id: second.id }).select(['note']));
    expect((n as { note: string }[])[0].note).toBe('#template-1 400');
  }, T);
  await waitFor(() => expect(screen.queryByText('Priority 2')).toBeNull(), T);

  // Tapping a goal opens that category's goals.
  await app.user.click(screen.getAllByTestId('goal-plan-row').find(r => r.textContent?.includes(second.name))!);
  await waitFor(() => expect(window.location.hash).toContain(`/categories/${second.id}/goals`), T);
}, 180000);
