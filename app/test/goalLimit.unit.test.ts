// The monthly goal limit: a normal month worked out from income, the limit
// suggested from it, and where the goals in Actual's fill order run out.
import {
  DEFAULT_LIMIT,
  formatLimitSettings,
  normalIncome,
  parseLimitSettings,
  suggestedLimit,
  waterline,
  splitPlan,
  fillFromLeft,
  priorityChanges,
  type GoalRow,
} from '../src/goals/goalLimit';

const k = (n: number) => n * 100;

describe('normalIncome', () => {
  // Twelve months, oldest first, with a bonus in month 9.
  const year = [5000, 5100, 4900, 5200, 5000, 5100, 4800, 5300, 9000, 5000, 5200, 4700].map(k);

  test('median of the last 6 months', () => {
    const r = normalIncome(year, 'median6');
    expect(r.used).toEqual([...Array(6).fill(false), ...Array(6).fill(true)]);
    // Last six: 4800 5300 9000 5000 5200 4700, middle two 5000 and 5200.
    expect(r.normal).toBe(k(5100));
  });

  test('average of 12 leaves out the bonus month', () => {
    const r = normalIncome(year, 'avg12');
    expect(r.outliers.filter(Boolean)).toHaveLength(1);
    expect(r.outliers[8]).toBe(true);
    const kept = year.filter((_, i) => i !== 8);
    expect(r.normal).toBe(Math.round(kept.reduce((a, b) => a + b, 0) / kept.length));
  });

  test('lowest of the last 3 months', () => {
    const r = normalIncome(year, 'low3');
    expect(r.used.filter(Boolean)).toHaveLength(3);
    expect(r.normal).toBe(k(4700));
  });

  test('works with fewer months than the method asks for, and with none', () => {
    expect(normalIncome([k(3000), k(4000)], 'median6').normal).toBe(k(3500));
    expect(normalIncome([], 'low3').normal).toBeNull();
  });
});

test('suggested limit keeps the chosen room and rounds to 10', () => {
  expect(suggestedLimit(k(5100), 10)).toBe(k(4590));
  expect(suggestedLimit(k(5123), 0)).toBe(k(5120));
  expect(suggestedLimit(k(5100), 20)).toBe(k(4080));
});

test('limit settings round-trip and fall back on anything odd', () => {
  const s = { method: 'low3' as const, room: 15, fixed: k(4000) };
  expect(parseLimitSettings(formatLimitSettings(s))).toEqual(s);
  expect(parseLimitSettings(null)).toEqual(DEFAULT_LIMIT);
  expect(parseLimitSettings('not json')).toEqual(DEFAULT_LIMIT);
  expect(parseLimitSettings('{"method":"best","room":500,"fixed":-3}')).toEqual(DEFAULT_LIMIT);
});

describe('waterline', () => {
  const row = (categoryId: string, priority: number, amount: number): GoalRow => ({
    key: `${categoryId}:${priority}`,
    categoryId,
    name: categoryId,
    priority,
    amount: k(amount),
    detail: '',
  });
  const order = (id: string) => ['rent', 'food', 'car', 'fun', 'trip'].indexOf(id);

  test('fills by priority, then category order, and finds where the limit runs out', () => {
    const w = waterline([row('trip', 3, 400), row('fun', 2, 300), row('food', 1, 600), row('rent', 1, 1500)], k(2300), order);
    expect(w.rows.map(r => r.categoryId)).toEqual(['rent', 'food', 'fun', 'trip']);
    expect(w.rows.map(r => r.state)).toEqual(['in', 'in', 'partial', 'out']);
    expect(w.rows[2].got).toBe(k(200));
    expect(w.rows[3].got).toBe(0);
    expect(w.total).toBe(k(2800));
    expect(w.over).toBe(k(500));
    expect(w.short).toBe(2);
    expect(w.lineAt).toBe(2);
  });

  test('everything fits under the limit', () => {
    const w = waterline([row('rent', 1, 1500), row('food', 2, 600)], k(3000), order);
    expect(w.rows.every(r => r.state === 'in')).toBe(true);
    expect(w.over).toBe(0);
    expect(w.lineAt).toBe(-1);
  });

  test('goals with no priority are always filled, even past the limit', () => {
    const w = waterline([row('car', 0, 900), row('rent', 1, 1500)], k(1000), order);
    expect(w.rows[0]).toMatchObject({ categoryId: 'car', state: 'in', got: k(900) });
    expect(w.rows[1]).toMatchObject({ categoryId: 'rent', state: 'partial', got: k(100) });
  });
});

describe('refills at the last priority', () => {
  const row = (categoryId: string, priority: number, amount: number, refill = false): GoalRow => ({
    key: `${categoryId}:${priority}`,
    categoryId,
    name: categoryId,
    priority,
    amount: k(amount),
    detail: '',
    refill,
  });
  const order = (id: string) => ['rent', 'food', 'fund', 'trip'].indexOf(id);

  test('go to their own section, outside the limit', () => {
    const { main, leftover } = splitPlan([row('rent', 1, 1500), row('fund', 4, 16000, true), row('trip', 4, 300, true)]);
    expect(main.map(r => r.categoryId)).toEqual(['rent']);
    expect(leftover.map(r => r.categoryId)).toEqual(['fund', 'trip']);
  });

  test('stay in the list when something else shares the last priority, or they fill earlier', () => {
    expect(splitPlan([row('fund', 4, 100, true), row('trip', 4, 300)]).leftover).toEqual([]);
    expect(splitPlan([row('fund', 1, 100, true), row('trip', 2, 300)]).leftover).toEqual([]);
    expect(splitPlan([row('fund', 0, 100, true)]).leftover).toEqual([]);
  });

  test('share what is left in category order', () => {
    const r = fillFromLeft([row('trip', 4, 300, true), row('fund', 4, 1000, true)], k(1100), order);
    expect(r.map(x => [x.categoryId, x.got, x.state])).toEqual([
      ['fund', k(1000), 'in'],
      ['trip', k(100), 'partial'],
    ]);
    expect(fillFromLeft([row('fund', 4, 1000, true)], -k(50), order)[0]).toMatchObject({ got: 0, state: 'out' });
  });
});

describe('refills at the end of the list', () => {
  const row = (categoryId: string, priority: number, amount: number, refill = false): GoalRow => ({
    key: `${categoryId}:${priority}`,
    categoryId,
    name: categoryId,
    priority,
    amount: k(amount),
    detail: '',
    refill,
  });
  const order = (id: string) => ['rent', 'food', 'fund', 'trip'].indexOf(id);

  test('each with its own number, they still fill with what is left, in number order', () => {
    const { main, leftover } = splitPlan([row('trip', 3, 300, true), row('rent', 1, 1500), row('fund', 4, 1000, true)], order);
    expect(main.map(r => r.categoryId)).toEqual(['rent']);
    expect(leftover.map(r => r.categoryId)).toEqual(['trip', 'fund']);
    const r = fillFromLeft(leftover, k(500), order);
    expect(r.map(x => [x.categoryId, x.got])).toEqual([
      ['trip', k(300)],
      ['fund', k(200)],
    ]);
  });

  test('a refill with something after it stays in the list', () => {
    expect(splitPlan([row('fund', 2, 100, true), row('trip', 3, 300)], order).leftover).toEqual([]);
  });
});

describe('priorityChanges', () => {
  const row = (categoryId: string, priority: number): GoalRow => ({
    key: `${categoryId}:${priority}`,
    categoryId,
    name: categoryId,
    priority,
    amount: 0,
    detail: '',
  });
  // Changes in a fixed order, so the tests read the same whatever order they come in.
  const sorted = <T extends { categoryId: string; from: number }>(list: T[]) =>
    [...list].sort((a, b) => a.categoryId.localeCompare(b.categoryId) || a.from - b.from);

  test('a goal dropped between two others takes the number between them, and the rest move up one', () => {
    const goals = [row('a', 1), row('b', 2), row('c', 3), row('d', 4)];
    expect(sorted(priorityChanges(goals, 'd:4', { top: false, beforeKey: 'b:2' }))).toEqual(sorted([
      { categoryId: 'b', from: 2, to: 3 },
      { categoryId: 'c', from: 3, to: 4 },
      { categoryId: 'd', from: 4, to: 2 },
    ]));
    // Down to the end.
    expect(sorted(priorityChanges(goals, 'a:1', { top: false, beforeKey: null }))).toEqual(sorted([
      { categoryId: 'b', from: 2, to: 1 },
      { categoryId: 'c', from: 3, to: 2 },
      { categoryId: 'd', from: 4, to: 3 },
      { categoryId: 'a', from: 1, to: 4 },
    ]));
    // Dropped where it already is.
    expect(sorted(priorityChanges(goals, 'b:2', { top: false, beforeKey: 'c:3' }))).toEqual([]);
  });

  test('goals that shared a number each get their own, in the order Actual filled them', () => {
    // Two at 1 and two at 2, already in fill order (category order within a number).
    const goals = [row('top', 0), row('a', 1), row('b', 1), row('c', 2), row('d', 2)];
    expect(sorted(priorityChanges(goals, 'd:2', { top: false, beforeKey: 'b:1' }))).toEqual(sorted([
      { categoryId: 'b', from: 1, to: 3 },
      { categoryId: 'c', from: 2, to: 4 },
      { categoryId: 'd', from: 2, to: 2 },
    ].filter(c => c.from !== c.to)));
  });

  test('to and from the top, where goals have no number', () => {
    const goals = [row('top', 0), row('a', 1), row('b', 2), row('c', 3)];
    expect(sorted(priorityChanges(goals, 'b:2', { top: true }))).toEqual(sorted([
      { categoryId: 'b', from: 2, to: 0 },
      { categoryId: 'c', from: 3, to: 2 },
    ]));
    expect(sorted(priorityChanges(goals, 'top:0', { top: false, beforeKey: 'a:1' }))).toEqual(sorted([
      { categoryId: 'top', from: 0, to: 1 },
      { categoryId: 'a', from: 1, to: 2 },
      { categoryId: 'b', from: 2, to: 3 },
      { categoryId: 'c', from: 3, to: 4 },
    ]));
    expect(priorityChanges(goals, 'top:0', { top: true })).toEqual([]);
  });

  test('a category with goals at two numbers keeps them apart', () => {
    const goals = [row('a', 1), row('b', 2), row('a', 3)];
    expect(sorted(priorityChanges(goals, 'a:3', { top: false, beforeKey: 'a:1' }))).toEqual(sorted([
      { categoryId: 'a', from: 1, to: 2 },
      { categoryId: 'b', from: 2, to: 3 },
      { categoryId: 'a', from: 3, to: 1 },
    ]));
  });
});
