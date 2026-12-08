import type { FastifyInstance } from 'fastify';
import { api, listTransactions, loadLookup, write } from '../actual.js';
import type { DB, ReceiptItem, ReceiptRow } from '../db.js';
import { splitByCategory } from '../receipts/allocate.js';
import type { Candidate } from '../receipts/match.js';
import { linkablePurchases, linkReceipt, ReceiptError, rematchAll, unlinkReceipt, view } from '../receipts/store.js';

function shiftDay(day: string, days: number) {
  return new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
}

export function registerReceiptRoutes(app: FastifyInstance, db: DB) {
  const get = (id: string) => db.prepare('SELECT * FROM receipts WHERE id = ?').get(id) as ReceiptRow | undefined;

  app.get('/api/receipts', async () => {
    const rows = db
      .prepare(`SELECT * FROM receipts WHERE status != 'dismissed' ORDER BY order_date DESC, created_at DESC LIMIT 200`)
      .all() as ReceiptRow[];
    return rows.map(view);
  });

  /** Looks again for bank charges, e.g. after a pending charge has posted. */
  app.post('/api/receipts/rematch', async () => {
    await rematchAll(db);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/receipts/:id/dismiss', async (req, reply) => {
    const r = get(req.params.id);
    if (!r) return reply.code(404).send({ error: 'not_found' });
    // Hiding an unsaved receipt frees its purchase for another receipt.
    if (r.status === 'applied') db.prepare(`UPDATE receipts SET status = 'dismissed', updated_at = datetime('now') WHERE id = ?`).run(r.id);
    else db.prepare(`UPDATE receipts SET status = 'dismissed', transaction_id = NULL, link_source = NULL, updated_at = datetime('now') WHERE id = ?`).run(r.id);
    return { ok: true };
  });

  /** Restores a hidden receipt (used by Undo) and re-checks for matching charges. */
  app.post<{ Params: { id: string } }>('/api/receipts/:id/restore', async (req, reply) => {
    const r = get(req.params.id);
    if (!r) return reply.code(404).send({ error: 'not_found' });
    if (r.status === 'dismissed') {
      const nextStatus = r.transaction_id ? 'applied' : 'unmatched';
      db.prepare(`UPDATE receipts SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(nextStatus, r.id);
      if (nextStatus === 'unmatched') await rematchAll(db);
    }
    return view(get(r.id)!);
  });

  const fail = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }, e: unknown) => {
    if (e instanceof ReceiptError) return reply.code(400).send({ error: 'link_failed', message: e.message });
    throw e;
  };

  app.post<{ Params: { id: string }; Body: { transactionId: string } }>('/api/receipts/:id/link', async (req, reply) => {
    if (!req.body?.transactionId) return reply.code(400).send({ error: 'no_transaction' });
    try {
      return await linkReceipt(db, req.params.id, req.body.transactionId, 'person');
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post<{ Params: { id: string } }>('/api/receipts/:id/unlink', async (req, reply) => {
    try {
      return await unlinkReceipt(db, req.params.id);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.get<{ Params: { id: string }; Querystring: { q?: string } }>('/api/receipts/:id/linkable', async (req, reply) => {
    try {
      return await linkablePurchases(db, req.params.id, req.query.q ?? '');
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post<{
    Params: { id: string };
    Body: { transactionId?: string; categoryId?: string; itemCategories?: string[] };
  }>('/api/receipts/:id/apply', async (req, reply) => {
    const r = get(req.params.id);
    if (!r) return reply.code(404).send({ error: 'not_found' });
    if (r.status === 'applied') return reply.code(409).send({ error: 'already_applied' });
    const { categoryId, itemCategories } = req.body ?? ({} as never);
    const transactionId = req.body?.transactionId ?? r.transaction_id;
    if (!transactionId) return reply.code(400).send({ error: 'not_linked' });
    if (r.transaction_id && transactionId !== r.transaction_id) return reply.code(400).send({ error: 'linked_elsewhere' });
    const candidates = JSON.parse(r.candidates_json) as Candidate[];
    const cand = candidates.find((c) => c.transactionId === transactionId);
    if (!cand) return reply.code(400).send({ error: 'not_a_candidate' });
    if (!r.transaction_id) {
      try {
        await linkReceipt(db, r.id, transactionId, 'person');
      } catch (e) {
        return fail(reply, e);
      }
    }
    const items = JSON.parse(r.items_json) as ReceiptItem[];
    const useItems = Array.isArray(itemCategories) && items.length > 0 && itemCategories.length === items.length;
    if (!useItems && !categoryId) return reply.code(400).send({ error: 'no_category' });

    return write(async () => {
      const lookup = await loadLookup();
      const cats = useItems ? itemCategories! : [categoryId!];
      if (cats.some((c) => !lookup.categories.has(c))) return reply.code(400).send({ error: 'unknown_category' });

      const current = (await listTransactions(shiftDay(cand.date, -1), shiftDay(cand.date, 1))).find(
        (t) => t.id === transactionId,
      );
      if (!current) return reply.code(409).send({ error: 'transaction_gone' });
      if (current.isSplit) return reply.code(409).send({ error: 'already_split' });

      const label = `Receipt: ${r.merchant}${r.order_number ? ` #${r.order_number}` : ''}`;
      const notes = current.notes ? `${current.notes} · ${label}` : label;
      // Items are weighted by price; the bank charge (with tax, tip, shipping) is what gets split.
      const parts = useItems
        ? splitByCategory(current.amount, items.map((it, i) => ({ priceCents: it.priceCents, categoryId: itemCategories![i] })))
        : [{ categoryId: categoryId!, amount: current.amount }];

      if (parts.length === 1) {
        await api.updateTransaction(transactionId, { category: parts[0].categoryId, notes });
      } else {
        const names = new Map<string, string[]>();
        items.forEach((it, i) => names.set(itemCategories![i], [...(names.get(itemCategories![i]) ?? []), it.name]));
        await api.updateTransaction(transactionId, {
          notes,
          subtransactions: parts.map((p) => ({
            amount: p.amount,
            category: p.categoryId,
            notes: (names.get(p.categoryId) ?? []).join(', ').slice(0, 200),
          })) as never,
        });
      }
      db.prepare(`UPDATE receipts SET status = 'applied', transaction_id = ?, link_source = COALESCE(link_source, 'person'), updated_at = datetime('now') WHERE id = ?`).run(
        transactionId,
        r.id,
      );
      return { ok: true, parts };
    });
  });
}
