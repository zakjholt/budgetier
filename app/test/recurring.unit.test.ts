// The bill finder: which payees' charges repeat, how often, how much, and
// whether they are still going.
import { addMonths, cadenceDate, findRecurring, recurringFor, type Charge } from '../src/screens/bills/recurring';

const today = '2026-12-29';
let n = 0;
const charge = (date: string, amount: number, payee = 'netflix', account = 'checking', category: string | null = 'subs'): Charge => ({
  id: `t${n++}`,
  date,
  amount: -amount,
  payee,
  account,
  category,
});
const monthly = (from: string, count: number, amount: number | ((i: number) => number), payee = 'netflix') =>
  Array.from({ length: count }, (_, i) => charge(addMonths(from, i), typeof amount === 'number' ? amount : amount(i), payee));

test('months move by whole months and keep the day where they can', () => {
  expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  expect(addMonths('2026-12-12', 1)).toBe('2027-01-12');
  expect(addMonths('2026-03-15', -13)).toBe('2025-02-15');
});

test('a steady monthly charge is a bill, due a month after the latest', () => {
  const r = recurringFor(monthly('2026-01-12', 12, 1549), today)!;
  expect(r).toMatchObject({ cadence: 'monthly', amount: 1549, approx: false, range: null, priceChange: null, next: '2027-01-12', last: '2026-12-12', category: 'subs' });
  expect(r.charges).toHaveLength(12);
  expect(r.confidence).toBeGreaterThan(0.8);
});

test('a date a day or two off still counts, and the bill is "about" when amounts move a little', () => {
  const list = [charge('2026-09-03', 6000), charge('2026-10-01', 6150), charge('2026-11-02', 5980), charge('2026-12-01', 6040)];
  expect(recurringFor(list, today)).toMatchObject({ cadence: 'monthly', approx: true });
});

test('a price rise on the latest charge is the new amount', () => {
  const r = recurringFor(monthly('2026-03-05', 10, i => (i === 9 ? 1799 : 1549)), today)!;
  expect(r).toMatchObject({ amount: 1799, approx: false, priceChange: { from: 1549, to: 1799 } });
});

test('a bill that moves a lot, like power, is about its recent average with the range seen', () => {
  const amounts = [8200, 9100, 12400, 13800, 11000, 9000];
  const r = recurringFor(monthly('2026-07-20', 6, i => amounts[i], 'power'), today)!;
  expect(r.cadence).toBe('monthly');
  expect(r.approx).toBe(true);
  expect(r.range).toEqual({ low: 8200, high: 13800 });
  expect(r.amount).toBe(Math.round((11000 + 9000 + 13800) / 3));
});

test('weekly shopping that changes every time isn’t a bill', () => {
  const list = Array.from({ length: 10 }, (_, i) => charge(`2026-${String(10 + Math.floor(i / 4)).padStart(2, '0')}-${String(1 + (i % 4) * 7).padStart(2, '0')}`, 4000 + i * 1300, 'grocer'));
  expect(recurringFor(list, today)).toBeNull();
});

test('a weekly class at the same price is', () => {
  const list = Array.from({ length: 6 }, (_, i) => charge(new Date(Date.UTC(2026, 10, 17 + i * 7)).toISOString().slice(0, 10), 2500, 'yoga'));
  expect(recurringFor(list, today)).toMatchObject({ cadence: 'weekly', amount: 2500 });
});

test('every two weeks, every three months and yearly', () => {
  const biweekly = Array.from({ length: 5 }, (_, i) => charge(new Date(Date.UTC(2026, 9, 23 + i * 14)).toISOString().slice(0, 10), 3000, 'cleaner'));
  expect(recurringFor(biweekly, today)?.cadence).toBe('biweekly');
  const water = [charge('2026-03-10', 9100, 'water'), charge('2026-06-09', 8800, 'water'), charge('2026-09-11', 9300, 'water'), charge('2026-12-10', 9000, 'water')];
  expect(recurringFor(water, today)).toMatchObject({ cadence: 'quarterly', next: '2027-03-10' });
  const prime = [charge('2025-02-14', 13900, 'prime'), charge('2026-02-14', 13900, 'prime')];
  expect(recurringFor(prime, today)).toMatchObject({ cadence: 'yearly', amount: 13900, next: '2027-02-14' });
});

test('a subscription that stopped isn’t offered', () => {
  expect(recurringFor(monthly('2026-01-12', 6, 999), today)).toBeNull();
});

test('an odd extra purchase from the same payee doesn’t break the pattern', () => {
  const list = [...monthly('2026-06-03', 7, 1299, 'spotify'), charge('2026-09-20', 400, 'spotify')];
  expect(recurringFor(list, today)).toMatchObject({ cadence: 'monthly', amount: 1299 });
});

test('a next date that has passed moves on to the one after', () => {
  // Last charge Nov 30: Dec 30 is still ahead.
  expect(recurringFor(monthly('2026-08-30', 4, 5000), today)?.next).toBe('2026-12-30');
  // Paid on the 25th up to November; December's was due four days ago, so January's is next.
  expect(recurringFor(monthly('2026-07-25', 5, 5000), today)?.next).toBe('2027-01-25');
});

test('the finder leaves out payees with a bill, money in and transfers, one bill per payee', () => {
  const list = [
    ...monthly('2026-01-12', 12, 1549),
    ...monthly('2026-02-01', 11, 150000, 'rent'),
    ...monthly('2026-01-15', 12, 4500, 'phone'),
    { ...charge('2026-12-15', 0, 'paycheck'), amount: 250000 },
  ];
  const found = findRecurring(list, today, new Set(['phone']));
  expect(found.map(r => r.payee).sort()).toEqual(['netflix', 'rent']);
});

test('a bill’s date condition repeats on its cadence', () => {
  expect(cadenceDate('biweekly', '2027-01-08')).toMatchObject({ frequency: 'weekly', interval: 2, start: '2027-01-08', endMode: 'never' });
  expect(cadenceDate('quarterly', '2027-01-08')).toMatchObject({ frequency: 'monthly', interval: 3 });
  expect(cadenceDate('yearly', '2027-01-08')).toMatchObject({ frequency: 'yearly', interval: 1 });
});
