// Joining the changes of several steps into one, for a single Undo.

import { mergeCells, reverse, type Cell } from '../src/changes/model';

const cell = (row: string, before: unknown, after: unknown, extra: Partial<Cell> = {}): Cell => ({
  dataset: 'zero_budgets',
  row,
  column: 'amount',
  before,
  after,
  ...extra,
});

test('a cell changed in two steps keeps its first before and its last after', () => {
  const merged = mergeCells([
    [cell('coffee', -5000, -3000), cell('food', 10000, 8000)],
    [cell('coffee', -3000, 0), cell('rent', 4000, 1000)],
  ]);
  expect(merged).toEqual([cell('coffee', -5000, 0), cell('food', 10000, 8000), cell('rent', 4000, 1000)]);
  // Undoing the joined change puts every cell back as it was first.
  expect(reverse(merged).map(c => [c.row, c.after])).toEqual([
    ['coffee', -5000],
    ['food', 10000],
    ['rent', 4000],
  ]);
});

test('a row made in the first step keeps its identity cells, which undo leaves alone', () => {
  const made = [cell('new', 0, 2000), cell('new', null, '202612', { column: 'month', identity: true })];
  const merged = mergeCells([made, [cell('new', 2000, 2500)]]);
  expect(merged.find(c => c.column === 'amount')).toMatchObject({ before: 0, after: 2500 });
  expect(reverse(merged)).toHaveLength(1);
});
