// Bank sync, in plain terms: what state each account's link is in, why a
// stopped one stopped, and which budget account each bank account most likely
// is. Pure functions, so the Banks screen and its tests share them.
import { amountToInteger } from '@actual-app/core/shared/util';
import type { AccountEntity } from '@actual-app/core/types/models';
import type { TFunction } from 'i18next';

import { isAccountFailedSync } from '@actual-app/web/src/accounts/syncStatus';

export type BankService = 'simpleFin' | 'goCardless' | 'enableBanking' | 'pluggyai' | 'akahu';

export const SERVICE_NAMES: Record<BankService, string> = {
  simpleFin: 'SimpleFIN',
  goCardless: 'GoCardless',
  enableBanking: 'Enable Banking',
  pluggyai: 'Pluggy.ai',
  akahu: 'Akahu',
};

/** Where a person fixes a SimpleFIN connection or adds a bank to it. */
export const SIMPLEFIN_BRIDGE = 'https://bridge.simplefin.org/';

export type LinkState = 'linked' | 'stopped' | 'not-linked';

export function linkState(account: Pick<AccountEntity, 'bank' | 'bank_sync_status'>): LinkState {
  if (!account.bank) return 'not-linked';
  return isAccountFailedSync(account) ? 'stopped' : 'linked';
}

/** Why syncing stopped, in words a person can act on. `bank` is the bank's name when known. */
export function stopReason(
  account: Pick<AccountEntity, 'bank_sync_status' | 'account_sync_source'>,
  bank: string | null | undefined,
  t: TFunction,
): string {
  const name = bank || t('Your bank');
  switch (account.bank_sync_status) {
    case 'reauth-required':
      return account.account_sync_source === 'simpleFin'
        ? t('SimpleFIN needs you to connect it again.')
        : t('{{bank}} wants you to sign in again. Banks ask for this every few months.', { bank: name });
    case 'attention-required':
      return t('{{bank}} needs you to check something on its site.', { bank: name });
    case 'rate-limit-exceeded':
      return t('{{bank}} asked for fewer syncs today. It will work again later.', { bank: name });
    case 'timed-out':
    case 'server-down':
      return t('{{bank}} didn’t answer. Try again in a little while.', { bank: name });
    case 'account-missing':
      return t('{{bank}} no longer sends this account.', { bank: name });
    case 'not-configured':
      return t('The bank service on your server isn’t set up anymore.');
    default:
      return t('Syncing stopped.');
  }
}

/** True when the fix needs a fresh sign-in, not just another try. */
export function needsSignIn(account: Pick<AccountEntity, 'bank_sync_status'>) {
  return account.bank_sync_status === 'reauth-required' || account.bank_sync_status === 'attention-required' || account.bank_sync_status === 'account-missing';
}

/** An account at the bank, as the server lists it (any service). */
export type BankAccount = {
  account_id: string;
  name: string;
  institution?: string | { name: string } | null;
  balance?: number | string | null;
  mask?: string | null;
};

export type MatchTarget = { kind: 'new'; offBudget: boolean } | { kind: 'existing'; id: string } | { kind: 'skip' };
export type Match = {
  bank: BankAccount;
  target: MatchTarget;
  /** Why the target was picked: already linked, the account being linked, same name, same balance, or nothing found. */
  why: 'linked' | 'chosen' | 'name' | 'balance' | 'none';
};

function words(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1 && !['the', 'account', 'acct', 'bank', 'of'].includes(w));
}

/** How alike two account names are: the share of the shorter name's words found in the other. */
export function nameScore(a: string, b: string) {
  const wa = words(a);
  const wb = new Set(words(b));
  if (wa.length === 0 || wb.size === 0) return 0;
  const shorter = wa.length <= wb.size ? wa : [...wb];
  const other = wa.length <= wb.size ? wb : new Set(wa);
  return shorter.filter(w => other.has(w)).length / shorter.length;
}

/** A bank balance in cents, or null when the service sent none. Enable Banking already sends cents. */
export function bankBalance(balance: BankAccount['balance'], service: BankService): number | null {
  if (balance == null || (typeof balance === 'string' && !balance.trim())) return null;
  const value = Number(balance);
  if (!Number.isFinite(value)) return null;
  return service === 'enableBanking' ? Math.round(value) : amountToInteger(value);
}

/**
 * Picks a budget account for each bank account. An account already linked to
 * it keeps it; the account the person started from takes the one bank account
 * left over; otherwise a close name, then an equal balance, wins. Each budget
 * account is used once. Anything else becomes a new account on the budget.
 * A link started from one account is about that account, so the bank's other
 * accounts start as Don't link (the person can still pick them).
 */
export function proposeMatches(
  local: Array<Pick<AccountEntity, 'id' | 'name' | 'account_id' | 'account_sync_source' | 'closed'> & { balance?: number | null }>,
  bank: BankAccount[],
  service: BankService,
  chosenId?: string,
): Match[] {
  const used = new Set<string>();
  const out = new Map<string, Match>();
  for (const b of bank) {
    const linked = local.find(l => l.account_id && l.account_id === b.account_id);
    if (linked) {
      used.add(linked.id);
      out.set(b.account_id, { bank: b, target: { kind: 'existing', id: linked.id }, why: 'linked' });
    }
  }
  const free = () => local.filter(l => !l.closed && !used.has(l.id) && !l.account_id && (l.account_sync_source == null || l.account_sync_source === service));
  const open = bank.filter(b => !out.has(b.account_id));
  if (chosenId && !used.has(chosenId)) {
    const chosen = local.find(l => l.id === chosenId);
    let pick: BankAccount | undefined;
    if (open.length === 1) pick = open[0];
    else if (chosen) {
      const scored = open.map(b => ({ b, s: nameScore(b.name, chosen.name) })).filter(x => x.s >= 0.5).sort((x, y) => y.s - x.s);
      if (scored.length === 1 || (scored.length > 1 && scored[0].s > scored[1].s)) pick = scored[0].b;
    }
    if (pick) {
      used.add(chosenId);
      out.set(pick.account_id, { bank: pick, target: { kind: 'existing', id: chosenId }, why: 'chosen' });
    }
  }
  for (const b of bank) {
    if (out.has(b.account_id)) continue;
    if (chosenId) {
      out.set(b.account_id, { bank: b, target: { kind: 'skip' }, why: 'none' });
      continue;
    }
    const candidates = free();
    const byName = candidates.map(l => ({ l, s: nameScore(b.name, l.name) })).filter(x => x.s >= 0.5).sort((x, y) => y.s - x.s);
    if (byName.length > 0 && (byName.length === 1 || byName[0].s > byName[1].s)) {
      used.add(byName[0].l.id);
      out.set(b.account_id, { bank: b, target: { kind: 'existing', id: byName[0].l.id }, why: 'name' });
      continue;
    }
    const cents = bankBalance(b.balance, service);
    const byBalance = cents == null ? [] : candidates.filter(l => l.balance != null && l.balance === cents);
    if (byBalance.length === 1) {
      used.add(byBalance[0].id);
      out.set(b.account_id, { bank: b, target: { kind: 'existing', id: byBalance[0].id }, why: 'balance' });
      continue;
    }
    out.set(b.account_id, { bank: b, target: { kind: 'new', offBudget: false }, why: 'none' });
  }
  return bank.map(b => out.get(b.account_id)!);
}

/** The bank's name for a bank account, whichever shape the service sends. */
export function institutionName(b: Pick<BankAccount, 'institution'>) {
  return typeof b.institution === 'string' ? b.institution : (b.institution?.name ?? null);
}

/** The first day of the month `today` is in, as YYYY-MM-DD. */
export function monthStart(today: string) {
  return `${today.slice(0, 7)}-01`;
}
