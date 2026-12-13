// Editing dashboards on the phone: add, remove and reorder widgets, rename,
// create, reorder and delete dashboards. Checks what Actual's engine stores.
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { dropAt, pickUp } from './harness/dnd';
import { renderApp, screen, waitFor, within } from './harness/render';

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

type W = { id: string; type: string; x: number; y: number; width: number; height: number };

async function pages() {
  const { data } = (await aqlQuery(
    q('dashboard_pages').filter({ tombstone: false }).orderBy({ sort_order: 'asc' }).select(['id', 'name']),
  )) as { data: Array<{ id: string; name: string }> };
  return data;
}

async function widgets(pageId: string) {
  const { data } = (await aqlQuery(
    q('dashboard').filter({ dashboard_page_id: pageId, tombstone: false }).select(['id', 'type', 'x', 'y', 'width', 'height']),
  )) as { data: W[] };
  return data.sort((a, b) => a.y - b.y || a.x - b.x);
}

function overlaps(list: W[]) {
  return list.some((a, i) =>
    list.some((b, j) => i < j && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height),
  );
}

const rows = () => within(screen.getByRole('grid', { name: 'Widgets' })).getAllByRole('row');

test('add, reorder and remove widgets', async () => {
  const [first] = await pages();
  const before = await widgets(first.id);
  expect(before.length).toBeGreaterThan(1);

  await go('#/reports');
  await app.user.click(await screen.findByTestId('edit-dashboards', {}, T));
  await screen.findByTestId('dashboards', {}, T);
  await app.user.click(within(screen.getByRole('grid', { name: 'Dashboards' })).getByRole('row', { name: first.name }));
  await screen.findByTestId('dashboard-edit', {}, T);
  await waitFor(() => expect(rows()).toHaveLength(before.length), T);

  // Add a calendar card: it goes at the end.
  await app.user.click(screen.getByRole('button', { name: 'Add widget' }));
  await app.user.click(within(await screen.findByTestId('add-widget', {}, T)).getByRole('button', { name: 'Calendar card' }));
  await waitFor(async () => expect((await widgets(first.id)).map(w => w.type)).toEqual([...before.map(w => w.type), 'calendar-card']), T);
  await waitFor(() => expect(rows()).toHaveLength(before.length + 1), T);

  // Drag the first widget below the second.
  const names = rows().map(r => r.getAttribute('aria-label') ?? r.textContent ?? '');
  await pickUp(names[0]);
  await dropAt(`Insert between ${names[1]} and ${names[2]}`);
  const expectedTypes = [before[1].type, before[0].type, ...before.slice(2).map(w => w.type), 'calendar-card'];
  await waitFor(async () => expect((await widgets(first.id)).map(w => w.type)).toEqual(expectedTypes), T);
  const after = await widgets(first.id);
  expect(overlaps(after)).toBe(false);
  // Sizes are kept.
  for (const w of after) {
    const old = before.find(b => b.id === w.id);
    if (old) expect([w.width, w.height]).toEqual([old.width, old.height]);
  }

  // Remove the calendar card again.
  const added = after.find(w => !before.some(b => b.id === w.id))!;
  await app.user.click(screen.getByRole('button', { name: 'Remove Calendar card' }));
  await waitFor(async () => expect((await widgets(first.id)).map(w => w.id)).not.toContain(added.id), T);
  expect(await widgets(first.id)).toHaveLength(before.length);
}, 240000);

test('create, rename, reorder and delete dashboards', async () => {
  const start = await pages();
  await go('#/dashboards');
  await screen.findByTestId('dashboards', {}, T);
  await app.user.click(screen.getByRole('button', { name: 'New dashboard' }));
  const input = within(await screen.findByTestId('name-sheet', {}, T)).getByRole('textbox', { name: 'Dashboard name' });
  await app.user.clear(input);
  await app.user.type(input, 'Phone board{Enter}');
  await waitFor(async () => expect((await pages()).map(p => p.name)).toEqual([...start.map(p => p.name), 'Phone board']), T);
  // It opens the new dashboard, which has no widgets yet.
  await screen.findByText('No widgets yet', {}, T);

  await app.user.click(screen.getByTestId('rename-dashboard'));
  const rename = within(await screen.findByTestId('name-sheet', {}, T)).getByRole('textbox', { name: 'Dashboard name' });
  await app.user.clear(rename);
  await app.user.type(rename, 'Pocket board{Enter}');
  await waitFor(async () => expect((await pages()).map(p => p.name)).toContain('Pocket board'), T);

  // Move it to the top of the list.
  await go('#/dashboards');
  await screen.findByRole('grid', { name: 'Dashboards' }, T);
  await pickUp('Pocket board');
  for (let i = 0; i < 6 && !/^Insert before /.test(document.activeElement?.getAttribute('aria-label') ?? ''); i++) {
    await app.user.keyboard('{ArrowUp}');
  }
  await dropAt(`Insert before ${start[0].name}`);
  await waitFor(async () => expect((await pages()).map(p => p.name)).toEqual(['Pocket board', ...start.map(p => p.name)]), T);

  // Delete it.
  await app.user.click(within(screen.getByRole('grid', { name: 'Dashboards' })).getByRole('row', { name: 'Pocket board' }));
  await app.user.click(await screen.findByTestId('delete-dashboard', {}, T));
  await app.user.click(within(await screen.findByTestId('delete-dashboard-sheet', {}, T)).getByRole('button', { name: 'Delete dashboard' }));
  await waitFor(async () => expect((await pages()).map(p => p.name)).toEqual(start.map(p => p.name)), T);
  await screen.findByTestId('dashboards', {}, T);
}, 240000);
