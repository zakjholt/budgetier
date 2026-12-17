import {
  UNCATEGORIZED,
  categoryMonths,
  changes,
  dayCutoff,
  firstMonth,
  keptReport,
  monthSums,
  planRows,
  topPayees,
  usualMonths,
} from '../src/reports/monthReport';
import type { ReportTx } from '../src/reports/monthReport';

const INCOME = new Set(['salary']);
const tx = (date: string, category: string | null, amount: number, payee: string | null = null): ReportTx => ({ date, category, amount, payee });

// Four finished months of history, then December in progress.
const TXS: ReportTx[] = [];
for (const m of ['2026-08', '2026-09', '2026-10', '2026-11']) {
  TXS.push(tx(`${m}-01`, 'salary', 500000));
  TXS.push(tx(`${m}-03`, 'rent', -150000, 'landlord'));
  TXS.push(tx(`${m}-05`, 'food', -20000, 'market'));
  TXS.push(tx(`${m}-20`, 'food', -20000, 'market'));
  TXS.push(tx(`${m}-10`, 'fuel', -10000, 'station'));
}
TXS.push(tx('2026-12-01', 'salary', 500000));
TXS.push(tx('2026-12-03', 'rent', -150000, 'landlord'));
TXS.push(tx('2026-12-05', 'food', -20000, 'market'));
TXS.push(tx('2026-12-08', 'food', -45000, 'cafe'));
TXS.push(tx('2026-12-02', null, -3000, 'kiosk'));
TXS.push(tx('2026-12-04', null, 2500, 'refund'));

test('sums a month, with uncategorized money in as income and out as its own category', () => {
  const s = monthSums(TXS, INCOME, '2026-12');
  expect(s.income).toBe(502500);
  expect(s.spending).toBe(218000);
  expect(s.byCategory.get('food')).toBe(65000);
  expect(s.byCategory.get(UNCATEGORIZED)).toBe(3000);
  expect(monthSums(TXS, INCOME, '2026-12', 4).byCategory.get('food')).toBeUndefined();
});

test('usual months are the finished months before, newest first, from the first month with data', () => {
  expect(firstMonth(TXS)).toBe('2026-08');
  expect(usualMonths('2026-12', '2026-08')).toEqual(['2026-11', '2026-10', '2026-09', '2026-08']);
  expect(usualMonths('2026-12', null)).toEqual([]);
  expect(usualMonths('2027-12', '2020-01')).toHaveLength(12);
});

test('a month in progress compares up to today, a finished one does not', () => {
  expect(dayCutoff('2026-12', '2026-12-17')).toBe(17);
  expect(dayCutoff('2026-11', '2026-12-17')).toBeNull();
});

test('kept is income less spending, with the usual share', () => {
  const k = keptReport(TXS, INCOME, '2026-12', usualMonths('2026-12', '2026-08'));
  expect(k.kept).toBe(284500);
  expect(k.rate).toBeCloseTo(284500 / 502500);
  expect(k.usualRate).toBeCloseTo(300000 / 500000);
  expect(keptReport([], INCOME, '2026-12', []).rate).toBeNull();
});

test('changes hold the same days of usual months and skip small moves', () => {
  const usual = usualMonths('2026-12', '2026-08');
  // By day 10, food is usually 200.00 (only the 5th), this December 650.00.
  const list = changes(TXS, INCOME, '2026-12', usual, 10);
  expect(list[0]).toEqual({ category: 'food', now: 65000, usual: 20000, delta: 45000 });
  // Fuel (100.00 by the 10th, none this month) is down.
  expect(list.find(c => c.category === 'fuel')?.delta).toBe(-10000);
  // Rent is the same every month, so it isn't listed.
  expect(list.some(c => c.category === 'rent')).toBe(false);
  // Too little history says nothing.
  expect(changes(TXS, INCOME, '2026-12', usual.slice(0, 2), 10)).toEqual([]);
});

test('plan rows put categories over plan first, then the most used', () => {
  const numbers = new Map([
    ['rent', { budgeted: 150000, spent: 150000, balance: 0 }],
    ['food', { budgeted: 40000, spent: 65000, balance: -25000 }],
    ['fuel', { budgeted: 10000, spent: 2000, balance: 8000 }],
    ['gifts', { budgeted: 0, spent: 0, balance: 0 }],
  ]);
  const rows = planRows(['rent', 'food', 'fuel', 'gifts', 'missing'], numbers);
  expect(rows.map(r => [r.id, r.over])).toEqual([
    ['food', true],
    ['rent', false],
    ['fuel', false],
  ]);
  expect(rows[1].used).toBe(1);
  expect(rows[2].used).toBeCloseTo(0.2);
});

test('one category by month, and where its money went', () => {
  expect(categoryMonths(TXS, 'food', ['2026-11', '2026-12'])).toEqual([40000, 65000]);
  expect(topPayees(TXS, 'food', '2026-12')).toEqual([
    { payee: 'cafe', amount: 45000, count: 1 },
    { payee: 'market', amount: 20000, count: 1 },
  ]);
});
