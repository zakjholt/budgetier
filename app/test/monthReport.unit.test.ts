import {
  UNCATEGORIZED,
  billCategories,
  countsIn,
  planSummary,
  autoDiscretionary,
  usualSpend,
  categoryMonths,
  changes,
  dayCutoff,
  firstMonth,
  keptReport,
  monthSums,
  planRows,
  projectMonth,
  topPayees,
  usualIncome,
  usualMonths,
} from '../src/reports/monthReport';
import { formatPicks, parsePicks, resolveDiscretionary } from '../src/reports/reportKinds';
import type { ReportTx } from '../src/reports/monthReport';

const INCOME = new Set(['salary']);
const tx = (date: string, category: string | null, amount: number, payee: string | null = null): ReportTx => ({ date, category, amount, payee });

// Four finished months of history, then December in progress.
const TXS: ReportTx[] = [];
for (const m of ['2026-08', '2026-09', '2026-10', '2026-11']) {
  TXS.push(tx(`${m}-01`, 'salary', 500000));
  TXS.push(tx(`${m}-03`, 'rent', -150000, 'landlord'));
  TXS.push(tx(`${m}-05`, 'food', -17500, 'market'));
  TXS.push(tx(`${m}-20`, 'food', -22500, 'market'));
  TXS.push(tx(`${m}-25`, 'food', -5000, 'bakery'));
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
  expect(k.usualRate).toBeCloseTo(295000 / 500000);
  expect(keptReport([], INCOME, '2026-12', []).rate).toBeNull();
});

test('changes hold the same days of usual months and skip small moves', () => {
  const usual = usualMonths('2026-12', '2026-08');
  // By day 10, food is usually 175.00 (only the 5th), this December 650.00.
  const list = changes(TXS, INCOME, '2026-12', usual, 10);
  expect(list[0]).toEqual({ category: 'food', now: 65000, usual: 17500, delta: 47500, wholeMonth: false });
  // Fuel is paid once a month, so not having paid it yet by the 10th isn't news.
  expect(list.some(c => c.category === 'fuel')).toBe(false);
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
  expect(categoryMonths(TXS, 'food', ['2026-11', '2026-12'])).toEqual([45000, 65000]);
  expect(topPayees(TXS, 'food', '2026-12')).toEqual([
    { payee: 'cafe', amount: 45000, count: 1 },
    { payee: 'market', amount: 20000, count: 1 },
  ]);
});

test('bills are steady payments to the same payees, everyday spending is not', () => {
  const usual = usualMonths('2026-12', '2026-08');
  const bills = billCategories(TXS, INCOME, usual);
  // Rent: one landlord, the same amount every month.
  expect(bills.has('rent')).toBe(true);
  // A loan paid every two weeks, the same amount each time, is a bill too.
  const loan = [...TXS, ...['08', '09', '10', '11'].flatMap(m => [tx(`2026-${m}-02`, 'loan', -40000, 'bank'), tx(`2026-${m}-16`, 'loan', -40000, 'bank')])];
  expect(billCategories(loan, INCOME, usual).has('loan')).toBe(true);
  // Food is a few trips a month for different amounts, so it's a shop, not a bill.
  expect(bills.has('food')).toBe(false);
  // Fuel is one steady payment a month here, like a bill, until it varies.
  expect(bills.has('fuel')).toBe(true);
  const varied = [...TXS, tx('2026-09-12', 'food', -30000, 'cafe'), tx('2026-10-15', 'food', -25000, 'deli'), tx('2026-11-11', 'fuel', -9000, 'other')];
  const b2 = billCategories(varied, INCOME, usual);
  expect(b2.has('rent')).toBe(true);
  expect(b2.has('food')).toBe(false);
  expect(billCategories(TXS, INCOME, usual.slice(0, 1)).size).toBe(0);
});

test('the plan looks only at discretionary categories, with bills and savings left off', () => {
  const ids = ['rent', 'internet', 'food', 'fun', 'fuel', 'gym', 'savings', 'trip'];
  const numbers = new Map([
    ['rent', { budgeted: 150000, spent: 150000, balance: 0 }],
    ['internet', { budgeted: 7499, spent: 0, balance: 7499 }],
    ['food', { budgeted: 60000, spent: 45000, balance: 15000 }],
    ['fun', { budgeted: 20000, spent: 25000, balance: -5000 }],
    ['fuel', { budgeted: 20000, spent: 2000, balance: 18000 }],
    ['gym', { budgeted: 5000, spent: 5000, balance: 0 }],
    // An emergency fund: 8,000.00 carried in, 200.00 added this month.
    ['savings', { budgeted: 20000, spent: 0, balance: 820000 }],
    // Planned every month and never spent.
    ['trip', { budgeted: 10000, spent: 0, balance: 40000 }],
  ]);
  const counts = new Map([
    ['rent', 1],
    ['food', 9],
    ['fun', 4],
    ['fuel', 1],
    ['gym', 4],
  ]);
  const spendUsual = new Map([
    ['rent', 150000],
    ['internet', 7499],
    ['food', 50000],
    ['fun', 15000],
    ['gym', 5000],
  ]);
  const auto = autoDiscretionary(ids, numbers, new Set(['internet']), counts, spendUsual, 4);
  // Bills (steady, or paid in full in one payment) and savings are not discretionary.
  expect(Object.fromEntries(auto)).toEqual({
    rent: false,
    internet: false,
    food: true,
    fun: true,
    fuel: true,
    gym: true,
    savings: false,
    trip: false,
  });
  // With too little history, a plan that's never spent may just be new.
  expect(autoDiscretionary(['trip'], numbers, new Set(), counts, spendUsual, 2).get('trip')).toBe(true);

  const plan = planSummary(ids, numbers, resolveDiscretionary(ids, new Map(), auto), 0.5);
  // Over plan first, then the fastest with money left, and used-up categories last.
  expect(plan.rows.map(r => r.id)).toEqual(['fun', 'food', 'fuel', 'gym']);
  expect(plan.left).toBe(33000);
  expect(plan.spent).toBe(77000);
  expect(plan.available).toBe(105000);
  expect(countsIn(TXS, '2026-12').get('food')).toBe(2);

  // Your choices win over the guess.
  const mine = planSummary(ids, numbers, resolveDiscretionary(ids, new Map([['savings', true], ['gym', false]]), auto), 0.5);
  expect(mine.rows.map(r => r.id).sort()).toEqual(['food', 'fuel', 'fun', 'savings']);
});

test('discretionary choices survive a round trip and ignore anything broken', () => {
  const picks = parsePicks(formatPicks(new Map([['b', false], ['a', true]])));
  expect([...picks]).toEqual([
    ['a', true],
    ['b', false],
  ]);
  // Choices saved by 0.1.74 as everyday, bill or left out carry over.
  expect([...parsePicks('{"kinds":{"a":"everyday","b":"bill","c":"out","d":"nope"}}')]).toEqual([
    ['a', true],
    ['b', false],
    ['c', false],
  ]);
  expect(parsePicks('not json').size).toBe(0);
  expect(parsePicks(undefined).size).toBe(0);
});

test('usual spending is the average month', () => {
  const usual = usualMonths('2026-12', '2026-08');
  expect(usualSpend(TXS, INCOME, usual).get('rent')).toBe(150000);
});

test('a bill that started a few months ago still counts as a bill', () => {
  const usual = usualMonths('2026-12', '2026-08');
  const newLoan = [...TXS, tx('2026-10-03', 'mortgage', -120000, 'lender'), tx('2026-11-03', 'mortgage', -120000, 'lender')];
  expect(billCategories(newLoan, INCOME, usual).has('mortgage')).toBe(true);
  // A shop seen in two months out of four is not.
  const twice = [...TXS, tx('2026-08-03', 'gifts', -5000, 'store'), tx('2026-10-03', 'gifts', -5000, 'store')];
  expect(billCategories(twice, INCOME, usual).has('gifts')).toBe(false);
});

test('things paid once or twice a month are held against a usual whole month', () => {
  const usual = usualMonths('2026-12', '2026-08');
  // The mortgage is paid on the 20th most months, but on the 3rd this December.
  const early = [
    ...TXS,
    ...['08', '09', '10', '11'].map(m => tx(`2026-${m}-20`, 'mortgage', -200000, 'lender')),
    tx('2026-12-03', 'mortgage', -200000, 'lender'),
  ];
  expect(changes(early, INCOME, '2026-12', usual, 10).some(c => c.category === 'mortgage')).toBe(false);
  // Paying more than a usual whole month does show, against the whole month.
  const more = [...early, tx('2026-12-04', 'mortgage', -100000, 'lender')];
  expect(changes(more, INCOME, '2026-12', usual, 10).find(c => c.category === 'mortgage')).toEqual({
    category: 'mortgage',
    now: 300000,
    usual: 200000,
    delta: 100000,
    wholeMonth: true,
  });
  // Bills can be left out altogether while the month runs.
  expect(changes(more, INCOME, '2026-12', usual, 10, 3, new Set(['mortgage'])).some(c => c.category === 'mortgage')).toBe(false);
});

test('a usual month’s income is the middle of the last six finished months', () => {
  const pay = (m: string, amount: number) => tx(`${m}-28`, 'salary', amount);
  const txs = [pay('2026-06', 400000), pay('2026-07', 500000), pay('2026-08', 500000), pay('2026-09', 900000), pay('2026-10', 500000), pay('2026-11', 480000)];
  const usual = usualMonths('2026-12', '2026-06');
  expect(usualIncome(txs, INCOME, usual)).toBe(500000);
  expect(usualIncome(txs, INCOME, ['2026-11'])).toBeNull();
  expect(usualIncome(txs, INCOME, ['2026-11', '2026-10'])).toBe(490000);
});

test('expected income comes from bills first, a usual month second', () => {
  const bills = { incomeBills: true, income: 320000, spending: 40000 };
  expect(projectMonth(100000, bills, 500000)).toEqual({ income: 320000, spending: 40000, incomeFrom: 'bills' });
  // No income bills: a usual month less what has come in, never below zero.
  const none = { incomeBills: false, income: 0, spending: 40000 };
  expect(projectMonth(100000, none, 500000)).toEqual({ income: 400000, spending: 40000, incomeFrom: 'usual' });
  expect(projectMonth(520000, none, 500000)).toEqual({ income: 0, spending: 40000, incomeFrom: 'usual' });
  expect(projectMonth(100000, none, null)).toEqual({ income: 0, spending: 40000, incomeFrom: null });
});
