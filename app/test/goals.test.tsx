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

  // Goals show without Actual's experimental switch. A fixed limit well above
  // these goals keeps the limit out of this test (see fill.unit.test.ts).
  await act(async () => {
    await app.signal.store.dispatch(
      saveSyncedPrefs({ prefs: { 'budgetier.goalLimit': JSON.stringify({ method: 'median6', room: 10, fixed: 100000000 }) } as never }) as never,
    );
  });

  // The list only shows what a goal needs; nothing on it fills a goal.
  const shortGoal = await within(row(short.name)).findByTestId('goal', {}, T);
  await waitFor(() => expect(within(row(short.name)).getByTestId('goal').textContent).toMatch(/needs\s*4,321\.00/), T);
  expect(shortGoal.closest('button')).toBe(row(short.name));
  // A met goal adds nothing to the row; the green balance already says so.
  await waitFor(() => expect(within(row(met.name)).queryByTestId('goal')).toBeNull(), T);
  await waitFor(() => expect(within(row(ranked.name)).getByTestId('goal').textContent).toMatch(/needs\s*50\.00/), T);
  expect(within(row(plain.name)).queryByTestId('goal')).toBeNull();

  // The ranked goal's sheet says what it asks for.
  await app.user.click(row(ranked.name));
  let sheet = await screen.findByTestId('category-sheet', {}, T);
  await waitFor(() => expect(within(sheet).getByTestId('sheet-goal').textContent).toMatch(/50\.00/), T);
  await app.user.click(within(sheet).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);

  // Filling is a deliberate step in the sheet. When To budget can't cover
  // all of it, the card says so and still lets the person budget all of it.
  await app.user.click(row(short.name));
  sheet = await screen.findByTestId('category-sheet', {}, T);
  const fillAll = await within(sheet).findByRole('button', { name: /Budget( all)?\s*4,321\.00/ }, T);
  await app.user.click(fillAll);
  await waitFor(() => expect(num(within(row(short.name)).getByTestId('budgeted'))).toBe(4321), T);
  await waitFor(() => expect(within(row(short.name)).queryByTestId('goal')).toBeNull(), T);

  // The note templates themselves are left exactly as written.
  const notes = await aqlQuery(q('notes').filter({ id: short.id }).select('note'));
  expect((notes.data as { note: string }[])[0].note).toBe('#template 4321');
}, 240000);

test('with decimals hidden, a gap of less than one whole unit reads as met', async () => {
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth } = await import('@actual-app/core/shared/months');
  const month = currentMonth();

  window.location.hash = '#/budget';
  await waitFor(() => expect(document.querySelectorAll('[data-testid^="category-"]').length).toBeGreaterThan(4), T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cat = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`))[4];

  // A budget set while decimals showed, then decimals hidden: 495.60 reads
  // as 496, the same as its goal, so the goal must read as met too.
  await act(async () => {
    await send('notes-save', { id: cat.id, note: '#template 496' });
    await send('budget/store-note-templates' as never);
    await send('budget/budget-amount', { month, category: cat.id, amount: 49560 });
    await app.signal.store.dispatch(
      saveSyncedPrefs({ prefs: { 'flags.goalTemplatesEnabled': 'true', hideFraction: 'true' } }) as never,
    );
  });

  await waitFor(() => expect(within(row(cat.name)).queryByTestId('goal')).toBeNull(), T);
  await app.user.click(row(cat.name));
  const sheet = await screen.findByTestId('category-sheet', {}, T);
  expect(within(sheet).getByTestId('sheet-goal').textContent).toMatch(/is met this month/);
  expect(within(sheet).queryByRole('button', { name: /for this goal/ })).toBeNull();
  await app.user.click(within(sheet).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);

  // A real shortfall still shows, in whole amounts.
  await act(async () => {
    await send('budget/budget-amount', { month, category: cat.id, amount: 40000 });
  });
  await waitFor(() => expect(within(row(cat.name)).getByTestId('goal').textContent).toMatch(/needs\s*\$?96\b/), T);

  await act(async () => {
    await app.signal.store.dispatch(saveSyncedPrefs({ prefs: { hideFraction: 'false' } }) as never);
  });
}, 240000);

test('guided setup adds a goal line, and the editor changes only its own line', async () => {
  const { user } = app;
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { currentMonth, addMonths } = await import('@actual-app/core/shared/months');
  const month = currentMonth();
  const noteOf = async (id: string) =>
    ((await aqlQuery(q('notes').filter({ id }).select('note'))).data as { note: string }[])[0]?.note;

  window.location.hash = '#/budget';
  await waitFor(() => expect(document.querySelectorAll('[data-testid^="category-"]').length).toBeGreaterThan(6), T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const cat = cats[5];
  const original = 'Keep for trips\n#template-1 450\nother text';
  await act(async () => {
    await send('notes-save', { id: cat.id, note: original });
    await send('budget/store-note-templates' as never);
  });

  // The sheet's goal card opens the goals screen.
  await user.click(row(cat.name));
  await user.click(await within(await screen.findByTestId('category-sheet', {}, T)).findByTestId('goal-card-edit', {}, T));
  const goalsScreen = await screen.findByTestId('goals-screen', {}, T);
  const rows = await within(goalsScreen).findAllByTestId('goal-row', {}, T);
  expect(rows).toHaveLength(1);
  expect(rows[0].textContent).toMatch(/Set aside 450\.00 every month/);
  expect(rows[0].textContent).toMatch(/P1/);

  // Guided setup: what the money is for, then the sentence.
  await user.click(within(goalsScreen).getByRole('button', { name: 'Add a goal' }));
  await user.click(await screen.findByRole('button', { name: /Saving up by a date/ }, T));
  await user.type(screen.getByRole('textbox', { name: 'Amount' }), '600');
  // A new goal goes after the others; Change shows its number, which can be any.
  expect(screen.getByTestId('goal-line').textContent).toMatch(/^#template-\d+ 600 by /);
  await user.click(screen.getByTestId('goal-order-change'));
  await user.click(screen.getByRole('radio', { name: 'Number' }));
  const priority = screen.getByRole('textbox', { name: 'Priority number' });
  await user.clear(priority);
  await user.type(priority, '12');
  expect(screen.getByTestId('goal-line').textContent).toMatch(/^#template-12 /);
  await user.click(screen.getByRole('button', { name: 'Lower number' }));
  expect(screen.getByTestId('goal-line').textContent).toMatch(/^#template-11 /);
  await user.clear(priority);
  await user.type(priority, '2');
  const target = addMonths(month, 12);
  expect(screen.getByTestId('goal-line').textContent).toBe(`#template-2 600 by ${target}`);
  await user.click(screen.getByRole('button', { name: 'Add goal' }));
  await waitFor(async () => expect(await noteOf(cat.id)).toBe(`${original}\n#template-2 600 by ${target}`), T);
  await waitFor(() => expect(within(screen.getByTestId('goals-screen')).getAllByTestId('goal-row')).toHaveLength(2), T);

  // Editing the first goal rewrites that line alone.
  await user.click(within(screen.getByTestId('goals-screen')).getAllByTestId('goal-row')[0]);
  const amount = await screen.findByRole('textbox', { name: 'Amount' }, T);
  await user.clear(amount);
  await user.type(amount, '500');
  expect(screen.getByTestId('goal-line').textContent).toBe('#template-1 500');
  await user.click(screen.getByRole('button', { name: 'Save goal' }));
  await waitFor(async () =>
    expect(await noteOf(cat.id)).toBe(`Keep for trips\n#template-1 500\nother text\n#template-2 600 by ${target}`),
  T);

  // Removing the new goal leaves the rest as it was.
  await waitFor(() => expect(within(screen.getByTestId('goals-screen')).getAllByTestId('goal-row')).toHaveLength(2), T);
  await user.click(within(screen.getByTestId('goals-screen')).getAllByTestId('goal-row')[1]);
  await user.click(await screen.findByRole('button', { name: 'Remove goal' }, T));
  await waitFor(async () => expect(await noteOf(cat.id)).toBe('Keep for trips\n#template-1 500\nother text'), T);

  // The budget screen shows the edited goal.
  window.location.hash = '#/budget';
  await waitFor(() => {
    const budgeted = num(within(row(cat.name)).getByTestId('budgeted'));
    if (budgeted >= 500) expect(within(row(cat.name)).queryByTestId('goal')).toBeNull();
    else expect(num(within(row(cat.name)).getByTestId('goal'))).toBeCloseTo(500 - budgeted, 2);
  }, T);
}, 240000);

test('goals kept as budget automations open in the same editor, and save back as automations', async () => {
  const { user } = app;
  const { send } = await import('@actual-app/core/platform/client/connection');
  const defsOf = async (id: string) => {
    const { data } = await aqlQuery(q('categories').filter({ id }).select(['goal_def', 'template_settings']));
    const c = (data as { goal_def: string | null; template_settings: { source?: string } | null }[])[0];
    return { templates: JSON.parse(c.goal_def ?? '[]') as Array<Record<string, unknown>>, source: c.template_settings?.source };
  };

  window.location.hash = '#/budget';
  await waitFor(() => expect(document.querySelectorAll('[data-testid^="category-"]').length).toBeGreaterThan(7), T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const cat = cats[6];
  await act(async () => {
    await send('notes-save', { id: cat.id, note: 'Just a note' });
    await send('budget/set-category-automations' as never, {
      categoriesWithTemplates: [
        {
          id: cat.id,
          templates: [
            { type: 'simple', monthly: 300, priority: 1, directive: 'template', description: 'Weekly shop' },
            { type: 'refill', priority: 3, directive: 'template' },
            { type: 'limit', amount: 2000, hold: false, period: 'monthly', priority: null, directive: 'template' },
          ],
        },
      ],
      settings: { source: 'ui' },
    } as never);
  });

  window.location.hash = `#/categories/${cat.id}/goals`;
  const goalsScreen = await screen.findByTestId('goals-screen', {}, T);
  const rows = await within(goalsScreen).findAllByTestId('goal-row', {}, T);
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toMatch(/300\.00/);
  expect(rows[1].textContent).toMatch(/2,?000/);
  expect(within(goalsScreen).queryByRole('button', { name: 'Open budget automations' })).toBeNull();
  expect(within(goalsScreen).getByText(/saved as budget automations/)).toBeTruthy();

  // Editing a goal saves the automations, keeping its description and the other goal.
  await user.click(rows[0]);
  const amount = await screen.findByRole('textbox', { name: 'Amount' }, T);
  await user.clear(amount);
  await user.type(amount, '350');
  await user.click(screen.getByRole('button', { name: 'Save goal' }));
  await waitFor(async () => {
    const { templates, source } = await defsOf(cat.id);
    expect(source).toBe('ui');
    // Saved the way desktop Actual's automations editor keeps them.
    expect(templates).toHaveLength(3);
    expect(templates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'periodic', amount: 350, priority: 1, description: 'Weekly shop' }),
        expect.objectContaining({ type: 'refill', priority: 3 }),
        expect.objectContaining({ type: 'limit', amount: 2000 }),
      ]),
    );
  }, T);
  const { data: notes } = await aqlQuery(q('notes').filter({ id: cat.id }).select('note'));
  expect((notes as { note: string }[])[0].note).toBe('Just a note');

  // Removing it takes its description with it.
  await waitFor(() => expect(within(screen.getByTestId('goals-screen')).getAllByTestId('goal-row')[0].textContent).toMatch(/350/), T);
  await user.click(within(screen.getByTestId('goals-screen')).getAllByTestId('goal-row')[0]);
  await user.click(await screen.findByRole('button', { name: 'Remove goal' }, T));
  await waitFor(async () => {
    const { templates } = await defsOf(cat.id);
    expect(templates.map(t => t.type).sort()).toEqual(['limit', 'refill']);
    expect(templates.some(t => t.description)).toBe(false);
  }, T);
}, 240000);

test('a refill to a cap turns into a set amount every month until the target', async () => {
  const { user } = app;
  const { send } = await import('@actual-app/core/platform/client/connection');
  const defsOf = async (id: string) => {
    const { data } = await aqlQuery(q('categories').filter({ id }).select(['goal_def']));
    return JSON.parse((data as { goal_def: string | null }[])[0].goal_def ?? '[]') as Array<Record<string, unknown>>;
  };

  window.location.hash = '#/budget';
  await waitFor(() => expect(document.querySelectorAll('[data-testid^="category-"]').length).toBeGreaterThan(8), T);
  const { data } = await aqlQuery(q('categories').filter({ is_income: false, hidden: false }).select(['id', 'name']));
  const cats = (data as { id: string; name: string }[]).filter(c => screen.queryByTestId(`category-${c.name}`));
  const cat = cats[7];
  // The way desktop Actual keeps an emergency fund: refill to a held cap, with a long-term goal.
  await act(async () => {
    await send('budget/set-category-automations' as never, {
      categoriesWithTemplates: [
        {
          id: cat.id,
          templates: [
            { type: 'limit', amount: 35000, hold: true, period: 'monthly', priority: null, directive: 'template' },
            { type: 'refill', priority: 4, directive: 'template' },
            { type: 'goal', amount: 35000, directive: 'goal' },
          ],
        },
      ],
      settings: { source: 'ui' },
    } as never);
  });

  window.location.hash = `#/categories/${cat.id}/goals`;
  let rows = await within(await screen.findByTestId('goals-screen', {}, T)).findAllByTestId('goal-row', {}, T);
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toMatch(/Top it up to \$?35,000\.00 each month, keeping anything above it/);

  // Change it to 500 a month until it reaches the same 35,000.
  await user.click(rows[0]);
  await user.click(await screen.findByRole('button', { name: /Change/ }, T));
  // Less common kinds wait behind Something else.
  expect(screen.queryByRole('button', { name: /Building up to a target/ })).toBeNull();
  await user.click(await screen.findByTestId('goal-kinds-more', {}, T));
  await user.click(await screen.findByRole('button', { name: /Building up to a target/ }, T));
  expect((screen.getByRole('textbox', { name: 'Target' }) as HTMLInputElement).value).toBe('35000');
  await user.type(screen.getByRole('textbox', { name: 'Amount' }), '500');
  expect(screen.getByTestId('goal-line').textContent).toBe('#template-4 500 up to 35000 hold');
  await user.click(screen.getByRole('button', { name: 'Save goal' }));

  await waitFor(async () => {
    const templates = await defsOf(cat.id);
    expect(templates).toHaveLength(3);
    expect(templates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'periodic', amount: 500, priority: 4 }),
        expect.objectContaining({ type: 'limit', amount: 35000, hold: true }),
        expect.objectContaining({ type: 'goal', amount: 35000 }),
      ]),
    );
  }, T);
  // It reads back as one goal, not a monthly amount and a separate cap.
  await waitFor(async () => {
    rows = within(screen.getByTestId('goals-screen')).getAllByTestId('goal-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toMatch(/Put \$?500\.00 in every month until it reaches \$?35,000\.00, keeping anything above it/);
  }, T);
}, 240000);
