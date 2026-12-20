import { describe, expect, test } from 'vitest';

import { placement, planFill } from '../src/goals/fill';
import type { GoalRow } from '../src/goals/goalLimit';

const row = (categoryId: string, priority: number, amount: number): GoalRow => ({
  key: `${categoryId}:${priority}`,
  categoryId,
  name: categoryId,
  priority,
  amount,
  detail: '',
});
const order = (id: string) => ['food', 'rest', 'clothing', 'gift', 'fun', 'save'].indexOf(id);
const none = () => 0;

// The demo budget's plan: Food is Top, then Restaurants, Clothing, and Gift tops up last.
const rows = [row('food', 0, 40000), row('rest', 1, 30000), row('clothing', 2, 5000), row('gift', 3, 10000)];

describe('planFill', () => {
  test('stops at the limit and leaves the rest in To budget', () => {
    const r = planFill({ rows, order, limit: 80000, available: 88500, budgeted: none, mode: 'empty' });
    expect(r.amounts.get('food')).toBe(40000);
    expect(r.amounts.get('rest')).toBe(30000);
    expect(r.amounts.get('clothing')).toBe(5000);
    expect(r.amounts.get('gift')).toBe(5000);
    expect(r.total).toBe(80000);
    expect(r.stoppedBy).toBe('limit');
  });

  test('stops when the money runs out first', () => {
    const r = planFill({ rows, order, limit: 80000, available: 60000, budgeted: none, mode: 'empty' });
    expect(r.amounts.get('food')).toBe(40000);
    expect(r.amounts.get('rest')).toBe(20000);
    expect(r.amounts.get('clothing')).toBe(0);
    expect(r.stoppedBy).toBe('money');
  });

  test('Top goals count against the limit too', () => {
    const r = planFill({ rows: [row('food', 0, 90000), row('rest', 1, 30000)], order, limit: 80000, available: 200000, budgeted: none, mode: 'empty' });
    expect(r.amounts.get('food')).toBe(80000);
    expect(r.amounts.get('rest')).toBe(0);
  });

  test('with no limit it fills until the money runs out', () => {
    const r = planFill({ rows, order, limit: null, available: 200000, budgeted: none, mode: 'empty' });
    expect(r.total).toBe(85000);
    expect(r.stoppedBy).toBeNull();
  });

  test('empty mode keeps categories already budgeted, and counts them against the limit', () => {
    const budgeted = (id: string) => (id === 'rest' ? 30000 : 0);
    const r = planFill({ rows, order, limit: 80000, available: 58500, budgeted, mode: 'empty' });
    expect(r.amounts.has('rest')).toBe(false);
    expect(r.amounts.get('food')).toBe(40000);
    expect(r.amounts.get('clothing')).toBe(5000);
    expect(r.amounts.get('gift')).toBe(5000);
  });

  test('all mode replaces what is budgeted, freeing it to give out again', () => {
    const budgeted = (id: string) => (id === 'gift' ? 15000 : 0);
    const r = planFill({ rows, order, limit: 80000, available: 73500, budgeted, mode: 'all' });
    expect(r.amounts.get('gift')).toBe(5000);
    expect(r.total).toBe(80000);
  });

  test('a group fill touches only that group', () => {
    const r = planFill({ rows, order, limit: 80000, available: 88500, budgeted: none, mode: 'all', only: new Set(['clothing', 'gift']) });
    expect([...r.amounts.keys()].sort()).toEqual(['clothing', 'gift']);
    expect(r.amounts.get('gift')).toBe(10000);
  });

  test('leftover goals share what is left under the limit by weight', () => {
    const r = planFill({
      rows: [row('food', 0, 40000)],
      remainders: [
        { categoryId: 'fun', weight: 100 },
        { categoryId: 'save', weight: 300 },
      ],
      order,
      limit: 80000,
      available: 100000,
      budgeted: none,
      mode: 'empty',
    });
    expect(r.amounts.get('fun')).toBe(10000);
    expect(r.amounts.get('save')).toBe(30000);
    expect(r.total).toBe(80000);
  });

  test('whole amounts when decimals are hidden', () => {
    const r = planFill({ rows: [row('food', 1, 40000), row('rest', 2, 30000)], order, limit: 55050, available: 100000, budgeted: none, mode: 'empty', whole: true });
    expect(r.amounts.get('rest')).toBe(15000);
  });
});

describe('placement', () => {
  test('a goal past the limit gets what is left, with the goals before it', () => {
    const p = placement({ rows: [...rows, row('fun', 2, 12000)], order, limit: 80000, available: 88500, budgeted: none }, 'fun');
    expect(p.asks).toBe(12000);
    expect(p.gets).toBe(5000);
    expect(p.before).toEqual(['food', 'rest', 'clothing']);
    expect(p.stoppedBy).toBe('limit');
  });
});
