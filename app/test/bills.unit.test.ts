// Bills logic: groups, whether money is ready, how a payment links, and
// which charges could be a late bill's payment.
import { amountRange, approxThreshold, categoryFromActions, dateValue, everyOf, groupFor, likelyPayments, monthsBetween, readiness, withCategoryAction } from '../src/screens/bills/bills';

const today = '2026-12-20';

test('groups by how soon the bill is', () => {
  expect(groupFor('2026-12-15', today)).toBe('late');
  expect(groupFor('2026-12-20', today)).toBe('week');
  expect(groupFor('2026-12-26', today)).toBe('week');
  expect(groupFor('2026-12-27', today)).toBe('next');
  expect(groupFor('2027-01-03', today)).toBe('later');
});

test('the form’s choices round-trip through Actual’s date condition', () => {
  for (const every of ['weekly', 'monthly', 'quarterly', 'yearly', 'once'] as const) {
    expect(everyOf(dateValue(every, '2027-01-12'))).toBe(every);
  }
  expect(dateValue('quarterly', '2027-01-12')).toMatchObject({ frequency: 'monthly', interval: 3, start: '2027-01-12' });
  expect(everyOf({ frequency: 'weekly', interval: 2, patterns: [], endMode: 'never' })).toBe('other');
  expect(everyOf({ frequency: 'monthly', interval: 1, patterns: [{ type: 'day', value: -1 }] })).toBe('other');
  expect(monthsBetween(dateValue('yearly', '2027-03-03'))).toBe(12);
  expect(monthsBetween('2027-03-03')).toBeNull();
});

test('an "about" bill links within 7.5% of its amount, as Actual does', () => {
  expect(approxThreshold(-144000)).toBe(10800);
  expect(amountRange(-144000, 'isapprox')).toEqual({ low: 133200, high: 154800 });
  expect(amountRange(-6000, 'is')).toEqual({ low: 6000, high: 6000 });
  expect(amountRange({ num1: -5000, num2: -7000 }, 'isbetween')).toEqual({ low: 5000, high: 7000 });
});

test('reads and sets the category on a bill’s rule', () => {
  const actions = [{ op: 'link-schedule', value: 's1' }];
  expect(categoryFromActions(actions)).toBeNull();
  const set = withCategoryAction(actions, 'c1');
  expect(categoryFromActions(set)).toBe('c1');
  expect(categoryFromActions(withCategoryAction(set, 'c2'))).toBe('c2');
  expect(withCategoryAction(set, null)).toEqual(actions);
});

test('ready, short and saved share a category’s balance soonest first', () => {
  const bills = [
    { id: 'power', next_date: '2026-12-23', amount: 12000, category: 'util', outgoing: true },
    { id: 'water', next_date: '2027-01-05', amount: 6000, category: 'util', outgoing: true },
    { id: 'rent', next_date: '2027-01-01', amount: 185000, category: 'rent', outgoing: true },
    { id: 'car', next_date: '2027-03-03', amount: 144000, category: 'car', outgoing: true },
    { id: 'none', next_date: '2026-12-24', amount: 1199, category: null, outgoing: true },
  ];
  const r = readiness(bills, { util: 15000, rent: 185000, car: 108000 }, today);
  expect(r.get('power')).toEqual({ kind: 'ready' });
  expect(r.get('water')).toEqual({ kind: 'short', amount: 3000 });
  expect(r.get('rent')).toEqual({ kind: 'ready' });
  expect(r.get('car')).toEqual({ kind: 'saved', amount: 108000 });
  expect(r.has('none')).toBe(false);
});

test('a late bill’s likely payments: same payee first, then a close amount', () => {
  const bill = { next_date: '2026-12-15', amount: 14000, amountOp: 'is', payee: 'fast', account: 'checking' };
  const charges = [
    { id: 'late', date: '2026-12-18', amount: -14000, payee: 'fast', account: 'checking' },
    { id: 'other-name', date: '2026-12-16', amount: -13950, payee: 'fastnet', account: 'visa' },
    { id: 'old', date: '2026-11-15', amount: -14000, payee: 'fast', account: 'checking' },
    { id: 'unrelated', date: '2026-12-17', amount: -4500, payee: 'gym', account: 'checking' },
    { id: 'income', date: '2026-12-17', amount: 14000, payee: 'fast', account: 'checking' },
  ];
  const matches = likelyPayments(bill, charges);
  expect(matches.map(m => m.id)).toEqual(['late', 'other-name']);
  expect(matches[0].reason).toBe('late');
  expect(matches[1].reason).toBe('name');
});
