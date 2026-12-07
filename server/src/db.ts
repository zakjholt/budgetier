import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type DB = Database.Database;

export type ReceiptItem = {
  name: string;
  quantity: number;
  priceCents: number; // line total
  suggestedCategoryId: string | null; // from the agent, if it named a known category
};

export type ReceiptStatus =
  | 'unmatched' // no matching charge yet
  | 'matched' // linked to one purchase, waiting for someone to file it
  | 'review' // several candidate purchases (or a tip); not linked yet
  | 'applied' // split/category written to Actual
  | 'dismissed';

export type ReceiptRow = {
  id: string;
  source_ref: string | null;
  inbox_owner: string | null;
  merchant: string;
  order_number: string | null;
  order_date: string; // YYYY-MM-DD
  total_cents: number;
  currency: string;
  items_json: string;
  note: string | null;
  status: ReceiptStatus;
  /** The one purchase this receipt belongs to, once known. */
  transaction_id: string | null;
  /** Who made the link: auto (clear match), person, or agent. */
  link_source: 'auto' | 'person' | 'agent' | null;
  /** Purchases a person said this receipt is NOT for; never auto-linked again. */
  rejected_json: string;
  candidates_json: string;
  created_at: string;
  updated_at: string;
};

export function openDb(dataDir: string): DB {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, 'budgetier.sqlite'));
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      email TEXT PRIMARY KEY,
      name TEXT,
      picture TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY,
      source_ref TEXT UNIQUE,
      inbox_owner TEXT,
      merchant TEXT NOT NULL,
      order_number TEXT,
      order_date TEXT NOT NULL,
      total_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      items_json TEXT NOT NULL DEFAULT '[]',
      note TEXT,
      status TEXT NOT NULL DEFAULT 'unmatched',
      transaction_id TEXT,
      candidates_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS receipts_date ON receipts(order_date);
    CREATE TABLE IF NOT EXISTS suggestions (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      reason TEXT NOT NULL,
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      source TEXT NOT NULL DEFAULT 'agent',
      result_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      decided_at TEXT,
      decided_by TEXT
    );
    CREATE INDEX IF NOT EXISTS suggestions_status ON suggestions(status, created_at);
  `);
  // Columns added after the first release.
  const has = (table: string, col: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === col);
  if (!has('receipts', 'link_source')) db.exec(`ALTER TABLE receipts ADD COLUMN link_source TEXT`);
  if (!has('receipts', 'rejected_json')) db.exec(`ALTER TABLE receipts ADD COLUMN rejected_json TEXT NOT NULL DEFAULT '[]'`);
  if (!has('suggestions', 'batch_id')) db.exec(`ALTER TABLE suggestions ADD COLUMN batch_id TEXT`);
  // A purchase belongs to at most one (non-dismissed) receipt.
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS receipts_one_per_txn ON receipts(transaction_id)
           WHERE transaction_id IS NOT NULL AND status != 'dismissed'`);
  db.exec(`CREATE INDEX IF NOT EXISTS suggestions_batch ON suggestions(batch_id)`);
  return db;
}
