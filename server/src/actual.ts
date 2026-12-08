import * as api from '@actual-app/api';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config.js';

/**
 * Actual's client library holds one open budget per process and isn't safe to
 * call concurrently, so every call goes through this queue.
 */
let chain: Promise<unknown> = Promise.resolve();
let lastSync = 0;
const SYNC_EVERY_MS = 20_000;
let syncEnabled = true;

/** For tests that use a local budget with no Actual server behind it. */
export function disableSyncForTests() {
  syncEnabled = false;
}

async function sync() {
  if (syncEnabled) await api.sync();
  lastSync = Date.now();
}

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

export async function initActual(config: Config['actual'], dataDir: string) {
  const dir = path.join(dataDir, 'actual-cache');
  fs.mkdirSync(dir, { recursive: true });
  try {
    await api.init({ dataDir: dir, serverURL: config.serverUrl, password: config.password });
    await api.downloadBudget(config.syncId, config.encryptionPassword ? { password: config.encryptionPassword } : undefined);
  } catch (err) {
    const reason = (err as { reason?: string; code?: string; message?: string })?.reason ?? (err as Error)?.message ?? String(err);
    throw new Error(
      `Couldn't open the budget from Actual at ${config.serverUrl} (${reason}). ` +
        'Check ACTUAL_SERVER_URL, ACTUAL_PASSWORD and ACTUAL_SYNC_ID, and that this container can reach the Actual server.',
      { cause: err },
    );
  }
  lastSync = Date.now();
}

/** Run read work against a recently synced copy of the budget. */
export function read<T>(fn: () => Promise<T>): Promise<T> {
  return enqueue(async () => {
    if (Date.now() - lastSync > SYNC_EVERY_MS) await sync();
    return fn();
  });
}

/** Run a change, then push it to the Actual server straight away. */
export function write<T>(fn: () => Promise<T>): Promise<T> {
  return enqueue(async () => {
    await sync();
    const result = await fn();
    await sync();
    return result;
  });
}

/** Force a sync with the Actual server right now. */
export function syncNow(): Promise<void> {
  return enqueue(() => sync());
}

export async function shutdownActual() {
  await enqueue(() => api.shutdown());
}

export { api };

// ---------- Shapes the web app uses ----------

export type Lookup = {
  accounts: Map<string, { id: string; name: string; offbudget: boolean; closed: boolean }>;
  categories: Map<string, { id: string; name: string; group_id: string; is_income: boolean }>;
  payees: Map<string, { id: string; name: string; transfer_acct?: string | null }>;
};

export async function loadLookup(): Promise<Lookup> {
  const [accounts, categories, payees] = await Promise.all([api.getAccounts(), api.getCategories(), api.getPayees()]);
  return {
    accounts: new Map(accounts.map((a) => [a.id, { id: a.id, name: a.name, offbudget: !!a.offbudget, closed: !!a.closed }])),
    categories: new Map(
      categories.map((c) => [c.id, { id: c.id, name: c.name, group_id: c.group_id, is_income: !!c.is_income }]),
    ),
    payees: new Map(payees.map((p) => [p.id, { id: p.id, name: p.name, transfer_acct: p.transfer_acct }])),
  };
}

export type TxnView = {
  id: string;
  date: string;
  amount: number; // cents, negative = money out
  accountId: string;
  accountName: string;
  payeeName: string;
  importedPayee: string;
  categoryId: string | null;
  categoryName: string | null;
  notes: string;
  cleared: boolean;
  isSplit: boolean;
  isTransfer: boolean;
};

/** Transactions on open, on-budget accounts since `startDate`, newest first. */
export async function listTransactions(startDate: string, endDate: string): Promise<TxnView[]> {
  const lookup = await loadLookup();
  const out: TxnView[] = [];
  for (const account of lookup.accounts.values()) {
    if (account.closed || account.offbudget) continue;
    const txns = await api.getTransactions(account.id, startDate, endDate);
    for (const t of txns) {
      if (t.is_child || t.starting_balance_flag) continue;
      const payee = t.payee ? lookup.payees.get(t.payee) : undefined;
      const cat = t.category ? lookup.categories.get(t.category) : undefined;
      out.push({
        id: t.id,
        date: t.date,
        amount: t.amount,
        accountId: account.id,
        accountName: account.name,
        payeeName: payee?.name ?? t.imported_payee ?? '',
        importedPayee: t.imported_payee ?? '',
        categoryId: t.category ?? null,
        categoryName: t.is_parent ? 'Split' : (cat?.name ?? null),
        notes: t.notes ?? '',
        cleared: !!t.cleared,
        isSplit: !!t.is_parent,
        isTransfer: !!(t.transfer_id || payee?.transfer_acct),
      });
    }
  }
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return out;
}

export type TxnRow = {
  id: string;
  date: string;
  amount: number;
  account: string;
  payee?: string | null;
  category?: string | null;
  notes?: string | null;
  imported_payee?: string | null;
  cleared?: boolean;
  is_parent?: boolean;
  is_child?: boolean;
  transfer_id?: string | null;
  tombstone?: boolean;
  subtransactions?: TxnRow[];
};

/** One transaction by id (split parents come with their lines), or null. Call inside read()/write(). */
export async function getTransaction(id: string): Promise<TxnRow | null> {
  const result = (await api.aqlQuery(api.q('transactions').filter({ id }).select('*').options({ splits: 'grouped' }))) as { data: TxnRow[] };
  const t = result.data?.[0];
  return t && !t.tombstone ? t : null;
}
