// Bills logic: groups, whether money is ready, how a payment links, and
// which charges could be a late bill's payment.
import { amountRange, approxThreshold, billMoney, billMonth, billMonths, categoryFromActions, dateValue, everyOf, groupFor, likelyPayments, monthsBetween, readiness, withCategoryAction } from '../src/screens/bills/bills';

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
  // Nothing new is budgeted after December here, so January and March hold what December left.
  const balances = { util: 15000, rent: 185000, car: 108000 };
  const r = readiness(bills, { '2026-12': balances, '2027-01': balances, '2027-03': balances }, today);
  expect(r.get('power')).toEqual({ kind: 'ready' });
  expect(r.get('water')).toEqual({ kind: 'short', amount: 3000 });
  expect(r.get('rent')).toEqual({ kind: 'ready' });
  expect(r.get('car')).toEqual({ kind: 'saved', amount: 108000 });
  expect(r.has('none')).toBe(false);
});

test('a bill due next month counts that month’s money, not this month’s', () => {
  // Dec 29: December has nothing left in the mortgages, January has them budgeted.
  const bills = [
    { id: 'loancare', next_date: '2027-01-01', amount: 368290, category: 'emmitsburg', outgoing: true },
    { id: 'third-federal', next_date: '2027-01-01', amount: 20928, category: 'emmitsburg', outgoing: true },
    { id: 'bok', next_date: '2027-01-02', amount: 281071, category: 'south', outgoing: true },
  ];
  const balances = { '2026-12': { emmitsburg: 0, south: 0 }, '2027-01': { emmitsburg: 341977, south: 281071 } };
  const m = billMoney(bills, balances, '2026-12-29');
  expect(m.get('bok')).toEqual({ ready: { kind: 'ready' }, have: 281071 });
  // Both Emmitsburg bills share January's 3,419.77, soonest first (same day: in the order given).
  expect(m.get('loancare')).toEqual({ ready: { kind: 'short', amount: 368290 - 341977 }, have: 341977 });
  expect(m.get('third-federal')).toEqual({ ready: { kind: 'short', amount: 20928 }, have: 0 });
});

test('money an earlier unpaid bill takes isn’t counted again in a later month', () => {
  const bills = [
    { id: 'dec', next_date: '2026-12-30', amount: 10000, category: 'util', outgoing: true },
    { id: 'jan', next_date: '2027-01-15', amount: 10000, category: 'util', outgoing: true },
  ];
  // December has 100 left for its bill; it carries into January, which budgets 60 more.
  const balances = { '2026-12': { util: 10000 }, '2027-01': { util: 16000 } };
  const envelope = billMoney(bills, balances, today);
  expect(envelope.get('dec')?.ready).toEqual({ kind: 'ready' });
  expect(envelope.get('jan')?.ready).toEqual({ kind: 'short', amount: 4000 });
  // In a tracking budget nothing carries, so each month's balance stands alone.
  const tracking = billMoney(bills, { '2026-12': { util: 10000 }, '2027-01': { util: 10000 } }, today, { carries: false });
  expect(tracking.get('jan')?.ready).toEqual({ kind: 'ready' });
});

test('which month pays a bill: its own, this month for a late one, the budget’s last month past it', () => {
  expect(billMonth('2027-01-01', '2026-12-29')).toBe('2027-01');
  expect(billMonth('2026-12-02', '2026-12-29')).toBe('2026-12');
  expect(billMonth('2026-11-28', '2026-12-29')).toBe('2026-12');
  expect(billMonth('2028-03-01', '2026-12-29', '2027-12')).toBe('2027-12');
  expect(billMonths([{ next_date: '2027-01-01' }, { next_date: '2027-01-02' }, { next_date: '2026-12-01' }], '2026-12-29')).toEqual(['2026-12', '2027-01']);
});

test('a bill is left unknown until its month’s balance is there', () => {
  const bills = [{ id: 'jan', next_date: '2027-01-01', amount: 5000, category: 'util', outgoing: true }];
  expect(billMoney(bills, { '2026-12': { util: 9000 } }, '2026-12-29').has('jan')).toBe(false);
});

test('a late bill’s likely payments: same payee first, then a close amount', () => {
  const bill = { next_date: '2026-12-15', amount: 14000, amountOp: 'is', payee: 'fast', account: 'checking' };
  const charges = [
    { id: 'late', date: '2026-12-18', amount: -14000, payee: 'fast', account: 'checking' },
    { id: 'other-name', date: '2026-12-16', amount: -13950, payee: 'fastnet', account: 'checking' },
    { id: 'other-card', date: '2026-12-16', amount: -14000, payee: 'shop', account: 'visa' },
    { id: 'old', date: '2026-11-15', amount: -14000, payee: 'fast', account: 'checking' },
    { id: 'unrelated', date: '2026-12-17', amount: -4500, payee: 'gym', account: 'checking' },
    { id: 'income', date: '2026-12-17', amount: 14000, payee: 'fast', account: 'checking' },
  ];
  const matches = likelyPayments(bill, charges);
  expect(matches.map(m => m.id)).toEqual(['late', 'other-name']);
  expect(matches[0].reason).toBe('late');
  expect(matches[1].reason).toBe('name');
});

test('a bill you pay never matches money in, and a paycheck bill only matches money in', () => {
  const charges = [
    { id: 'out', date: '2026-12-15', amount: -117624, payee: 'work', account: 'checking' },
    { id: 'in', date: '2026-12-15', amount: 117624, payee: 'work', account: 'checking' },
  ];
  const base = { next_date: '2026-12-15', amount: 117624, amountOp: 'is', payee: 'work', account: 'checking' };
  expect(likelyPayments({ ...base, outgoing: true }, charges).map(m => m.id)).toEqual(['out']);
  expect(likelyPayments({ ...base, outgoing: false }, charges).map(m => m.id)).toEqual(['in']);
});

test('a new bill goal goes before the trailing top-ups, like the goals editor', async () => {
  const { billGoalPlace } = await import('../src/screens/bills/billGoal');
  const def = (...ts: Array<{ priority: number; type: string; monthly?: number | null }>) => JSON.stringify(ts.map(x => ({ directive: 'template', ...x })));
  expect(billGoalPlace([])).toEqual({ priority: 1, bump: null });
  expect(billGoalPlace([{ id: 'a', goal_def: def({ priority: 1, type: 'simple', monthly: 100 }) }, { id: 'b', goal_def: def({ priority: 2, type: 'simple', monthly: 50 }) }])).toEqual({ priority: 3, bump: null });
  expect(billGoalPlace([{ id: 'a', goal_def: def({ priority: 1, type: 'simple', monthly: 100 }) }, { id: 'b', goal_def: def({ priority: 2, type: 'limit' }) }, { id: 'c', goal_def: def({ priority: 3, type: 'refill' }) }])).toEqual({ priority: 2, bump: 2 });
});
