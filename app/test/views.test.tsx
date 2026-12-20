// Saved budget views: the chips on the Budget screen, the view panel and
// editor, and the snapshot the Android home screen widget draws.
import { closeModal } from '@actual-app/web/src/modals/modalsSlice';

import { buildSnapshot, toArgb, viewIdFromUrl } from '../src/views/widgets';
import type { WidgetLabels } from '../src/views/widgets';
import { daysLeft, formatViews, liveCategories, parseViews, perDay, usedPercent, viewTotals } from '../src/views/views';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const num = (el: HTMLElement) => Number((el.textContent ?? '').replace(/[^0-9.-]/g, ''));

describe('views', () => {
  test('saved views survive a round trip and bad data is dropped', () => {
    const views = [
      { id: 'a', name: 'Daily', categories: ['x', 'y'], show: 'left' as const },
      { id: 'b', name: 'Fun', categories: ['z'], show: 'spent' as const },
    ];
    expect(parseViews(formatViews(views))).toEqual(views);
    expect(parseViews(undefined)).toEqual([]);
    expect(parseViews('not json')).toEqual([]);
    expect(
      parseViews(
        JSON.stringify({
          views: [
            { id: 'a', name: '  Daily ', categories: ['x', 'x', 3], show: 'weird' },
            { id: 'a', name: 'Again', categories: [] },
            { id: 'c', name: '   ', categories: ['x'] },
          ],
        }),
      ),
    ).toEqual([{ id: 'a', name: 'Daily', categories: ['x'], show: 'left' }]);
  });

  test('days left, per day and how much is used', () => {
    expect(daysLeft('2026-12', '2026-12-16')).toBe(16);
    expect(daysLeft('2026-12', '2026-12-31')).toBe(1);
    expect(daysLeft('2026-11', '2026-12-16')).toBe(0);
    expect(daysLeft('2027-02', '2026-12-16')).toBe(28);
    expect(perDay(16000, 16)).toBe(1000);
    expect(perDay(-500, 16)).toBeNull();
    expect(perDay(500, 0)).toBeNull();
    expect(usedPercent({ budgeted: 100, spent: 25, balance: 75 })).toBe(25);
    expect(usedPercent({ budgeted: 100, spent: 120, balance: -20 })).toBe(100);
    expect(usedPercent({ budgeted: 0, spent: 0, balance: 0 })).toBe(0);
  });

  test('totals add up only the view’s live categories, in its order', () => {
    const view = { id: 'v', name: 'V', categories: ['b', 'gone', 'a'], show: 'left' as const };
    expect(liveCategories(view, [{ id: 'a' }, { id: 'b' }]).map(c => c.id)).toEqual(['b', 'a']);
    const n: Record<string, { budgeted: number; spent: number; balance: number }> = {
      a: { budgeted: 100, spent: 40, balance: 60 },
      b: { budgeted: 50, spent: 70, balance: -20 },
    };
    expect(viewTotals(['a', 'b'], id => n[id])).toEqual({ budgeted: 150, spent: 110, balance: 40, over: 1, count: 2 });
  });
});

describe('widget snapshot', () => {
  test('colours become Android #AARRGGBB', () => {
    expect(toArgb('#9be15d')).toBe('#FF9BE15D');
    expect(toArgb('#fff')).toBe('#FFFFFFFF');
    expect(toArgb('#11223380')).toBe('#80112233');
    expect(toArgb('rgba(255, 149, 72, .25)')).toBe('#40FF9548');
    expect(toArgb('rgb(0 0 0)')).toBe('#FF000000');
    expect(toArgb('var(--x)')).toBeNull();
  });

  test('a tapped widget’s address names its view', () => {
    expect(viewIdFromUrl('actualbudget://view?id=v1')).toBe('v1');
    expect(viewIdFromUrl('actualbudget://view')).toBe('');
    expect(viewIdFromUrl('actualbudget://viewer?id=v1')).toBeUndefined();
    expect(viewIdFromUrl('actualbudget://openid-cb?code=1')).toBeUndefined();
  });

  test('the snapshot carries each view’s total, note and rows, formatted', () => {
    const labels: WidgetLabels = {
      caption: (show, name) => `${name} · ${show}`,
      perDay: (amount, days) => `${amount} a day for ${days} days`,
      over: count => `${count} over`,
      strings: { updated: 'Updated %s', stale: 'stale', removed: 'removed', empty: 'empty', more: '%d more' },
    };
    const numbers: Record<string, { budgeted: number; spent: number; balance: number }> = {
      food: { budgeted: 40000, spent: 24000, balance: 16000 },
      fun: { budgeted: 10000, spent: 12000, balance: -2000 },
      gas: { budgeted: 8000, spent: 0, balance: 8000 },
    };
    const snap = buildSnapshot({
      views: [
        { id: 'd', name: 'Daily', categories: ['food', 'gas'], show: 'left' },
        { id: 'f', name: 'Fun', categories: ['fun', 'deleted'], show: 'spent' },
        { id: 'p', name: 'Pace', categories: ['food'], show: 'perDay' },
      ],
      categories: [
        { id: 'food', name: 'Food' },
        { id: 'fun', name: 'Fun money' },
        { id: 'gas', name: 'Gas' },
      ],
      numbers: id => numbers[id],
      month: '2026-12',
      today: '2026-12-16',
      format: amount => `$${(amount / 100).toFixed(2)}`,
      labels,
      colors: { bg: '#FF000000', text: '#FFFFFFFF', text2: '#FFEEEEEE', dim: '#FF888888', good: '#FF00FF00', over: '#FFFF0000', track: '#33FFFFFF', link: '#FF00FF00' },
      round: 1,
      privacy: false,
      now: 0,
    });
    const [daily, fun, pace] = snap.views;
    expect(daily).toMatchObject({ total: '$240.00', over: false, caption: 'Daily · left', note: '$15.00 a day for 16 days' });
    expect(daily.rows).toEqual([
      { name: 'Food', amount: '$160.00', over: false, pct: 60 },
      { name: 'Gas', amount: '$80.00', over: false, pct: 0 },
    ]);
    expect(fun).toMatchObject({ total: '$120.00', over: true, note: '1 over' });
    expect(fun.rows).toEqual([{ name: 'Fun money', amount: '$120.00', over: true, pct: 100 }]);
    expect(pace).toMatchObject({ total: '$10.00', note: '' });
    expect(pace.rows[0].amount).toBe('$10.00');
    expect(JSON.stringify(snap)).toContain('"updatedAt":0');
  });
});

describe('on the demo budget', () => {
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

  const balance = (name: string) => num(within(screen.getByTestId(`category-${name}`)).getByTestId('balance'));

  test('save a view, read it as chips, edit it and delete it', async () => {
    const { user } = app;
    await screen.findByTestId('view-chips', {}, T);
    const food = balance('Food');
    const general = balance('General');

    // Make a view with two categories. The name is optional.
    await user.click(screen.getByTestId('view-new'));
    const editor = await screen.findByTestId('view-editor', {}, T);
    await user.type(within(editor).getByTestId('view-name'), 'Daily');
    await user.click(within(editor).getByTestId('view-save'));
    expect(within(editor).getByText('Pick at least one category.')).toBeInTheDocument();
    expect(within(editor).getByTestId('view-problem').textContent).toMatch(/pick at least one category/i);
    await user.click(within(editor).getByTestId('view-pick-Food'));
    await user.click(within(editor).getByTestId('view-pick-General'));
    expect(within(editor).getByTestId('view-picked-count').textContent).toMatch(/2/);
    await user.click(within(editor).getByTestId('view-save'));
    await waitFor(() => expect(screen.queryByTestId('view-editor')).toBeNull(), T);

    // The view replaces the full budget and the next-step card.
    const panel = await screen.findByTestId('view-panel', {}, T);
    expect(screen.getByTestId('view-chip-Daily').getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByTestId('next-step')).toBeNull();
    expect(screen.queryByTestId('to-budget')).toBeNull();
    await within(panel).findByTestId('view-row-Food', {}, T);
    expect(within(panel).getByTestId('view-row-General')).toBeInTheDocument();
    expect(within(panel).queryByTestId('view-row-Bills')).toBeNull();
    await waitFor(() => expect(num(within(panel).getByTestId('view-total'))).toBeCloseTo(food + general, 2), T);
    // Not on Android, so there is no widget button.
    expect(within(panel).queryByTestId('view-add-widget')).toBeNull();

    // A row opens the category, the same as on the full budget.
    await user.click(within(panel).getByTestId('view-row-Food'));
    await screen.findByTestId('category-sheet', {}, T);
    await user.click(within(screen.getByTestId('category-sheet')).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('category-sheet')).toBeNull(), T);

    // All brings the whole budget back.
    await user.click(screen.getByTestId('view-chip-all'));
    await screen.findByTestId('to-budget', {}, T);
    expect(screen.queryByTestId('view-panel')).toBeNull();

    // Edit: drop General and show what's been spent.
    await user.click(screen.getByTestId('view-chip-Daily'));
    await user.click(await screen.findByTestId('view-edit', {}, T));
    const edit = await screen.findByTestId('view-editor', {}, T);
    expect((within(edit).getByTestId('view-name') as HTMLInputElement).value).toBe('Daily');
    await user.click(within(edit).getByTestId('view-pick-General'));
    await user.click(within(edit).getByRole('tab', { name: 'Spent' }));
    await user.click(within(edit).getByTestId('view-save'));
    await waitFor(() => expect(screen.queryByTestId('view-editor')).toBeNull(), T);
    const after = await screen.findByTestId('view-panel', {}, T);
    await waitFor(() => expect(within(after).queryByTestId('view-row-General')).toBeNull(), T);
    expect(within(after).getByText(/spent in/i)).toBeInTheDocument();
    await waitFor(
      () => expect(num(within(after).getByTestId('view-total'))).toBeCloseTo(num(within(after).getByTestId('view-spent')), 2),
      T,
    );

    // Delete asks once more, then goes back to the whole budget.
    await user.click(screen.getByTestId('view-edit'));
    const del = await screen.findByTestId('view-editor', {}, T);
    await user.click(within(del).getByTestId('view-delete'));
    await user.click(within(del).getByTestId('view-delete-confirm'));
    await waitFor(() => expect(screen.queryByTestId('view-chip-Daily')).toBeNull(), T);
    await screen.findByTestId('to-budget', {}, T);
  }, 240000);

  test('a view saved without a name is named after its first pick', async () => {
    const { user } = app;
    await screen.findByTestId('view-chips', {}, T);
    await user.click(screen.getByTestId('view-new'));
    const editor = await screen.findByTestId('view-editor', {}, T);
    // Nothing picked: the only thing missing is a category.
    await user.click(within(editor).getByTestId('view-save'));
    expect(within(editor).getByTestId('view-problem').textContent).toMatch(/pick at least one category/i);
    await user.click(within(editor).getByTestId('view-pick-Internet'));
    await user.click(within(editor).getByTestId('view-pick-Food'));
    expect((within(editor).getByTestId('view-name') as HTMLInputElement).placeholder).toBe('Internet');
    await user.click(within(editor).getByTestId('view-save'));
    await waitFor(() => expect(screen.queryByTestId('view-editor')).toBeNull(), T);
    expect((await screen.findByTestId('view-chip-Internet', {}, T)).getAttribute('aria-selected')).toBe('true');
    // Shown as Left, the default.
    expect(within(await screen.findByTestId('view-panel', {}, T)).getByText(/left in/i)).toBeInTheDocument();

    // A second one with the same first pick doesn't repeat the name.
    await user.click(screen.getByTestId('view-new'));
    const again = await screen.findByTestId('view-editor', {}, T);
    await user.click(within(again).getByTestId('view-pick-Internet'));
    await user.click(within(again).getByTestId('view-save'));
    await screen.findByTestId('view-chip-Internet 2', {}, T);

    for (const name of ['Internet 2', 'Internet']) {
      await user.click(screen.getByTestId(`view-chip-${name}`));
      await user.click(await screen.findByTestId('view-edit', {}, T));
      const del = await screen.findByTestId('view-editor', {}, T);
      await user.click(within(del).getByTestId('view-delete'));
      await user.click(within(del).getByTestId('view-delete-confirm'));
      await waitFor(() => expect(screen.queryByTestId(`view-chip-${name}`)).toBeNull(), T);
    }
  }, 240000);

  test('a view keeps its own order, not the budget’s', async () => {
    const { user } = app;
    await screen.findByTestId('view-chips', {}, T);
    const rows = (panel: HTMLElement) => within(panel).getAllByTestId(/^view-row-/).map(r => r.dataset.testid!.replace('view-row-', ''));
    // Food comes after General in the budget; pick it first.
    await user.click(screen.getByTestId('view-new'));
    const editor = await screen.findByTestId('view-editor', {}, T);
    await user.type(within(editor).getByTestId('view-name'), 'Mine');
    await user.click(within(editor).getByTestId('view-pick-Food'));
    await user.click(within(editor).getByTestId('view-pick-General'));
    // The order list shows the picks in the order they were picked.
    const order = within(editor).getByTestId('view-order');
    expect(within(order).getAllByTestId(/^view-order-/).map(r => r.dataset.testid)).toEqual(['view-order-Food', 'view-order-General']);
    await user.click(within(editor).getByTestId('view-save'));
    await waitFor(() => expect(screen.queryByTestId('view-editor')).toBeNull(), T);
    const panel = await screen.findByTestId('view-panel', {}, T);
    await within(panel).findByTestId('view-row-General', {}, T);
    expect(rows(panel)).toEqual(['Food', 'General']);

    // Editing keeps that order, and a new pick goes at the end.
    await user.click(screen.getByTestId('view-edit'));
    const edit = await screen.findByTestId('view-editor', {}, T);
    await user.click(within(edit).getByTestId('view-pick-Internet'));
    await user.click(within(edit).getByTestId('view-save'));
    await waitFor(() => expect(screen.queryByTestId('view-editor')).toBeNull(), T);
    await waitFor(() => expect(rows(screen.getByTestId('view-panel'))).toEqual(['Food', 'General', 'Internet']), T);

    await user.click(screen.getByTestId('view-edit'));
    const del = await screen.findByTestId('view-editor', {}, T);
    await user.click(within(del).getByTestId('view-delete'));
    await user.click(within(del).getByTestId('view-delete-confirm'));
    await waitFor(() => expect(screen.queryByTestId('view-chip-Mine')).toBeNull(), T);
  }, 240000);
});
