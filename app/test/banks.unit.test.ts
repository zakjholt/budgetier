import { bankBalance, institutionName, linkState, monthStart, nameScore, needsSignIn, proposeMatches, stopReason } from '../src/banks/banks';
import { isReturnUrl } from '../src/platform/bankBrowser';

const t = ((s: string, o?: Record<string, unknown>) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => String(o?.[k] ?? ''))) as never;

function local(id: string, name: string, extra: Record<string, unknown> = {}) {
  return { id, name, account_id: null, account_sync_source: null, closed: 0 as const, balance: null, ...extra };
}

describe('link state and reasons', () => {
  test('an account without a bank is not linked; a failed status is stopped', () => {
    expect(linkState({ bank: null, bank_sync_status: null })).toBe('not-linked');
    expect(linkState({ bank: 'b1', bank_sync_status: 'ok' })).toBe('linked');
    expect(linkState({ bank: 'b1', bank_sync_status: 'pending' })).toBe('linked');
    expect(linkState({ bank: 'b1', bank_sync_status: 'reauth-required' })).toBe('stopped');
  });

  test('reasons name the bank and say what to do', () => {
    expect(stopReason({ bank_sync_status: 'reauth-required', account_sync_source: 'goCardless' }, 'Ally', t)).toMatch(/^Ally wants you to sign in again/);
    expect(stopReason({ bank_sync_status: 'reauth-required', account_sync_source: 'simpleFin' }, 'Ally', t)).toMatch(/SimpleFIN needs you to connect it again/);
    expect(stopReason({ bank_sync_status: 'timed-out', account_sync_source: 'simpleFin' }, null, t)).toMatch(/^Your bank didn’t answer/);
    expect(stopReason({ bank_sync_status: 'failed', account_sync_source: 'simpleFin' }, 'Ally', t)).toBe('Syncing stopped.');
  });

  test('only sign-in problems need a sign-in; the rest just try again', () => {
    expect(needsSignIn({ bank_sync_status: 'reauth-required' })).toBe(true);
    expect(needsSignIn({ bank_sync_status: 'timed-out' })).toBe(false);
    expect(needsSignIn({ bank_sync_status: 'rate-limit-exceeded' })).toBe(false);
  });
});

describe('matching bank accounts to budget accounts', () => {
  test('names match on shared words, ignoring "bank" and "account"', () => {
    expect(nameScore('Capital One 360 Checking', 'Capital One Checking')).toBe(1);
    expect(nameScore('BANK OF AMERICA ADV PLUS', 'Bank of America')).toBe(1);
    expect(nameScore('Ally Savings', 'Capital One Checking')).toBe(0);
  });

  test('already linked keeps its account; others go by name, then balance, else a new account', () => {
    const budget = [
      local('a', 'Capital One Checking'),
      local('b', 'Ally Savings', { account_id: 'x-ally', account_sync_source: 'simpleFin' }),
      local('c', 'Rainy day', { balance: 120000 }),
      local('d', 'Old card', { closed: 1 }),
    ];
    const bank = [
      { account_id: 'x-cap', name: 'Capital One 360 Checking', balance: 495.6 },
      { account_id: 'x-ally', name: 'Ally Savings', balance: 2393.36 },
      { account_id: 'x-buckets', name: 'Buckets', balance: '1200.00' },
      { account_id: 'x-quick', name: 'Quicksilver', balance: -612.4 },
    ];
    const m = proposeMatches(budget, bank, 'simpleFin');
    expect(m.map(x => [x.bank.account_id, x.why, x.target])).toEqual([
      ['x-cap', 'name', { kind: 'existing', id: 'a' }],
      ['x-ally', 'linked', { kind: 'existing', id: 'b' }],
      ['x-buckets', 'balance', { kind: 'existing', id: 'c' }],
      ['x-quick', 'none', { kind: 'new', offBudget: false }],
    ]);
  });

  test('the account you started from takes the one bank account left', () => {
    const m = proposeMatches([local('h', 'HSBC')], [{ account_id: 'x1', name: 'Everyday 1234' }], 'goCardless', 'h');
    expect(m[0]).toMatchObject({ why: 'chosen', target: { kind: 'existing', id: 'h' } });
  });

  test('a link started from one account leaves the bank’s other accounts as Don’t link', () => {
    const budget = [local('a', 'Capital One Checking'), local('c', 'Rainy day', { balance: 120000 }), local('l', 'Ally', { account_id: 'x-ally', account_sync_source: 'simpleFin' })];
    const bank = [
      { account_id: 'x-cap', name: 'Capital One 360 Checking', balance: 495.6 },
      { account_id: 'x-buckets', name: 'Buckets', balance: '1200.00' },
      { account_id: 'x-quick', name: 'Quicksilver', balance: -612.4 },
      { account_id: 'x-ally', name: 'Ally', balance: 10 },
    ];
    const m = proposeMatches(budget, bank, 'simpleFin', 'a');
    expect(m.map(x => [x.bank.account_id, x.why, x.target])).toEqual([
      ['x-cap', 'chosen', { kind: 'existing', id: 'a' }],
      ['x-buckets', 'none', { kind: 'skip' }],
      ['x-quick', 'none', { kind: 'skip' }],
      ['x-ally', 'linked', { kind: 'existing', id: 'l' }],
    ]);
  });

  test('two equally good names match neither', () => {
    const m = proposeMatches([local('a', 'Visa'), local('b', 'Visa')], [{ account_id: 'x', name: 'Visa' }], 'simpleFin');
    expect(m[0].target).toEqual({ kind: 'new', offBudget: false });
  });

  test('an account linked to another service is never offered', () => {
    const m = proposeMatches([local('a', 'Checking', { account_sync_source: 'goCardless' })], [{ account_id: 'x', name: 'Checking' }], 'simpleFin');
    expect(m[0].target).toEqual({ kind: 'new', offBudget: false });
  });
});

describe('small helpers', () => {
  test('balances come in cents; Enable Banking already sends cents', () => {
    expect(bankBalance(495.6, 'simpleFin')).toBe(49560);
    expect(bankBalance('12.34', 'goCardless')).toBe(1234);
    expect(bankBalance(1234, 'enableBanking')).toBe(1234);
    expect(bankBalance(null, 'simpleFin')).toBeNull();
    expect(bankBalance('', 'simpleFin')).toBeNull();
  });
  test('institution names come as text or an object', () => {
    expect(institutionName({ institution: 'Ally' })).toBe('Ally');
    expect(institutionName({ institution: { name: 'Revolut' } })).toBe('Revolut');
    expect(institutionName({})).toBeNull();
  });
  test('this month starts on the 1st', () => {
    expect(monthStart('2026-12-20')).toBe('2026-12-01');
  });
  test('only the server’s return address counts as coming back', () => {
    expect(isReturnUrl('actualbudget://localhost')).toBe(true);
    expect(isReturnUrl('actualbudget://localhost/')).toBe(true);
    expect(isReturnUrl('actualbudget://openrouter-cb?code=1')).toBe(false);
    expect(isReturnUrl('actualbudget://localhost.evil')).toBe(false);
  });
});
