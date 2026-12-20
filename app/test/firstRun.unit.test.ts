// The first run's pure pieces: which server addresses to try, which Get
// started step shows, a new account's signed balance and Give it a job's sums.
import { signedBalance } from '../src/screens/accounts/AddAccountSheet';
import { leftToGive, restTarget } from '../src/screens/budget/AssignScreen';
import { startStep } from '../src/screens/budget/getStarted';
import { addressesToTry, isLocalAddress } from '../src/screens/onboarding/serverAddress';

test('an address with no scheme tries https, and http only on this network', () => {
  expect(addressesToTry('actual.example.com')).toEqual(['https://actual.example.com']);
  expect(addressesToTry('192.168.1.20:5006')).toEqual(['https://192.168.1.20:5006', 'http://192.168.1.20:5006']);
  expect(addressesToTry('localhost:5006/')).toEqual(['https://localhost:5006', 'http://localhost:5006']);
  expect(addressesToTry('nas:5006')).toEqual(['https://nas:5006', 'http://nas:5006']);
  expect(addressesToTry('http://actual.example.com')).toEqual(['http://actual.example.com']);
  expect(addressesToTry('  ')).toEqual([]);
  for (const local of ['10.0.0.5', '172.20.1.1', 'actual.local', '[::1]:5006', '100.101.1.2', 'server.home.arpa']) expect(isLocalAddress(local)).toBe(true);
  for (const remote of ['8.8.8.8', '172.32.0.1', 'budget.example.net', '192.169.1.1']) expect(isLocalAddress(remote)).toBe(false);
});

test('Get started walks a new budget through account, job and first spend', () => {
  const base = { phase: 'active' as const, budgetType: 'envelope' as const, onBudgetAccounts: 1, toBudget: 250000, budgeted: 0, spends: 0 };
  expect(startStep({ ...base, phase: 'none', onBudgetAccounts: 0 })).toBe('account');
  expect(startStep(base)).toBe('job');
  expect(startStep({ ...base, budgeted: -40000, toBudget: 210000 })).toBe('spend');
  expect(startStep({ ...base, phase: 'skip-job' })).toBe('spend');
  expect(startStep({ ...base, budgetType: 'tracking' })).toBe('spend');
  expect(startStep({ ...base, budgeted: -40000, spends: 1 })).toBe('finished');
  expect(startStep({ ...base, phase: 'done', onBudgetAccounts: 0 })).toBeNull();
  // A budget that had accounts before Get started ever showed never starts it.
  expect(startStep({ ...base, phase: 'none' })).toBeNull();
});

test('a credit card balance is what you owe', () => {
  expect(signedBalance('2,500.00', 'checking')).toBe(2500);
  expect(signedBalance('', 'savings')).toBe(0);
  expect(signedBalance('300', 'credit')).toBe(-300);
  expect(signedBalance('-300', 'credit')).toBe(-300);
  expect(signedBalance('abc', 'cash')).toBeNull();
});

test('Give it a job counts what is left, and puts the rest in savings', () => {
  expect(leftToGive(250000, { a: 0, b: 10000 }, { a: 40000, b: 15000 })).toBe(205000);
  expect(restTarget([{ id: '1', name: 'Food' }, { id: '2', name: 'Savings' }])).toBe('2');
  expect(restTarget([{ id: '1', name: 'Food' }])).toBeNull();
});
