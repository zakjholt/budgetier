// Receipts that go into the budget when scanned: where they go, when the
// bank's charge is the same purchase, and when one with no charge is asked
// about or removed.
import { asScan, cleanupStage, findPayee, isLinked, isWaiting, looksScanned, planMerges, removalDay, suggestAccount } from '../src/receipts/scan/instant';
import type { BankTx, Waiting } from '../src/receipts/scan/instant';
import type { ReceiptLink } from '../src/receipts/store';

const link = (over: Partial<ReceiptLink> = {}): ReceiptLink => ({
  messageId: 'scan:a',
  kind: 'order',
  merchant: 'Joe’s Diner',
  domain: '',
  orderId: null,
  date: '2026-12-10',
  total: 4000,
  subject: '',
  label: null,
  count: null,
  source: 'scan',
  tip: null,
  tipAdded: true,
  created: true,
  linkedAt: 1,
  ...over,
});

const waiting = (id: string, over: Partial<ReceiptLink> = {}, account = 'card'): Waiting => ({
  tx: { id, account, date: over.date ?? '2026-12-10', amount: -(over.total ?? 4000), cleared: false, reconciled: false, imported_id: null, imported_payee: null, is_parent: false, category: 'dining', payee: 'p1' },
  link: link(over),
});

const bank = (id: string, amount: number, over: Partial<BankTx> = {}): BankTx => ({
  id,
  date: '2026-12-12',
  amount,
  payeeName: null,
  importedPayee: 'SQ *JOES DINER',
  account: 'card',
  imported_id: `bank-${id}`,
  cleared: true,
  category: null,
  payee: null,
  notes: null,
  is_parent: false,
  transfer_id: null,
  ...over,
});

describe('where a scanned receipt goes', () => {
  const open = [{ id: 'checking' }, { id: 'card' }, { id: 'amex' }];
  test('the account this store’s last receipt went to comes first', () => {
    const past = [
      { merchant: 'Joe’s Diner', account: 'amex', linkedAt: 1 },
      { merchant: 'Hardware Barn', account: 'card', linkedAt: 5 },
    ];
    expect(suggestAccount('JOES DINER', open, past, new Map())).toBe('amex');
  });
  test('then the account of the last scan, then the one with the most charges', () => {
    expect(suggestAccount('New Place', open, [{ merchant: 'Hardware Barn', account: 'card', linkedAt: 5 }], new Map())).toBe('card');
    expect(suggestAccount('New Place', open, [], new Map([['checking', 3], ['amex', 9]]))).toBe('amex');
    // A closed account's past receipts don't count.
    expect(suggestAccount('Joe’s Diner', open, [{ merchant: 'Joe’s Diner', account: 'gone', linkedAt: 9 }], new Map([['card', 1]]))).toBe('card');
  });
  test('an existing payee is used when its name is the store’s', () => {
    const payees = [
      { id: 'p1', name: 'Joe’s Diner' },
      { id: 'p2', name: 'Hardware Barn' },
      { id: 't', name: 'Joe’s Diner', transfer_acct: 'acct' },
    ];
    expect(findPayee('JOES DINER', payees)).toBe('p1');
    expect(findPayee('Completely Different', payees)).toBeNull();
  });
  test('bank sync fills an account when it has a sync source or a bank account id', () => {
    expect(isLinked({ account_sync_source: 'simpleFin' })).toBe(true);
    expect(isLinked({ account_id: 'abc' })).toBe(true);
    expect(isLinked({ account_sync_source: null, account_id: null })).toBe(false);
  });
  test('the same receipt scanned twice is noticed', () => {
    const before = [{ merchant: 'Joe’s Diner', date: '2026-12-10', total: 4000 }];
    expect(looksScanned({ merchant: 'JOES DINER', date: '2026-12-11', total: 4000 }, before)).toBe(true);
    expect(looksScanned({ merchant: 'JOES DINER', date: '2026-12-14', total: 4000 }, before)).toBe(false);
    expect(looksScanned({ merchant: 'JOES DINER', date: '2026-12-10', total: 4001 }, before)).toBe(false);
    expect(looksScanned({ merchant: 'Hardware Barn', date: '2026-12-10', total: 4000 }, before)).toBe(false);
  });
});

describe('the bank’s charge for a receipt already in the budget', () => {
  test('a charge with the tip on it, in the same account, is merged', () => {
    const { pairs, choices } = planMerges([waiting('r1')], [bank('b1', -4800)], new Set(['r1']));
    expect(pairs.map(p => [p.waiting.tx.id, p.bank.id])).toEqual([['r1', 'b1']]);
    expect(choices.size).toBe(0);
  });
  test('a charge a few cents off is merged; one far off isn’t', () => {
    expect(planMerges([waiting('r1', { tipAdded: false })], [bank('b1', -4030)], new Set()).pairs).toHaveLength(1);
    expect(planMerges([waiting('r1', { tipAdded: false })], [bank('b1', -7000)], new Set()).pairs).toHaveLength(0);
  });
  test('a charge in another account, typed in by hand, linked to another receipt, or a transfer, isn’t one', () => {
    const w = [waiting('r1')];
    expect(planMerges(w, [bank('b1', -4800, { account: 'checking' })], new Set()).pairs).toHaveLength(0);
    expect(planMerges(w, [bank('b1', -4800, { imported_id: null })], new Set()).pairs).toHaveLength(0);
    expect(planMerges(w, [bank('b1', -4800)], new Set(['b1'])).pairs).toHaveLength(0);
    expect(planMerges(w, [bank('b1', -4800, { transfer_id: 'x' })], new Set()).pairs).toHaveLength(0);
  });
  test('a charge it was taken off by hand isn’t merged again', () => {
    expect(planMerges([waiting('r1', { skip: ['b1'] })], [bank('b1', -4800)], new Set()).pairs).toHaveLength(0);
  });
  test('two charges that could both be it wait for a pick', () => {
    const { pairs, choices } = planMerges(
      [waiting('r1', { merchant: 'Receipt', tipAdded: false })],
      [bank('b1', -4000, { importedPayee: 'POS 1' }), bank('b2', -4000, { importedPayee: 'POS 2', date: '2026-12-11' })],
      new Set(),
    );
    expect(pairs).toHaveLength(0);
    expect(choices.get('r1')?.map(b => b.id).sort()).toEqual(['b1', 'b2']);
  });
  test('two receipts never take one charge', () => {
    const { pairs } = planMerges([waiting('r1'), waiting('r2')], [bank('b1', -4800)], new Set());
    expect(pairs).toHaveLength(1);
  });
  test('a receipt is waiting until the bank clears it', () => {
    const l = link();
    expect(isWaiting({ cleared: false, reconciled: false }, l)).toBe(true);
    expect(isWaiting({ cleared: true, reconciled: false }, l)).toBe(false);
    expect(isWaiting({ cleared: false, reconciled: false }, link({ created: false }))).toBe(false);
    expect(asScan(waiting('r1')).id).toBe('r1');
  });
});

describe('a receipt whose charge never comes', () => {
  const linked = { linked: true, kept: false };
  test('is asked about at 14 days, warned about at 25 and removed at 30', () => {
    expect(cleanupStage('2026-12-01', '2026-12-14', linked)).toBeNull();
    expect(cleanupStage('2026-12-01', '2026-12-15', linked)).toBe('ask');
    expect(cleanupStage('2026-12-01', '2026-12-26', linked)).toBe('warn');
    expect(cleanupStage('2026-12-01', '2026-12-31', linked)).toBe('remove');
    expect(removalDay('2026-12-01')).toBe('2026-12-31');
  });
  test('is left alone when kept, or in an account bank sync doesn’t fill', () => {
    expect(cleanupStage('2026-11-01', '2026-12-31', { linked: true, kept: true })).toBeNull();
    expect(cleanupStage('2026-11-01', '2026-12-31', { linked: false, kept: false })).toBeNull();
  });
});
