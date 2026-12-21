// The goals screen: every goal in the order Actual fills them, against a
// monthly limit set from income or typed in, with a line where it runs out.
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { pickUp } from './harness/dnd';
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
  // The button only shows once a category has a goal.
  expect(screen.queryByTestId('budget-goals')).toBeNull();

  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const [always, first, second, refill, extra] = cats;
  await act(async () => {
    await send('notes-save', { id: always.id, note: '#template 1000' });
    await send('notes-save', { id: first.id, note: '#template-1 500' });
    await send('notes-save', { id: second.id, note: '#template-2 400' });
    // A refill to a balance cap, with a long-term goal of the same balance.
    await send('notes-save', { id: refill.id, note: '#template-3 up to 50\n#goal 50' });
    await send('budget/store-note-templates' as never);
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
  // Top first, then priority 1, then 2.
  expect(screen.getByText('Filled first')).toBeTruthy();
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
  // The line carries the limit on its tag, and how many goals fall short and by how much.
  const tag = screen.getByTestId('goal-plan-line').textContent ?? '';
  expect(tag).toMatch(/Limit .*1,?200/);
  expect(screen.getByTestId('goal-plan-short').textContent).toMatch(/2 short · .*700/);
  // A goal the month leaves out gets an outlined number.
  expect(screen.getAllByTestId('goal-plan-row')[2].querySelector('.s-plan-num-short')).not.toBeNull();
  expect(screen.getAllByTestId('goal-plan-row')[1].querySelector('.s-plan-num-short')).toBeNull();

  // Each numbered goal shows its own number; the top goal has none.
  const numbers = () => screen.getAllByTestId('goal-plan-num').map(n => n.textContent);
  expect(numbers()).toEqual(['1', '2', '3']);
  expect(screen.queryByTestId('goal-plan-shared')).toBeNull();

  const noteOf = async (id: string) => {
    const { data: n } = await aqlQuery(q('notes').filter({ id }).select(['note']));
    return (n as { note: string }[])[0].note;
  };
  const press = async (key: string, label: string) => {
    for (let i = 0; i < 12 && document.activeElement?.getAttribute('aria-label') !== label; i++) await app.user.keyboard(key);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(label);
    await app.user.keyboard('{Enter}');
    await waitFor(() => expect(document.querySelectorAll('[aria-roledescription="drop indicator"]')).toHaveLength(0), T);
  };

  // Drag priority 1 below priority 2, past the limit line: they swap numbers.
  await pickUp(first.name);
  await app.user.keyboard('{Tab}');
  await press('{ArrowDown}', `Insert after ${second.name}`);
  await waitFor(async () => expect(await noteOf(second.id)).toBe('#template-1 400'), T);
  expect(await noteOf(first.id)).toBe('#template-2 500');
  // The refill keeps its number and still fills with what is left.
  expect(await noteOf(refill.id)).toBe('#template-3 up to 50\n#goal 50');
  await waitFor(() => expect(names()[1]).toContain(second.name), T);
  expect(names()[2]).toContain(first.name);

  // Goals from desktop Actual can share a number. They show it, with a note,
  // and the next move gives each goal its own number in the same order.
  await act(async () => {
    await send('notes-save', { id: extra.id, note: '#template-2 50' });
    await send('budget/store-note-templates' as never);
  });
  await waitFor(() => expect(numbers()).toEqual(['1', '2', '2', '3']), T);
  expect(screen.getByTestId('goal-plan-shared')).toBeTruthy();
  expect(names()[3]).toContain(extra.name);
  await pickUp(extra.name);
  await press('{ArrowUp}', `Insert before ${first.name}`);
  await waitFor(async () => expect(await noteOf(extra.id)).toBe('#template-2 50'), T);
  await waitFor(async () => expect(await noteOf(first.id)).toBe('#template-3 500'), T);
  expect(await noteOf(second.id)).toBe('#template-1 400');
  expect(await noteOf(refill.id)).toBe('#template-4 up to 50\n#goal 50');
  await waitFor(() => expect(numbers()).toEqual(['1', '2', '3', '4']), T);
  expect(screen.queryByTestId('goal-plan-shared')).toBeNull();

  // A goal dragged up into the top section loses its number; the rest close up.
  await pickUp(first.name);
  for (let i = 0; i < 3 && !document.activeElement?.getAttribute('aria-label')?.includes(always.name); i++) {
    await app.user.keyboard('{Shift>}{Tab}{/Shift}');
  }
  await press('{ArrowDown}', `Insert after ${always.name}`);
  await waitFor(async () => expect(await noteOf(first.id)).toBe('#template 500'), T);
  await waitFor(async () => expect(await noteOf(refill.id)).toBe('#template-3 up to 50\n#goal 50'), T);
  expect(await noteOf(extra.id)).toBe('#template-2 50');

  // Tapping a goal opens that category's goals.
  await app.user.click(screen.getAllByTestId('goal-plan-row').find(r => r.textContent?.includes(second.name))!);
  await waitFor(() => expect(window.location.hash).toContain(`/categories/${second.id}/goals`), T);
}, 180000);

test("a goal's amount changes right on the goals screen", async () => {
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { user } = app;
  window.location.hash = '#/budget';
  await waitFor(() => expect(document.querySelectorAll('[data-testid^="category-"]').length).toBeGreaterThan(8), T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const [plain, saveBy, share, automated] = cats.slice(5, 9);
  await act(async () => {
    await send('notes-save', { id: plain.id, note: '#template-7 400' });
    await send('notes-save', { id: saveBy.id, note: 'For the trip\n#template-8 1200 by 2027-06' });
    await send('notes-save', { id: share.id, note: '#template-9 5% of all income' });
    await send('notes-save', { id: automated.id, note: 'Just a note' });
    await send('budget/store-note-templates' as never);
    await send('budget/set-category-automations' as never, {
      categoriesWithTemplates: [{ id: automated.id, templates: [{ type: 'simple', monthly: 300, priority: 10, directive: 'template' }] }],
      settings: { source: 'ui' },
    } as never);
  });
  const noteOf = async (id: string) => {
    const { data: n } = await aqlQuery(q('notes').filter({ id }).select(['note']));
    return (n as { note: string }[])[0].note;
  };
  const rowOf = (name: string) =>
    [...screen.queryAllByTestId('goal-plan-row'), ...screen.queryAllByTestId('goal-plan-leftover')].find(
      r => r.querySelector('.s-plan-row-text > span')?.textContent === name,
    );
  const amountOf = (name: string) => within(rowOf(name)!).queryByTestId('goal-plan-amount');

  window.location.hash = '#/goals';
  await screen.findByTestId('goal-plan', {}, T);
  await waitFor(() => expect(rowOf(automated.name)).toBeTruthy(), T);

  // A plain monthly amount: tap it, type a new one, save. Only that line changes.
  await user.click(amountOf(plain.name)!);
  const sheet = await screen.findByTestId('goal-quick', {}, T);
  expect(within(sheet).getByText(/Set aside/)).toBeTruthy();
  const input = within(sheet).getByTestId('goal-quick-input') as HTMLInputElement;
  expect(input.value).toBe('400');
  await user.clear(input);
  await user.type(input, '425');
  await user.click(within(sheet).getByTestId('goal-quick-save'));
  await waitFor(async () => expect(await noteOf(plain.id)).toBe('#template-7 425'), T);
  await waitFor(() => expect(screen.queryByTestId('goal-quick')).toBeNull(), T);
  await waitFor(() => expect(amountOf(plain.name)!.textContent).toMatch(/425/), T);
  // It kept its place and number.
  expect(within(rowOf(plain.name)!).getByTestId('goal-plan-num').textContent).toBe('7');

  // Saving by a month: the amount is the total, and Enter saves. Text above the line stays.
  await user.click(amountOf(saveBy.name)!);
  const byInput = (await screen.findByTestId('goal-quick-input', {}, T)) as HTMLInputElement;
  expect(within(screen.getByTestId('goal-quick')).getByText(/by June 2027/)).toBeTruthy();
  expect(byInput.value).toBe('1200');
  await user.clear(byInput);
  await user.type(byInput, '1500{Enter}');
  await waitFor(async () => expect(await noteOf(saveBy.id)).toBe('For the trip\n#template-8 1500 by 2027-06'), T);

  // An amount of nothing can't be saved.
  await waitFor(() => expect(screen.queryByTestId('goal-quick')).toBeNull(), T);
  await user.click(amountOf(plain.name)!);
  const zero = (await screen.findByTestId('goal-quick-input', {}, T)) as HTMLInputElement;
  await user.clear(zero);
  expect((screen.getByTestId('goal-quick-save') as HTMLButtonElement).disabled).toBe(true);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByTestId('goal-quick')).toBeNull(), T);
  expect(await noteOf(plain.id)).toBe('#template-7 425');

  // A share of income has no amount to type, so its amount is plain text.
  expect(rowOf(share.name)).toBeTruthy();
  expect(amountOf(share.name)).toBeNull();

  // Goals kept as automations are saved back as automations.
  await user.click(amountOf(automated.name)!);
  const autoInput = (await screen.findByTestId('goal-quick-input', {}, T)) as HTMLInputElement;
  expect(autoInput.value).toBe('300');
  await user.clear(autoInput);
  await user.type(autoInput, '320');
  await user.click(screen.getByTestId('goal-quick-save'));
  await waitFor(async () => {
    const { data: c } = await aqlQuery(q('categories').filter({ id: automated.id }).select(['goal_def', 'template_settings']));
    const row = (c as { goal_def: string; template_settings: { source?: string } }[])[0];
    expect(row.template_settings?.source).toBe('ui');
    expect(JSON.parse(row.goal_def)).toEqual([expect.objectContaining({ amount: 320, priority: 10 })]);
  }, T);
  expect(await noteOf(automated.id)).toBe('Just a note');

  // More options opens the full editor for that category.
  await waitFor(() => expect(screen.queryByTestId('goal-quick')).toBeNull(), T);
  await user.click(amountOf(plain.name)!);
  await user.click(await screen.findByTestId('goal-quick-more', {}, T));
  await waitFor(() => expect(window.location.hash).toContain(`/categories/${plain.id}/goals`), T);
}, 180000);
