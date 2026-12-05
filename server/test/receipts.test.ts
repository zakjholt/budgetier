import { describe, expect, it } from 'vitest';
import { allocate, splitByCategory } from '../src/receipts/allocate.js';
import { matchReceipt, nameSimilarity, type MatchTxn } from '../src/receipts/match.js';
import { averageUsual, roundToFive, suggestionsByPayee } from '../src/routes/budget.js';

describe('allocate', () => {
  it('spreads tax so parts add up exactly', () => {
    // $57.86 of items, $62.99 charged (tax $5.13)
    const parts = allocate(-6299, [1299, 1849, 2638]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(-6299);
    expect(parts).toEqual([-1414, -2013, -2872]);
  });

  it('handles zero weights by splitting evenly', () => {
    expect(allocate(100, [0, 0, 0])).toEqual([34, 33, 33]);
  });

  it('groups by category', () => {
    const split = splitByCategory(-6299, [
      { priceCents: 1299, categoryId: 'household' },
      { priceCents: 1849, categoryId: 'gifts' },
      { priceCents: 2638, categoryId: 'household' },
    ]);
    expect(split).toEqual([
      { categoryId: 'household', amount: -4286 },
      { categoryId: 'gifts', amount: -2013 },
    ]);
  });
});

const txn = (id: string, date: string, amount: number, payee: string): MatchTxn => ({
  id, date, amount, payeeName: payee, importedPayee: payee, accountName: 'Visa', isSplit: false,
});

describe('matchReceipt', () => {
  it('matches the exact charge with a similar name', () => {
    const r = matchReceipt({ merchant: 'Target', orderDate: '2026-12-04', totalCents: 8815 }, [
      txn('a', '2026-12-04', -8815, 'TARGET #1182'),
      txn('b', '2026-12-05', -4100, 'Shell'),
    ], new Set());
    expect(r.status).toBe('matched');
    expect(r.candidates[0].transactionId).toBe('a');
  });

  it('asks for review when two charges have the same amount', () => {
    const r = matchReceipt({ merchant: 'Some Shop', orderDate: '2026-12-01', totalCents: 2999 }, [
      txn('a', '2026-12-02', -2999, 'AMZN Mktp'),
      txn('b', '2026-12-04', -2999, 'AMZN Digital'),
    ], new Set());
    expect(r.status).toBe('review');
    expect(r.candidates).toHaveLength(2);
  });

  it('offers a tip match for food delivery', () => {
    const r = matchReceipt({ merchant: 'Uber Eats', orderDate: '2026-12-03', totalCents: 3140 }, [
      txn('a', '2026-12-04', -3640, 'UBER EATS'),
    ], new Set());
    expect(r.status).toBe('review');
    expect(r.candidates[0].kind).toBe('tip');
  });

  it('skips charges outside the date window or already used', () => {
    const r = matchReceipt({ merchant: 'Target', orderDate: '2026-12-04', totalCents: 8815 }, [
      txn('old', '2026-11-20', -8815, 'TARGET'),
      txn('used', '2026-12-04', -8815, 'TARGET'),
    ], new Set(['used']));
    expect(r.status).toBe('unmatched');
  });

  it('scores name similarity', () => {
    expect(nameSimilarity('Trader Joe\'s', 'TRADER JOE S #552')).toBeGreaterThan(0.9);
    expect(nameSimilarity('Target', 'Shell Oil')).toBe(0);
  });
});

describe('suggestionsByPayee', () => {
  const t = (payeeName: string, categoryId: string | null) => ({ payeeName, categoryId, categoryName: categoryId, isSplit: false, isTransfer: false });
  it('counts the streak of the newest category', () => {
    const s = suggestionsByPayee([t('Cafe', 'dining'), t('Cafe', 'dining'), t('Cafe', null), t('Cafe', 'dining'), t('Cafe', 'groceries'), t('Cafe', 'dining')]);
    expect(s.get('cafe')).toEqual({ id: 'dining', name: 'dining', count: 3 });
  });
});

describe('usual amounts', () => {
  it('rounds to the nearest $5', () => {
    expect(roundToFive(41400)).toBe(41500);
    expect(roundToFive(41200)).toBe(41000);
    expect(roundToFive(249)).toBe(0);
  });
  it('averages over the months given, counting missing jars as zero', () => {
    const avg = averageUsual([new Map([['a', 30000], ['b', 9000]]), new Map([['a', 31000]]), new Map([['a', 32000]])]);
    expect(avg.get('a')).toBe(31000);
    expect(avg.get('b')).toBe(3000);
  });
  it('has nothing to say without history', () => {
    expect(averageUsual([]).size).toBe(0);
  });
});
