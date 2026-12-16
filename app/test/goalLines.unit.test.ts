import {
  addGoalLine,
  formatGoalLine,
  noteGoals,
  parseAmountInput,
  parseGoalLine,
  removeGoalLine,
  replaceGoalLine,
} from '../src/goals/goalLines';

const HIS = [
  'Groceries for the house',
  '#template-1 450',
  '#template-2 1200 by 2027-06 repeat every year',
  'Car insurance #template-3 up to 300',
  '#template 10% of all income',
  '#template-4 schedule Rent',
  '#template average 6 months',
  '#template-2 schedule full Loan [increase 5%]',
  '#template 25 repeat every week starting 2026-12-01',
  '#goal 5000',
  '#template remainder 2',
  '#cleanup source',
  '',
].join('\n');

test('reads every goal line with the form it describes', () => {
  const goals = noteGoals(HIS);
  expect(goals.map(g => [g.index, g.form.kind])).toEqual([
    [1, 'monthly'],
    [2, 'by'],
    [3, 'upTo'],
    [4, 'percent'],
    [5, 'schedule'],
    [6, 'average'],
    [7, 'custom'],
    [8, 'custom'],
    [9, 'goal'],
    [10, 'custom'],
  ]);
  expect(goals[0].form).toEqual({ kind: 'monthly', amount: 450, priority: 1 });
  expect(goals[1].form).toEqual({ kind: 'by', amount: 1200, month: '2027-06', yearly: true, priority: 2 });
  expect(goals[2].form).toEqual({ kind: 'upTo', amount: 300, hold: false, priority: 3 });
});

test('every form this editor offers writes back the same line it read', () => {
  for (const line of [
    '#template-1 450',
    '#template 12.50',
    '#template-2 1200 by 2027-06 repeat every year',
    '#template 800 by 2027-01',
    '#template-3 up to 300',
    '#template-4 up to 35000 hold',
    '#template-4 500 up to 35000 hold',
    '#template 25.50 up to 300',
    '#template 10% of all income',
    '#template-4 schedule Rent',
    '#template average 6 months',
    '#goal 5000',
    '#template remainder',
  ]) {
    expect(formatGoalLine(parseGoalLine(line))).toBe(line);
  }
});

test('editing one line leaves every other line of the note exactly as written', () => {
  const goals = noteGoals(HIS);
  const car = goals[2];
  const next = replaceGoalLine(HIS, car.index, car.line, formatGoalLine({ kind: 'upTo', amount: 350, hold: false, priority: 3 }))!;
  const before = HIS.split('\n');
  const after = next.split('\n');
  expect(after[3]).toBe('Car insurance #template-3 up to 350');
  after.forEach((l, i) => i !== 3 && expect(l).toBe(before[i]));

  // A stale edit is refused rather than landing on the wrong line.
  expect(replaceGoalLine(next, car.index, car.line, '#template 1')).toBeNull();

  const removed = removeGoalLine(HIS, goals[9].index, goals[9].line)!;
  expect(removed.split('\n')).toEqual(before.filter((_, i) => i !== 10));

  expect(addGoalLine('', '#template 5')).toBe('#template 5');
  expect(addGoalLine('Note', '#template 5')).toBe('Note\n#template 5');
  expect(addGoalLine('Note\n', '#template 5')).toBe('Note\n#template 5');
});

test('reads amounts the way people type them', () => {
  expect(parseAmountInput('1,200.50')).toBe(1200.5);
  expect(parseAmountInput('$45')).toBe(45);
  expect(parseAmountInput('12,5')).toBe(12.5);
  expect(parseAmountInput('1,200')).toBe(1200);
  expect(parseAmountInput('abc')).toBeNull();
});

test('a set amount every month until a target reads as a build-up', () => {
  expect(parseGoalLine('#template-4 500 up to 35000 hold')).toEqual({ kind: 'build', amount: 500, target: 35000, hold: true, priority: 4 });
  expect(parseGoalLine('#template-4 up to 35000 hold')).toEqual({ kind: 'upTo', amount: 35000, hold: true, priority: 4 });
  // Other limits, like a weekly one, stay written by hand.
  expect(parseGoalLine('#template 50 up to 300 per week starting 2026-12-01').kind).toBe('custom');
});
