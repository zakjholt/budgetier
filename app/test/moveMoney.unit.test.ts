// Moving money in the category sheet, as pure logic: where money comes from
// and goes to, the amount it starts with, and what a raise does to To budget.
import { parseAmount, raiseShortfall } from '../src/screens/budget/AmountEditor';
import { rankSources, rankTargets, TO_BUDGET } from '../src/screens/budget/coverSources';
import { coverDone } from '../src/screens/budget/CoverScreen';
import { amountForPick, moveAction, startAmount, withToBudget } from '../src/screens/budget/MoveMoney';

const cats = [
  { id: 'rest', name: 'Restaurants', group: 'everyday' },
  { id: 'groc', name: 'Groceries', group: 'everyday' },
  { id: 'gifts', name: 'Gifts', group: 'seasonal' },
  { id: 'xmas', name: 'Christmas', group: 'seasonal' },
  { id: 'gas', name: 'Gas', group: 'everyday' },
  { id: 'save', name: 'Savings', group: 'savings' },
];
const balances: Record<string, number> = { rest: 48834, groc: 25782, gifts: -6867, xmas: 10000, gas: -1200, save: 900000, [TO_BUDGET]: 0 };

describe('rankTargets', () => {
  test('puts what went over first, most over first, then To budget, then the same group', () => {
    const order = rankTargets(cats[0], cats, balances, 'To budget').map(s => s.id);
    expect(order).toEqual(['gifts', 'gas', TO_BUDGET, 'groc', 'xmas', 'save']);
  });

  test('keeps To budget among the suggestions even when more categories went over', () => {
    const many = [...cats, { id: 'a', name: 'A', group: 'x' }, { id: 'b', name: 'B', group: 'x' }, { id: 'c', name: 'C', group: 'x' }];
    const over = { ...balances, a: -100, b: -200, c: -300 };
    const shown = withToBudget(rankTargets(cats[0], many, over, 'To budget'), 4).map(s => s.id);
    expect(shown).toHaveLength(4);
    expect(shown).toContain(TO_BUDGET);
    expect(shown.slice(0, 3)).toEqual(['gifts', 'gas', 'c']);
  });

  test('never offers the category itself', () => {
    expect(rankTargets(cats[1], cats, balances, 'To budget').map(s => s.id)).not.toContain('groc');
  });
});

describe('rankSources', () => {
  test('leaves out categories with nothing left and puts set-aside ones last', () => {
    const order = rankSources(cats[2], cats, balances, new Set(['save']), 'To budget').map(s => s.id);
    expect(order).toEqual(['xmas', 'rest', 'groc', 'save']);
  });

  test('offers To budget first when it has money', () => {
    const order = rankSources(cats[2], cats, { ...balances, [TO_BUDGET]: 500 }, new Set(), 'To budget').map(s => s.id);
    expect(order[0]).toBe(TO_BUDGET);
  });
});

describe('the amount a move starts with', () => {
  test('moving out starts empty, so it never reads as emptying the category; moving in starts at what is over', () => {
    expect(startAmount('out', 48834)).toBe(0);
    expect(startAmount('out', -500)).toBe(0);
    expect(startAmount('in', -6867)).toBe(6867);
    expect(startAmount('in', 100)).toBe(0);
  });

  test('picking a category that went over moves just what it needs', () => {
    expect(amountForPick('out', 48834, { id: 'gifts', name: 'Gifts', group: '', left: -6867 })).toBe(6867);
    // Unless this category has less than that.
    expect(amountForPick('out', 5000, { id: 'gifts', name: 'Gifts', group: '', left: -6867 })).toBe(5000);
    // Anywhere else, the person says how much.
    expect(amountForPick('out', 48834, { id: 'groc', name: 'Groceries', group: '', left: 25782 })).toBe(0);
  });

  test('moving in takes no more than the source has', () => {
    expect(amountForPick('in', -6867, { id: 'xmas', name: 'Christmas', group: '', left: 10000 })).toBe(6867);
    expect(amountForPick('in', -6867, { id: 'xmas', name: 'Christmas', group: '', left: 4000 })).toBe(4000);
  });
});

describe('moveAction', () => {
  test('moving out goes from this category to the other, To budget included', () => {
    expect(moveAction('2026-12', 'out', 'rest', 'gifts', 6867, 'USD')).toEqual({
      month: '2026-12',
      type: 'transfer-category',
      args: { amount: 6867, from: 'rest', to: 'gifts', currencyCode: 'USD' },
    });
    expect(moveAction('2026-12', 'out', 'rest', TO_BUDGET, 100, 'USD').args).toMatchObject({ from: 'rest', to: TO_BUDGET });
  });

  test('moving in from To budget budgets it; from a category, transfers it here', () => {
    expect(moveAction('2026-12', 'in', 'gifts', TO_BUDGET, 6867, 'USD')).toEqual({
      month: '2026-12',
      type: 'transfer-available',
      args: { amount: 6867, category: 'gifts' },
    });
    expect(moveAction('2026-12', 'in', 'gifts', 'rest', 6867, 'USD').args).toMatchObject({ from: 'rest', to: 'gifts' });
  });
});

describe('the amount editor', () => {
  test('reads typed amounts with normal decimals', () => {
    expect(parseAmount('400')).toBe(40000);
    expect(parseAmount('12.5')).toBe(1250);
    expect(parseAmount('')).toBe(0);
    expect(parseAmount('abc')).toBeNull();
  });

  test('says how much of a raise To budget can’t cover', () => {
    expect(raiseShortfall(60000, 70000, 12000)).toEqual({ more: 10000, short: 0 });
    expect(raiseShortfall(60000, 80000, 12000)).toEqual({ more: 20000, short: 8000 });
    // Already over-budgeted: all of the raise is short.
    expect(raiseShortfall(60000, 61000, -500)).toEqual({ more: 1000, short: 1000 });
    expect(raiseShortfall(60000, 45000, 0)).toEqual({ more: -15000, short: 0 });
  });
});

describe('the cover toast', () => {
  const t = ((key: string, o: Record<string, unknown> = {}) => key.replace(/{{(\w+)}}/g, (_, n: string) => String(o[n]))) as never;
  const money = (n: number) => (n / 100).toFixed(2);

  test('a full cover says it is covered', () => {
    expect(coverDone(t, ['Clothing'], [], money)).toBe('Covered Clothing.');
  });

  test('a partial cover says what is still over, so it never reads as done', () => {
    expect(coverDone(t, ['Clothing'], [{ name: 'Clothing', left: 4242 }], money)).toBe('Covered part of Clothing. It’s still over by 42.42.');
    expect(coverDone(t, ['Clothing', 'Gifts'], [{ name: 'Gifts', left: 500 }], money)).toBe('Covered 2 categories. Gifts is still over by 5.00.');
  });
});
