import { getTransaction, listTransactions, loadLookup, read, type TxnView } from '../actual.js';
import { randomId } from '../crypto.js';
import type { DB, ReceiptItem, ReceiptRow } from '../db.js';
import { matchReceipt, type Candidate } from './match.js';

export type ReceiptInput = {
  merchant: string;
  total: number; // dollars, positive
  orderDate: string; // YYYY-MM-DD
  orderNumber?: string;
  currency?: string;
  inboxOwner?: string;
  sourceRef?: string;
  note?: string;
  items?: { name: string; price: number; quantity?: number; category?: string }[];
  /** When the sender already knows which purchase this receipt is for. */
  transactionId?: string;
};

export type ReceiptView = ReturnType<typeof view>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

export function view(row: ReceiptRow) {
  const candidates = JSON.parse(row.candidates_json) as Candidate[];
  return {
    id: row.id,
    merchant: row.merchant,
    orderNumber: row.order_number,
    orderDate: row.order_date,
    totalCents: row.total_cents,
    currency: row.currency,
    inboxOwner: row.inbox_owner,
    note: row.note,
    items: JSON.parse(row.items_json) as ReceiptItem[],
    status: row.status,
    transactionId: row.transaction_id,
    linkSource: row.link_source,
    /** The linked purchase, as it looked when linked. */
    transaction: row.transaction_id ? (candidates.find((c) => c.transactionId === row.transaction_id) ?? null) : null,
    candidates,
    receivedAt: row.created_at,
  };
}

export class ReceiptError extends Error {}

/** Checks and stores one receipt. Returns the existing one if `sourceRef` was already sent. */
export async function addReceipt(db: DB, input: ReceiptInput): Promise<{ receipt: ReceiptView; duplicate: boolean; unknownCategories: string[]; linkError?: string }> {
  if (input.sourceRef) {
    const existing = db.prepare('SELECT * FROM receipts WHERE source_ref = ?').get(input.sourceRef) as ReceiptRow | undefined;
    if (existing) return { receipt: view(existing), duplicate: true, unknownCategories: [] };
  }
  const merchant = input.merchant?.trim();
  if (!merchant) throw new ReceiptError('merchant is required');
  if (!DATE.test(input.orderDate ?? '')) throw new ReceiptError('order_date must be YYYY-MM-DD');
  if (!(input.total > 0)) throw new ReceiptError('total must be a positive amount in dollars');
  if (input.currency && input.currency.toUpperCase() !== 'USD') {
    throw new ReceiptError('only USD receipts are supported right now');
  }

  // Resolve category names the agent suggested to this budget's categories.
  const lookup = await read(() => loadLookup());
  const byName = new Map(
    [...lookup.categories.values()].filter((c) => !c.is_income).map((c) => [c.name.trim().toLowerCase(), c.id]),
  );
  const unknownCategories: string[] = [];
  const items: ReceiptItem[] = (input.items ?? [])
    .filter((i) => i && i.name?.trim())
    .map((i) => {
      const wanted = i.category?.trim().toLowerCase();
      const id = wanted ? (byName.get(wanted) ?? null) : null;
      if (wanted && !id) unknownCategories.push(i.category!);
      return {
        name: i.name.trim().slice(0, 200),
        quantity: Math.max(1, Math.round(i.quantity ?? 1)),
        priceCents: Math.max(0, toCents(i.price ?? 0)),
        suggestedCategoryId: id,
      };
    });

  const id = randomId(12);
  db.prepare(
    `INSERT INTO receipts (id, source_ref, inbox_owner, merchant, order_number, order_date, total_cents, currency, items_json, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?)`,
  ).run(
    id,
    input.sourceRef?.slice(0, 300) || null,
    input.inboxOwner?.trim().toLowerCase() || null,
    merchant.slice(0, 120),
    input.orderNumber?.trim().slice(0, 80) || null,
    input.orderDate,
    toCents(input.total),
    JSON.stringify(items),
    input.note?.trim().slice(0, 500) || null,
  );
  let linkError: string | undefined;
  if (input.transactionId) {
    try {
      await linkReceipt(db, id, input.transactionId, 'agent');
    } catch (e) {
      linkError = (e as Error).message;
    }
  }
  await rematchAll(db);
  const row = db.prepare('SELECT * FROM receipts WHERE id = ?').get(id) as ReceiptRow;
  return { receipt: view(row), duplicate: false, unknownCategories: [...new Set(unknownCategories)], linkError };
}

function shiftDay(day: string, days: number) {
  return new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
}

const getRow = (db: DB, id: string) => db.prepare('SELECT * FROM receipts WHERE id = ?').get(id) as ReceiptRow | undefined;

function candidateFrom(t: TxnView, kind: Candidate['kind'] = 'exact'): Candidate {
  return { transactionId: t.id, date: t.date, amount: t.amount, payeeName: t.payeeName || t.importedPayee, accountName: t.accountName, kind, score: 1 };
}

async function txnView(id: string): Promise<TxnView | null> {
  const raw = await getTransaction(id);
  if (!raw) return null;
  const list = await listTransactions(raw.date, raw.date);
  return list.find((t) => t.id === id) ?? null;
}

/**
 * Links a receipt to one purchase. People can link any purchase; agents only
 * one whose amount matches the receipt (or is up to 30% higher, for a tip).
 */
export async function linkReceipt(db: DB, receiptId: string, transactionId: string, by: 'person' | 'agent' | 'auto') {
  const r = getRow(db, receiptId);
  if (!r) throw new ReceiptError('No such receipt');
  if (r.status === 'applied') throw new ReceiptError('This receipt is already saved to its purchase');
  if (r.status === 'dismissed') throw new ReceiptError('This receipt is hidden');
  const t = await read(() => txnView(transactionId));
  if (!t) throw new ReceiptError('No such purchase');
  if (t.isTransfer) throw new ReceiptError('That is a transfer, not a purchase');
  if (t.amount >= 0) throw new ReceiptError('That is money in, not a purchase');
  if (t.isSplit) throw new ReceiptError('That purchase is already split');
  const other = db
    .prepare(`SELECT id, merchant FROM receipts WHERE transaction_id = ? AND id != ? AND status != 'dismissed'`)
    .get(transactionId, receiptId) as { id: string; merchant: string } | undefined;
  if (other) throw new ReceiptError(`That purchase already has a receipt (${other.merchant})`);
  const want = -r.total_cents;
  const tip = t.amount < want && t.amount >= Math.round(want * 1.3);
  if (by === 'agent' && t.amount !== want && !tip) {
    throw new ReceiptError(`The purchase is ${(-t.amount / 100).toFixed(2)} but the receipt total is ${(r.total_cents / 100).toFixed(2)}`);
  }
  db.prepare(
    `UPDATE receipts SET transaction_id = ?, link_source = ?, status = 'matched', candidates_json = ?, updated_at = datetime('now') WHERE id = ?`,
  ).run(t.id, by, JSON.stringify([candidateFrom(t, tip ? 'tip' : 'exact')]), r.id);
  return view(getRow(db, r.id)!);
}

/** Breaks a link a person says is wrong; that purchase won't be linked automatically again. */
export async function unlinkReceipt(db: DB, receiptId: string) {
  const r = getRow(db, receiptId);
  if (!r) throw new ReceiptError('No such receipt');
  if (r.status === 'applied') throw new ReceiptError('This receipt is already saved to its purchase; change the purchase in Actual');
  if (!r.transaction_id) return view(r);
  const rejected = [...new Set([...(JSON.parse(r.rejected_json || '[]') as string[]), r.transaction_id])];
  db.prepare(
    `UPDATE receipts SET transaction_id = NULL, link_source = NULL, status = 'unmatched', candidates_json = '[]', rejected_json = ?, updated_at = datetime('now') WHERE id = ?`,
  ).run(JSON.stringify(rejected), r.id);
  await rematchAll(db);
  return view(getRow(db, r.id)!);
}

/** Purchases a person might link a receipt to, closest in amount and date first. */
export async function linkablePurchases(db: DB, receiptId: string, query = '') {
  const r = getRow(db, receiptId);
  if (!r) throw new ReceiptError('No such receipt');
  const linked = new Set(
    (db.prepare(`SELECT transaction_id FROM receipts WHERE transaction_id IS NOT NULL AND status != 'dismissed' AND id != ?`).all(r.id) as {
      transaction_id: string;
    }[]).map((x) => x.transaction_id),
  );
  const txns = await read(() => listTransactions(shiftDay(r.order_date, -10), shiftDay(r.order_date, 30)));
  const q = query.trim().toLowerCase();
  return txns
    .filter((t) => t.amount < 0 && !t.isTransfer && !t.isSplit && !linked.has(t.id))
    .filter((t) => !q || t.payeeName.toLowerCase().includes(q) || (-t.amount / 100).toFixed(2).includes(q))
    .map((t) => ({ t, gap: Math.abs(-t.amount - r.total_cents) * 10 + Math.abs(Date.parse(t.date) - Date.parse(r.order_date)) / 86_400_000 }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, 30)
    .map(({ t }) => ({ ...candidateFrom(t), exact: -t.amount === r.total_cents }));
}

/**
 * Keeps links honest and finds new ones. Linked receipts keep their purchase
 * unless it was deleted; unlinked ones are matched, and a clear match is linked.
 */
export async function rematchAll(db: DB) {
  const rows = db.prepare(`SELECT * FROM receipts WHERE status IN ('unmatched','matched','review') ORDER BY order_date ASC`).all() as ReceiptRow[];
  if (rows.length === 0) return;
  const today = new Date().toISOString().slice(0, 10);
  const txns = await read(() => listTransactions(shiftDay(rows[0].order_date, -3), shiftDay(today, 1)));
  const byId = new Map(txns.map((t) => [t.id, t]));
  const taken = new Set(
    (db.prepare(`SELECT transaction_id FROM receipts WHERE transaction_id IS NOT NULL AND status != 'dismissed'`).all() as {
      transaction_id: string;
    }[]).map((r) => r.transaction_id),
  );
  const eligible = txns.filter((t) => !t.isSplit && !t.isTransfer);
  const setOpen = db.prepare(`UPDATE receipts SET status = ?, candidates_json = ?, updated_at = datetime('now') WHERE id = ?`);
  const setLink = db.prepare(
    `UPDATE receipts SET transaction_id = ?, link_source = 'auto', status = 'matched', candidates_json = ?, updated_at = datetime('now') WHERE id = ?`,
  );
  const drop = db.prepare(`UPDATE receipts SET transaction_id = NULL, link_source = NULL, status = 'unmatched', updated_at = datetime('now') WHERE id = ?`);

  for (const r of rows) {
    if (r.transaction_id) {
      // Still there? (It may be outside the window we listed, so ask directly.)
      const still = byId.get(r.transaction_id) ?? (await read(() => txnView(r.transaction_id!)));
      if (still && !still.isTransfer) continue;
      taken.delete(r.transaction_id);
      drop.run(r.id);
    }
    const rejected = new Set(JSON.parse(r.rejected_json || '[]') as string[]);
    const result = matchReceipt(
      { merchant: r.merchant, orderDate: r.order_date, totalCents: r.total_cents },
      eligible.filter((t) => !rejected.has(t.id)),
      taken,
    );
    if (result.status === 'matched') {
      const best = result.candidates[0];
      taken.add(best.transactionId);
      setLink.run(best.transactionId, JSON.stringify([best]), r.id);
    } else {
      setOpen.run(result.status, JSON.stringify(result.candidates), r.id);
    }
  }
}
