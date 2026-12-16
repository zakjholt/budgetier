import { noteGoals } from '../src/goals/goalLines';
import { goalsAtPriority, linePriority, noteWithAmount, quickGoal } from '../src/goals/quickAmount';

const NOTE = [
  'Groceries for the house',
  '#template-1 450',
  'Trip #template-2 1200 by 2027-06 repeat every year',
  '#template-3 up to 300 hold',
  '#template-4 500 up to 35000 hold',
  '#template 10% of all income',
  '#template-5 schedule Rent',
  '#template-5 200',
  '#template-6 25 repeat every week starting 2026-12-01',
  '#goal 5000',
  '#template remainder 2',
].join('\n');

test('a line is filled at its own #template number', () => {
  expect(noteGoals(NOTE).map(linePriority)).toEqual([1, 2, 3, 4, 0, 5, 5, 6, null, null]);
});

test('only a row with one goal and one amount to type gets the quick edit', () => {
  const quick = (p: number) => quickGoal(goalsAtPriority(NOTE, p))?.form.kind ?? null;
  expect(quick(1)).toBe('monthly');
  expect(quick(2)).toBe('by');
  expect(quick(3)).toBe('upTo');
  // A build-up: the amount is what goes in each month; the target stays.
  expect(quick(4)).toBe('build');
  // A percent has no amount; two goals at one priority need the full editor;
  // a line this app can't read only changes in the full editor.
  expect(quick(0)).toBeNull();
  expect(quick(5)).toBeNull();
  expect(quick(6)).toBeNull();
  expect(quick(7)).toBeNull();
});

test('a new amount rewrites only that line, in the template language', () => {
  const edit = (p: number, amount: number) => noteWithAmount(NOTE, quickGoal(goalsAtPriority(NOTE, p))!, amount)!.split('\n');
  const before = NOTE.split('\n');
  const changed = (after: string[]) => after.flatMap((l, i) => (l === before[i] ? [] : [l]));
  expect(changed(edit(1, 512.5))).toEqual(['#template-1 512.50']);
  // Text before the "#" stays, and so does the rest of the line.
  expect(changed(edit(2, 1500))).toEqual(['Trip #template-2 1500 by 2027-06 repeat every year']);
  expect(changed(edit(3, 350))).toEqual(['#template-3 up to 350 hold']);
  expect(changed(edit(4, 650))).toEqual(['#template-4 650 up to 35000 hold']);
  expect(edit(1, 9).length).toBe(before.length);
});

test('a line that changed since it was read is left alone', () => {
  const goal = quickGoal(goalsAtPriority(NOTE, 1))!;
  expect(noteWithAmount(NOTE.replace('#template-1 450', '#template-1 460'), goal, 500)).toBeNull();
});
