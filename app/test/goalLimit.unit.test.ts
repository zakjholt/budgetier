// The monthly goal limit: a normal month worked out from income, the limit
// suggested from it, and where the goals in Actual's fill order run out.
import {
  DEFAULT_LIMIT,
  formatLimitSettings,
  normalIncome,
  parseLimitSettings,
  suggestedLimit,
  waterline,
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
