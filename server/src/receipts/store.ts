import { listTransactions, loadLookup, read } from '../actual.js';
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
};

export type ReceiptView = ReturnType<typeof view>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

export function view(row: ReceiptRow) {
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
    candidates: JSON.parse(row.candidates_json) as Candidate[],
    receivedAt: row.created_at,
  };
}

export class ReceiptError extends Error {}

/** Checks and stores one receipt. Returns the existing one if `sourceRef` was already sent. */
export async function addReceipt(db: DB, input: ReceiptInput): Promise<{ receipt: ReceiptView; duplicate: boolean; unknownCategories: string[] }> {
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
  await rematchAll(db);
  const row = db.prepare('SELECT * FROM receipts WHERE id = ?').get(id) as ReceiptRow;
  return { receipt: view(row), duplicate: false, unknownCategories: [...new Set(unknownCategories)] };
}

function shiftDay(day: string, days: number) {
  return new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Re-runs matching for every receipt that hasn't been applied or dismissed. */
export async function rematchAll(db: DB) {
  const open = db
    .prepare(`SELECT * FROM receipts WHERE status IN ('unmatched','matched','review') ORDER BY order_date ASC`)
    .all() as ReceiptRow[];
  if (open.length === 0) return;
  const today = new Date().toISOString().slice(0, 10);
  const txns = await read(() => listTransactions(shiftDay(open[0].order_date, -3), shiftDay(today, 1)));
  const taken = new Set(
    (
      db.prepare(`SELECT transaction_id FROM receipts WHERE status = 'applied' AND transaction_id IS NOT NULL`).all() as {
        transaction_id: string;
      }[]
    ).map((r) => r.transaction_id),
  );
  const eligible = txns.filter((t) => !t.isSplit && !t.isTransfer);
  const update = db.prepare(`UPDATE receipts SET status = ?, candidates_json = ?, updated_at = datetime('now') WHERE id = ?`);
  for (const r of open) {
    const result = matchReceipt({ merchant: r.merchant, orderDate: r.order_date, totalCents: r.total_cents }, eligible, taken);
    if (result.status === 'matched') taken.add(result.candidates[0].transactionId);
    update.run(result.status, JSON.stringify(result.candidates), r.id);
  }
}
