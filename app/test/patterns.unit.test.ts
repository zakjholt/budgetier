// Patterns the assistant's skills point out: doubled charges, charges far
// above a payee's usual, one shop under several bank names, and payees
// always filed the same way.
import { findDoubles, findOutliers, payeeFamilies, payeeKey, steadyPayees, type Tx } from '../src/assistant/patterns';

let n = 0;
const tx = (date: string, amount: number, payee: string | null = 'cafe', category: string | null = 'food', account = 'card'): Tx => ({ id: `t${n++}`, date, amount: -amount, payee, account, category });

test('the same charge twice within three days looks doubled', () => {
  const list = [tx('2026-12-01', 4599, 'gym'), tx('2026-12-02', 4599, 'gym'), tx('2026-12-20', 4599, 'gym'), tx('2026-12-02', 4599, 'gym', 'food', 'other')];
  const doubles = findDoubles(list);
  expect(doubles).toHaveLength(1);
  expect(doubles[0]).toMatchObject({ payee: 'gym', amount: 4599, dates: ['2026-12-01', '2026-12-02'] });
});

test('a charge far above the payee’s usual stands out; small ones and new payees don’t', () => {
  const history = ['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'].map(d => tx(d, 6000, 'power'));
  const big = tx('2026-12-01', 21000, 'power');
  const small = tx('2026-12-03', 1500, 'cafe');
  const fresh = tx('2026-12-04', 90000, 'airline');
  const history2 = [...history, ...['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'].map(d => tx(d, 400, 'cafe')), big, small, fresh];
  const found = findOutliers([big, small, fresh], history2);
  expect(found.map(o => o.payee)).toEqual(['power']);
  expect(found[0]).toMatchObject({ amount: 21000, usual: 6000 });
});

test('bank names for one shop share a key once store numbers and processors are gone', () => {
  expect(payeeKey('SQ *BLUE BOTTLE #123')).toBe('blue bottle');
  expect(payeeKey('Blue Bottle 0456')).toBe('blue bottle');
  expect(payeeKey('SHELL OIL 57444')).toBe('shell oil');
  expect(payeeKey('TST* Joe')).toBeNull();
  expect(payeeKey('Uber Eats')).not.toBe(payeeKey('Uber Trip'));
});

test('families group those payees, busiest first, and skip lone ones', () => {
  const families = payeeFamilies([
    { id: 'a', name: 'SHELL OIL 57444', count: 3 },
    { id: 'b', name: 'Shell Oil 12001', count: 9 },
    { id: 'c', name: 'Costco', count: 4 },
    { id: 'd', name: 'SQ *BLUE BOTTLE #1', count: 2 },
    { id: 'e', name: 'Blue Bottle', count: 2 },
  ]);
  expect(families.map(f => f.key)).toEqual(['shell oil', 'blue bottle']);
  expect(families[0].payees.map(p => p.id)).toEqual(['b', 'a']);
  expect(families[1].payees.map(p => p.id)).toEqual(['e', 'd']);
});

test('payees always filed in one category, at least 3 times, with no rule', () => {
  const list = [
    ...['2026-09-01', '2026-10-01', '2026-11-01'].map(d => tx(d, 1000, 'gas-co', 'gas')),
    ...['2026-09-01', '2026-10-01', '2026-11-01'].map(d => tx(d, 1000, 'target', 'home')),
    tx('2026-12-01', 1000, 'target', 'clothes'),
    ...['2026-09-01', '2026-10-01', '2026-11-01'].map(d => tx(d, 1000, 'ruled', 'food')),
    tx('2026-12-01', 1000, 'twice', 'food'),
    tx('2026-12-02', 1000, 'twice', 'food'),
  ];
  expect(steadyPayees(list, new Set(['ruled']))).toEqual([{ payee: 'gas-co', category: 'gas', count: 3 }]);
});
