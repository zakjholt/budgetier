import type { FastifyInstance } from 'fastify';
import { api, getTransaction, listTransactions, loadLookup, read, syncNow, write } from '../actual.js';
import type { DB } from '../db.js';
import { categorizeSuggestionsByTxn } from '../suggestions.js';

const MONTH = /^\d{4}-\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

type MonthCategory = { id: string; name: string; hidden?: boolean; budgeted?: number; spent?: number; balance?: number };
type MonthGroup = { id: string; name: string; hidden?: boolean; is_income?: boolean; categories?: MonthCategory[] };

/** Rounds to the nearest $5. */
export function roundToFive(cents: number): number {
  return Math.round(cents / 500) * 500;
}

/**
 * "Usual" amount per jar: the average put in over the 3 budget months before
 * `month`, rounded to the nearest $5. Months that don't exist yet are skipped.
 */
export function averageUsual(previous: Map<string, number>[]): Map<string, number> {
  const out = new Map<string, number>();
  if (previous.length === 0) return out;
  const ids = new Set(previous.flatMap((m) => [...m.keys()]));
  for (const id of ids) {
    const sum = previous.reduce((a, m) => a + (m.get(id) ?? 0), 0);
    out.set(id, roundToFive(sum / previous.length));
  }
  return out;
}

async function usualAmounts(months: string[], month: string): Promise<Map<string, number>> {
  const sorted = [...months].sort();
  const idx = sorted.indexOf(month);
  const prev = sorted.slice(Math.max(0, idx - 3), Math.max(0, idx));
  const budgets = await Promise.all(
    prev.map(async (pm) => {
      const data = await api.getBudgetMonth(pm);
      const map = new Map<string, number>();
      for (const g of data.categoryGroups as unknown as MonthGroup[]) {
        if (g.is_income) continue;
        for (const c of g.categories ?? []) map.set(c.id, c.budgeted ?? 0);
      }
      return map;
    }),
  );
  return averageUsual(budgets);
}

type ReceiptRef = { id: string; merchant: string; status: string; linked: boolean };

/** Transaction id -> its receipt: the linked one, or one still choosing between purchases. */
function receiptsByTxn(db: DB): Map<string, ReceiptRef> {
  const out = new Map<string, ReceiptRef>();
  const linked = db
    .prepare(`SELECT id, merchant, status, transaction_id FROM receipts WHERE transaction_id IS NOT NULL AND status IN ('matched','applied')`)
    .all() as { id: string; merchant: string; status: string; transaction_id: string }[];
  for (const r of linked) out.set(r.transaction_id, { id: r.id, merchant: r.merchant, status: r.status, linked: true });
  const review = db.prepare(`SELECT id, merchant, candidates_json FROM receipts WHERE status = 'review'`).all() as {
    id: string;
    merchant: string;
    candidates_json: string;
  }[];
  for (const r of review) {
    for (const c of JSON.parse(r.candidates_json) as { transactionId: string }[]) {
      if (!out.has(c.transactionId)) out.set(c.transactionId, { id: r.id, merchant: r.merchant, status: 'review', linked: false });
    }
  }
  return out;
}

export function registerBudgetRoutes(app: FastifyInstance, db: DB) {
  app.post('/api/sync', async () => {
    await syncNow();
    return { ok: true };
  });

  app.get<{ Params: { month: string } }>('/api/months/:month', async (req, reply) => {
    const { month } = req.params;
    if (!MONTH.test(month)) return reply.code(400).send({ error: 'bad_month' });
    return read(async () => {
      const months = await api.getBudgetMonths();
      if (!months.includes(month)) return reply.code(404).send({ error: 'no_such_month', months });
      const m = await api.getBudgetMonth(month);
      const usual = await usualAmounts(months, month);
      const groups = (m.categoryGroups as unknown as MonthGroup[])
        .filter((g) => !g.is_income && !g.hidden)
        .map((g) => ({
          id: g.id,
          name: g.name,
          categories: (g.categories ?? [])
            .filter((c) => !c.hidden)
            .map((c) => ({
              id: c.id,
              name: c.name,
              budgeted: c.budgeted ?? 0,
              spent: c.spent ?? 0,
              balance: c.balance ?? 0,
              // What was left over from last month (balance = carried + budgeted + spent).
              carried: (c.balance ?? 0) - (c.budgeted ?? 0) - (c.spent ?? 0),
              usual: usual.get(c.id) ?? null,
            })),
        }));
      return {
        month,
        months,
        toBudget: m.toBudget,
        totalBudgeted: m.totalBudgeted,
        totalSpent: m.totalSpent,
        totalIncome: m.totalIncome,
        groups,
      };
    });
  });

  app.get('/api/accounts', async () =>
    read(async () => {
      const accounts = await api.getAccounts();
      const open = accounts.filter((a) => !a.closed);
      return Promise.all(
        open.map(async (a) => ({ id: a.id, name: a.name, offbudget: !!a.offbudget, balance: await api.getAccountBalance(a.id) })),
      );
    }),
  );

  app.get('/api/categories', async () =>
    read(async () => {
      const groups = await api.getCategoryGroups();
      return groups
        .filter((g) => !g.hidden)
        .map((g) => ({
          id: g.id,
          name: g.name,
          isIncome: !!g.is_income,
          categories: (g.categories ?? []).filter((c) => !c.hidden).map((c) => ({ id: c.id, name: c.name })),
        }));
    }),
  );

  app.get<{ Querystring: { days?: string } }>('/api/transactions', async (req) => {
    const days = Math.min(Math.max(Number(req.query.days ?? 30) || 30, 1), 366);
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    return read(async () => {
      // Look further back for category suggestions than we show.
      const history = await listTransactions(isoDate(new Date(end.getTime() - 180 * 86_400_000)), isoDate(end));
      const suggestions = suggestionsByPayee(history);
      const since = isoDate(start);
      const receipts = receiptsByTxn(db);
      const agentSuggestions = categorizeSuggestionsByTxn(db);
      return history
        .filter((t) => t.date >= since)
        .map((t) => ({
          ...t,
          needsCategory: !t.categoryId && !t.isSplit && !t.isTransfer && t.amount < 0,
          suggestion: t.isSplit || t.isTransfer ? null : (suggestions.get(t.payeeName.toLowerCase()) ?? null),
          receipt: receipts.get(t.id) ?? null,
          agentSuggestion: agentSuggestions.get(t.id) ?? null,
        }));
    });
  });

  app.post<{
    Body: { accountId: string; date: string; amount: number; payeeName: string; categoryId?: string | null; notes?: string };
  }>('/api/transactions', async (req, reply) => {
    const b = req.body ?? ({} as never);
    if (!b.accountId || !DATE.test(b.date) || !Number.isInteger(b.amount) || b.amount === 0 || !b.payeeName?.trim()) {
      return reply.code(400).send({ error: 'bad_transaction' });
    }
    return write(async () => {
      const lookup = await loadLookup();
      if (!lookup.accounts.has(b.accountId)) return reply.code(400).send({ error: 'unknown_account' });
      if (b.categoryId && !lookup.categories.has(b.categoryId)) return reply.code(400).send({ error: 'unknown_category' });
      await api.addTransactions(
        b.accountId,
        [
          {
            date: b.date,
            amount: b.amount,
            payee_name: b.payeeName.trim(),
            category: b.categoryId ?? undefined,
            notes: b.notes?.trim() || undefined,
          },
        ],
        { learnCategories: true },
      );
      return { ok: true };
    });
  });

  /** Full detail for one transaction, including split subtransactions if any. */
  app.get<{ Params: { id: string } }>('/api/transactions/:id', async (req, reply) =>
    read(async () => {
      const txn = await getTransaction(req.params.id);
      if (!txn) return reply.code(404).send({ error: 'not_found' });
      const lookup = await loadLookup();
      const payee = txn.payee ? lookup.payees.get(txn.payee) : undefined;
      const cat = txn.category ? lookup.categories.get(txn.category) : undefined;
      const receipts = receiptsByTxn(db);
      return {
        id: txn.id,
        date: txn.date,
        amount: txn.amount,
        accountId: txn.account,
        accountName: lookup.accounts.get(txn.account)?.name ?? '',
        payeeName: payee?.name ?? txn.imported_payee ?? '',
        categoryId: txn.category ?? null,
        categoryName: txn.is_parent ? 'Split' : (cat?.name ?? null),
        notes: txn.notes ?? '',
        cleared: !!txn.cleared,
        isSplit: !!txn.is_parent,
        isTransfer: !!(txn.transfer_id || payee?.transfer_acct),
        receipt: receipts.get(txn.id) ?? null,
        subtransactions: (txn.subtransactions ?? [])
          .filter((s) => !s.tombstone)
          .map((s) => ({
            id: s.id,
            amount: s.amount,
            categoryId: s.category ?? null,
            categoryName: (s.category && lookup.categories.get(s.category)?.name) || null,
            notes: s.notes ?? '',
          })),
      };
    }),
  );

  /** Update a transaction's category and/or details (payeeName, amount, date, notes). */
  app.patch<{
    Params: { id: string };
    Body: { categoryId?: string | null; payeeName?: string; amount?: number; date?: string; notes?: string };
  }>('/api/transactions/:id', async (req, reply) => {
    const body = req.body ?? ({} as never);
    const hasCategory = 'categoryId' in body;
    const hasPayee = 'payeeName' in body;
    const hasAmount = 'amount' in body;
    const hasDate = 'date' in body;
    const hasNotes = 'notes' in body;
    if (!hasCategory && !hasPayee && !hasAmount && !hasDate && !hasNotes) {
      return reply.code(400).send({ error: 'no_fields' });
    }
    if (hasCategory && body.categoryId !== null && typeof body.categoryId !== 'string') {
      return reply.code(400).send({ error: 'bad_category' });
    }
    if (hasPayee && (typeof body.payeeName !== 'string' || !body.payeeName.trim())) {
      return reply.code(400).send({ error: 'bad_payee' });
    }
    if (hasAmount && (!Number.isInteger(body.amount) || body.amount === 0)) {
      return reply.code(400).send({ error: 'bad_amount' });
    }
    if (hasDate && (typeof body.date !== 'string' || !DATE.test(body.date))) {
      return reply.code(400).send({ error: 'bad_date' });
    }
    if (hasNotes && typeof body.notes !== 'string') {
      return reply.code(400).send({ error: 'bad_notes' });
    }
    return write(async () => {
      const lookup = await loadLookup();
      if (hasCategory && body.categoryId && !lookup.categories.has(body.categoryId)) {
        return reply.code(400).send({ error: 'unknown_category' });
      }
      const txn = await getTransaction(req.params.id);
      if (!txn) return reply.code(404).send({ error: 'not_found' });
      if (txn.is_parent && (hasCategory || hasAmount)) return reply.code(409).send({ error: 'is_split' });
      if (txn.transfer_id && (hasPayee || hasCategory)) return reply.code(409).send({ error: 'is_transfer' });

      const fields: Record<string, unknown> = {};
      if (hasCategory) fields.category = body.categoryId ?? null;
      if (hasAmount) fields.amount = body.amount;
      if (hasDate) fields.date = body.date;
      if (hasNotes) fields.notes = body.notes!.trim();
      if (hasPayee) {
        const wanted = body.payeeName!.trim();
        const existing = [...lookup.payees.values()].find((p) => !p.transfer_acct && p.name.toLowerCase() === wanted.toLowerCase());
        const payeeId = existing ? existing.id : await api.createPayee({ name: wanted } as never);
        fields.payee = payeeId;
      }
      await api.updateTransaction(txn.id, fields as never);
      return { ok: true };
    });
  });

  /** Deletes a transaction from Actual and frees any unapplied linked receipt. */
  app.delete<{ Params: { id: string } }>('/api/transactions/:id', async (req, reply) =>
    write(async () => {
      const txn = await getTransaction(req.params.id);
      if (!txn) return reply.code(404).send({ error: 'not_found' });
      await api.deleteTransaction(txn.id);
      db.prepare(
        `UPDATE receipts SET transaction_id = NULL, link_source = NULL, status = 'unmatched', candidates_json = '[]', updated_at = datetime('now')
         WHERE transaction_id = ? AND status != 'applied'`,
      ).run(txn.id);
      return { ok: true };
    }),
  );

  /** Turn one transaction into a split. The parts must add up to the transaction exactly. */
  app.post<{ Params: { id: string }; Body: { parts: { categoryId: string; amount: number; notes?: string }[] } }>(
    '/api/transactions/:id/split',
    async (req, reply) => {
      const parts = req.body?.parts;
      if (!Array.isArray(parts) || parts.length < 2 || parts.length > 30) return reply.code(400).send({ error: 'need_two_parts' });
      if (parts.some((p) => !p || typeof p.categoryId !== 'string' || !Number.isInteger(p.amount) || p.amount === 0)) {
        return reply.code(400).send({ error: 'bad_part' });
      }
      return write(async () => {
        const lookup = await loadLookup();
        if (parts.some((p) => !lookup.categories.has(p.categoryId))) return reply.code(400).send({ error: 'unknown_category' });
        const txn = await getTransaction(req.params.id);
        if (!txn) return reply.code(404).send({ error: 'not_found' });
        if (txn.is_parent) return reply.code(409).send({ error: 'already_split' });
        if (txn.transfer_id) return reply.code(409).send({ error: 'is_transfer' });
        const sum = parts.reduce((a, p) => a + p.amount, 0);
        if (sum !== txn.amount) return reply.code(400).send({ error: 'parts_dont_add_up', expected: txn.amount, got: sum });
        await api.updateTransaction(txn.id, {
          subtransactions: parts.map((p) => ({
            amount: p.amount,
            category: p.categoryId,
            ...(p.notes?.trim() ? { notes: p.notes.trim().slice(0, 200) } : {}),
          })) as never,
        });
        return { ok: true };
      });
    },
  );
}

/**
 * For each payee, the category of its most recent purchase and how many
 * purchases in a row (newest first) went there.
 */
export function suggestionsByPayee(
  history: { payeeName: string; categoryId: string | null; categoryName: string | null; isSplit: boolean; isTransfer: boolean }[],
) {
  const out = new Map<string, { id: string; name: string; count: number }>();
  const ended = new Set<string>();
  for (const t of history) {
    if (!t.payeeName || !t.categoryId || !t.categoryName || t.isSplit || t.isTransfer) continue;
    const key = t.payeeName.toLowerCase();
    if (ended.has(key)) continue;
    const s = out.get(key);
    if (!s) out.set(key, { id: t.categoryId, name: t.categoryName, count: 1 });
    else if (s.id === t.categoryId) s.count += 1;
    else ended.add(key);
  }
  return out;
}
