// Previewing a budget action writes nothing, and applying the preview
// writes exactly what it showed, as one undo step.
import { startBackend } from './harness/backend';

type Change = { dataset: string; row: string; column: string; before: unknown; after: unknown; month?: string; category?: string; identity?: boolean };

const send = (lib: Awaited<ReturnType<typeof startBackend>>, name: string, args?: unknown) =>
  lib.send(name as never, args as never) as Promise<any>;

let lib: Awaited<ReturnType<typeof startBackend>>;
let catA: string;
let catB: string;
const m1 = '2026-01';
const m2 = '2026-02';

async function budgeted(cat: string, month: string) {
  const data = await send(lib, 'api/budget-month', { month });
  for (const g of data.categoryGroups) for (const c of g.categories) if (c.id === cat) return c.budgeted;
  throw new Error('no category');
}

beforeAll(async () => {
  lib = await startBackend();
  await send(lib, 'create-budget', { budgetName: 'Preview', testMode: true });
  const group = await send(lib, 'category-group-create', { name: 'Preview group' });
  catA = await send(lib, 'category-create', { name: 'Preview rent', groupId: group });
  catB = await send(lib, 'category-create', { name: 'Preview power', groupId: group });
  await send(lib, 'budget/budget-amount', { month: m1, category: catA, amount: 120000 });
  await send(lib, 'budget/budget-amount', { month: m1, category: catB, amount: 8000 });
}, 120000);

test('a preview of copying last month writes nothing and lists each change', async () => {
  const { changes } = (await send(lib, 'budgetier/preview', { name: 'budget/copy-previous-month', args: { month: m2 } })) as { changes: Change[] };
  const shown = changes.filter(c => !c.identity && c.column === 'amount');
  expect(shown).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ category: catA, month: m2, before: 0, after: 120000 }),
      expect.objectContaining({ category: catB, month: m2, before: 0, after: 8000 }),
    ]),
  );
  expect(await budgeted(catA, m2)).toBe(0);
  expect(await budgeted(catB, m2)).toBe(0);
}, 60000);

test('applying part of a preview writes only those rows, and one undo takes it back', async () => {
  const { changes } = (await send(lib, 'budgetier/preview', { name: 'budget/copy-previous-month', args: { month: m2 } })) as { changes: Change[] };
  const onlyRent = changes.filter(c => c.category === catA);
  const applied = (await send(lib, 'budgetier/apply', {
    cells: onlyRent.map(({ dataset, row, column, after }) => ({ dataset, row, column, value: after })),
  })) as Change[];
  expect(applied.find(c => c.column === 'amount')).toMatchObject({ before: 0, after: 120000 });
  expect(await budgeted(catA, m2)).toBe(120000);
  expect(await budgeted(catB, m2)).toBe(0);

  const now = await send(lib, 'budgetier/read-cells', { cells: onlyRent.filter(c => c.column === 'amount') });
  expect(now).toEqual([120000]);

  await send(lib, 'undo');
  await expect.poll(() => budgeted(catA, m2), { timeout: 10000 }).toBe(0);
}, 60000);

test('setting every budget to zero shows the old amounts', async () => {
  const { changes } = (await send(lib, 'budgetier/preview', { name: 'budget/set-zero', args: { month: m1 } })) as { changes: Change[] };
  expect(changes.filter(c => c.column === 'amount').map(c => [c.category, c.before, c.after])).toEqual(
    expect.arrayContaining([
      [catA, 120000, 0],
      [catB, 8000, 0],
    ]),
  );
  expect(await budgeted(catA, m1)).toBe(120000);
}, 60000);

test('only budget actions can be previewed, and apply only writes budget cells', async () => {
  await expect(send(lib, 'budgetier/preview', { name: 'close-budget' })).rejects.toBeTruthy();
  await expect(
    send(lib, 'budgetier/apply', { cells: [{ dataset: 'transactions', row: 'x', column: 'amount', value: 1 }] }),
  ).rejects.toBeTruthy();
}, 60000);

test('a template preview shows the template amount and leaves the budget alone', async () => {
  await send(lib, 'notes-save', { id: catB, note: '#template 50' });
  const { changes } = (await send(lib, 'budgetier/preview', { name: 'budget/overwrite-goal-template', args: { month: m2 } })) as { changes: Change[] };
  expect(changes.find(c => c.category === catB && c.column === 'amount')).toMatchObject({ before: 0, after: 5000 });
  expect(await budgeted(catB, m2)).toBe(0);
}, 60000);

test('sorting runs for real, records every move, and can be put back', async () => {
  const groups = await send(lib, 'get-categories');
  const group = groups.grouped.find((g: any) => g.categories.some((c: any) => c.id === catA));
  const ids = group.categories.map((c: any) => c.id);
  await expect(send(lib, 'budgetier/preview', { name: 'categories-sort', args: { groupId: group.id, direction: 'desc' } })).rejects.toBeTruthy();
  const { changes } = (await send(lib, 'budgetier/run', { name: 'categories-sort', args: { groupId: group.id, direction: 'desc' } })) as { changes: Change[] };
  expect(changes.length).toBeGreaterThan(0);
  expect(changes.every(c => c.dataset === 'categories' && c.column === 'sort_order')).toBe(true);
  const sorted = await send(lib, 'get-categories');
  const names = sorted.grouped.find((g: any) => g.id === group.id).categories.map((c: any) => c.name);
  expect(names).toEqual([...names].sort((a: string, b: string) => b.localeCompare(a)));
  await send(lib, 'budgetier/apply', {
    cells: changes.map(c => ({ dataset: c.dataset, row: c.row, column: c.column, value: c.before })),
  });
  const back = await send(lib, 'get-categories');
  expect(back.grouped.find((g: any) => g.id === group.id).categories.map((c: any) => c.id)).toEqual(ids);
}, 60000);

test('a budget that only this phone has changed lists no other devices', async () => {
  expect(await send(lib, 'budgetier/recent-messages', {})).toEqual([]);
}, 60000);
