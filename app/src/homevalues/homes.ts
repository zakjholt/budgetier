// Home values: off-budget accounts whose balance follows a home's value.
//
// - What's tracked is saved in the budget, as an Actual note with the id
//   `home:<account id>`, so every device sees it and only one of them checks
//   each month. Desktop Actual keeps these notes but doesn't show them.
// - This month's count of RentCast checks is a note too (`home-values:usage`),
//   so the devices share RentCast's 50 free checks a month.
// - A new value becomes one transaction in the account, payee "Home value",
//   for the difference, like a reconciliation adjustment. Nothing else in the
//   account is touched, and the history shows each change.
import { send } from '@actual-app/core/platform/client/connection';
import { currentDay } from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { counted, EstimateError, valueEstimate, type Estimate } from './rentcast';

export const NOTE_PREFIX = 'home:';
export const USAGE_ID = 'home-values:usage';
/** RentCast's free plan includes this many requests a month. */
export const FREE_CHECKS = 50;
/** Checks on their own stop here, leaving room for Check now. */
export const AUTO_CHECKS = 45;
/** A change bigger than this share of the balance waits for an OK. */
export const BIG_CHANGE = 0.1;
/** A change smaller than this (in cents) isn't worth a transaction on its own. */
export const SMALL_CHANGE = 10000;
export const PAYEE_NAME = 'Home value';

const DAY = 24 * 60 * 60 * 1000;
export const EVERY_DAYS = { month: 30, quarter: 91 } as const;
/** Homes kept by hand get a reminder after this long. */
export const MANUAL_DAYS = 91;

export type Every = 'month' | 'quarter' | 'never';
export type Source = 'rentcast' | 'manual';

export type Valuation = { price: number; low: number; high: number; at: number };

export type Home = {
  address: string;
  /** The part of the home that's yours, in percent. */
  share: number;
  source: Source;
  /** How often RentCast is asked on its own. */
  every: Every;
  addedAt: number;
  /** When RentCast was last asked, from any device. */
  checkedAt: number | null;
  /** When the balance last changed through Home values. */
  updatedAt: number | null;
  estimate: Valuation | null;
  /** A big change that waits for an OK: the new balance, in cents. */
  pending: (Valuation & { balance: number }) | null;
  error: { message: string; at: number } | null;
};

export function parseHome(note: string | null | undefined): Home | null {
  if (!note) return null;
  try {
    const v = JSON.parse(note) as Partial<Home>;
    if (!v || typeof v.address !== 'string' || typeof v.share !== 'number') return null;
    return {
      address: v.address,
      share: v.share,
      source: v.source === 'manual' ? 'manual' : 'rentcast',
      every: v.every === 'quarter' || v.every === 'never' ? v.every : 'month',
      addedAt: typeof v.addedAt === 'number' ? v.addedAt : Date.now(),
      checkedAt: typeof v.checkedAt === 'number' ? v.checkedAt : null,
      updatedAt: typeof v.updatedAt === 'number' ? v.updatedAt : null,
      estimate: v.estimate ?? null,
      pending: v.pending ?? null,
      error: v.error ?? null,
    };
  } catch {
    return null;
  }
}

/** Homes from the notes table's rows, by account id. */
export function homesFromNotes(rows: ReadonlyArray<{ id: string; note: string | null }> | null | undefined) {
  const homes = new Map<string, Home>();
  for (const row of rows ?? []) {
    if (!row.id.startsWith(NOTE_PREFIX)) continue;
    const home = parseHome(row.note);
    if (home) homes.set(row.id.slice(NOTE_PREFIX.length), home);
  }
  return homes;
}

async function notes() {
  // Ids can't be filtered with $like, and the notes table is small.
  const { data } = (await aqlQuery(q('notes').select(['id', 'note']))) as { data: Array<{ id: string; note: string | null }> };
  return data;
}

export async function loadHomes() {
  return homesFromNotes(await notes());
}

export async function loadHome(accountId: string) {
  return (await loadHomes()).get(accountId) ?? null;
}

export async function saveHome(accountId: string, home: Home) {
  await send('notes-save', { id: `${NOTE_PREFIX}${accountId}`, note: JSON.stringify(home) });
}

/** Stops tracking. The account and its transactions stay as they are. */
export async function removeHome(accountId: string) {
  await send('notes-save', { id: `${NOTE_PREFIX}${accountId}`, note: '' });
}

// ---- This month's RentCast checks ----

const monthKey = (at = Date.now()) => new Date(at).toISOString().slice(0, 7);

export function usageFromNotes(rows: ReadonlyArray<{ id: string; note: string | null }> | null | undefined) {
  const row = rows?.find(r => r.id === USAGE_ID);
  try {
    const v = row?.note ? (JSON.parse(row.note) as { month?: string; count?: number }) : null;
    if (v?.month === monthKey() && typeof v.count === 'number') return v.count;
  } catch {
    // A note that can't be read counts as none.
  }
  return 0;
}

export async function loadUsage() {
  return usageFromNotes(await notes());
}

async function countCheck() {
  const count = (await loadUsage()) + 1;
  await send('notes-save', { id: USAGE_ID, note: JSON.stringify({ month: monthKey(), count }) });
}

// ---- Balances and adjustments ----

export async function balanceOf(accountId: string) {
  const { data } = (await aqlQuery(q('transactions').filter({ account: accountId }).calculate({ $sum: '$amount' }))) as { data: number | null };
  return data ?? 0;
}

/** Your share of a home's value, in cents. */
export function shareOf(home: Pick<Home, 'share'>, price: number) {
  return Math.round(price * home.share);
}

async function homePayee() {
  const payees = (await send('payees-get')) as Array<{ id: string; name: string; transfer_acct?: string | null }>;
  const found = payees.find(p => !p.transfer_acct && p.name.toLowerCase() === PAYEE_NAME.toLowerCase());
  return found ? found.id : ((await send('payee-create', { name: PAYEE_NAME })) as string);
}

const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** Adds one transaction that brings the account's balance to `target` (cents). */
export async function adjustTo(accountId: string, target: number, notes: string) {
  const amount = target - (await balanceOf(accountId));
  if (amount === 0) return 0;
  await send('transactions-batch-update', {
    added: [
      {
        id: crypto.randomUUID(),
        account: accountId,
        payee: await homePayee(),
        amount,
        date: currentDay(),
        cleared: true,
        notes,
      },
    ],
  } as never);
  return amount;
}

function estimateNote(home: Home, v: Valuation) {
  const share = home.share === 100 ? '' : ` (your ${home.share}%)`;
  return `Home value from RentCast: ${dollars(v.price)}${share}, range ${dollars(v.low)} to ${dollars(v.high)}`;
}

// ---- What happens on a check ----

export type CheckOutcome =
  | { kind: 'updated'; amount: number; estimate: Valuation }
  | { kind: 'same'; estimate: Valuation }
  | { kind: 'pending'; estimate: Valuation; balance: number };

/** Whether RentCast is due to be asked about this home on its own. */
export function isDue(home: Home, now = Date.now()) {
  if (home.source !== 'rentcast' || home.every === 'never' || home.pending) return false;
  if (home.error && now - home.error.at < DAY) return false;
  if (!home.checkedAt) return true;
  return now - home.checkedAt >= EVERY_DAYS[home.every] * DAY;
}

/** Days past due before a RentCast home that nobody checked counts as stale. */
export const STALE_GRACE_DAYS = 14;

/**
 * Whether a RentCast home has gone unchecked well past when it was due. Checks
 * only run on a device with the RentCast key, so with no such device (after
 * Disconnect, or a key on a phone that isn't opened) the value would just age.
 */
export function isStale(home: Home, now = Date.now()) {
  if (home.source !== 'rentcast' || home.every === 'never' || home.pending) return false;
  return now - (home.checkedAt ?? home.addedAt) >= (EVERY_DAYS[home.every] + STALE_GRACE_DAYS) * DAY;
}

/** Whether this home is waiting on you: a big change, a failed check, a check long overdue, or a value to enter by hand. */
export function needsYou(home: Home, now = Date.now()) {
  if (home.pending || home.error) return true;
  if (home.source === 'manual') return now - (home.updatedAt ?? home.addedAt) >= MANUAL_DAYS * DAY;
  return isStale(home, now);
}

const valuation = (e: Estimate, at = Date.now()): Valuation => ({ price: e.price, low: e.low, high: e.high, at });

/**
 * Asks RentCast about one home and updates its balance. A change of more than
 * 10% waits for an OK; on its own (`auto`), a change under $100 is left out.
 */
export async function checkHome(accountId: string, { auto = false } = {}): Promise<CheckOutcome> {
  const home = await loadHome(accountId);
  if (!home) throw new Error('This home isn’t tracked any more.');
  let estimate: Estimate;
  try {
    const answer = await valueEstimate(home.address);
    estimate = answer.estimate;
    if (counted(answer.response)) await countCheck();
  } catch (e) {
    if (e instanceof EstimateError && counted(e.response)) await countCheck();
    const message = e instanceof Error ? e.message : String(e);
    await saveHome(accountId, { ...home, error: { message, at: Date.now() } });
    throw e;
  }
  const now = Date.now();
  const v = valuation(estimate, now);
  const balance = await balanceOf(accountId);
  const target = shareOf(home, estimate.price);
  const change = target - balance;
  const base: Home = { ...home, checkedAt: now, estimate: v, error: null, pending: null };

  if (change === 0 || (auto && Math.abs(change) < SMALL_CHANGE)) {
    await saveHome(accountId, base);
    return { kind: 'same', estimate: v };
  }
  if (balance !== 0 && Math.abs(change) > Math.abs(balance) * BIG_CHANGE) {
    await saveHome(accountId, { ...base, pending: { ...v, balance: target } });
    return { kind: 'pending', estimate: v, balance: target };
  }
  const amount = await adjustTo(accountId, target, estimateNote(home, v));
  await saveHome(accountId, { ...base, updatedAt: now });
  return { kind: 'updated', amount, estimate: v };
}

/** Takes the big change that was waiting. */
export async function acceptPending(accountId: string) {
  const home = await loadHome(accountId);
  if (!home?.pending) return 0;
  const amount = await adjustTo(accountId, home.pending.balance, estimateNote(home, home.pending));
  await saveHome(accountId, { ...home, pending: null, updatedAt: Date.now() });
  return amount;
}

/** Leaves the balance as it is and forgets the waiting change. */
export async function keepBalance(accountId: string) {
  const home = await loadHome(accountId);
  if (home) await saveHome(accountId, { ...home, pending: null, error: null });
}

/** Sets the home's value by hand, in whole dollars. */
export async function setByHand(accountId: string, price: number) {
  const home = await loadHome(accountId);
  if (!home) throw new Error('This home isn’t tracked any more.');
  if (!(price > 0)) throw new Error('Enter the home’s value.');
  const share = home.share === 100 ? '' : ` (your ${home.share}%)`;
  const amount = await adjustTo(accountId, shareOf(home, price), `Home value set by hand: ${dollars(price)}${share}`);
  await saveHome(accountId, { ...home, pending: null, error: null, updatedAt: Date.now() });
  return amount;
}

/** Starts tracking an account. With an estimate you've seen, the balance moves to it now. */
export async function startTracking(
  accountId: string,
  setup: Pick<Home, 'address' | 'share' | 'source' | 'every'>,
  estimate?: Estimate | null,
) {
  const now = Date.now();
  const existing = await loadHome(accountId);
  const home: Home = {
    estimate: null,
    checkedAt: null,
    updatedAt: null,
    pending: null,
    error: null,
    ...existing,
    ...setup,
    addedAt: existing?.addedAt ?? now,
  };
  if (estimate) {
    const v = valuation(estimate, now);
    await adjustTo(accountId, shareOf(home, estimate.price), estimateNote(home, v));
    Object.assign(home, { estimate: v, checkedAt: now, updatedAt: now });
  }
  await saveHome(accountId, home);
}

/** Asks RentCast for a preview while setting up, counted like any check. */
export async function previewEstimate(address: string) {
  try {
    const answer = await valueEstimate(address);
    if (counted(answer.response)) await countCheck();
    return answer.estimate;
  } catch (e) {
    if (e instanceof EstimateError && counted(e.response)) await countCheck();
    throw e;
  }
}
