import { suggest, usualCategory } from '../src/screens/budget/sortCharges';

test('a usual category needs two charges and a clear lead', () => {
  expect(usualCategory([])).toBeNull();
  expect(usualCategory(['food'])).toBeNull();
  expect(usualCategory(['food', 'food'])).toBe('food');
  expect(usualCategory(['food', 'fun', 'food', 'fun'])).toBeNull();
  expect(usualCategory(['food', 'fun', 'food', null])).toBe('food');
});

test('what was just picked for a payee comes before its history', () => {
  const rows = [
    { id: 'a', payee: 'shop' },
    { id: 'b', payee: 'shop' },
    { id: 'c', payee: 'new' },
    { id: 'd', payee: null },
  ];
  const history = new Map([['shop', ['food', 'food']]]);
  const before = suggest(rows, new Map(), history);
  expect(before.get('a')).toEqual({ category: 'food', why: 'usual' });
  expect(before.has('c')).toBe(false);
  expect(before.has('d')).toBe(false);
  const after = suggest(rows, new Map([['shop', 'gifts'], ['new', 'fun']]), history);
  expect(after.get('b')).toEqual({ category: 'gifts', why: 'picked' });
  expect(after.get('c')).toEqual({ category: 'fun', why: 'picked' });
});
