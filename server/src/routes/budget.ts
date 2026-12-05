import type { FastifyInstance } from 'fastify';
import { api, listTransactions, loadLookup, read, write } from '../actual.js';
import type { DB } from '../db.js';

const MONTH = /^\d{4}-\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

type MonthCategory = { id: string; name: string; hidden?: boolean; budgeted?: number; spent?: number; balance?: number };
type MonthGroup = { id: string; name: string; hidden?: boolean; is_income?: boolean; categories?: MonthCategory[] };

/** Transaction id -> open receipt that may belong to it. */
function openReceiptsByTxn(db: DB): Map<string, { id: string; merchant: string }> {
  const rows = db
    .prepare(`SELECT id, merchant, candidates_json FROM receipts WHERE status IN ('matched','review')`)
    .all() as { id: string; merchant: string; candidates_json: string }[];
  const out = new Map<string, { id: string; merchant: string }>();
  for (const r of rows) {
    for (const c of JSON.parse(r.candidates_json) as { transactionId: string }[]) {
      if (!out.has(c.transactionId)) out.set(c.transactionId, { id: r.id, merchant: r.merchant });
    }
  }
  return out;
}

export function registerBudgetRoutes(app: FastifyInstance, db: DB) {
  app.get<{ Params: { month: string } }>('/api/months/:month', async (req, reply) => {
    const { month } = req.params;
    if (!MONTH.test(month)) return reply.code(400).send({ error: 'bad_month' });
    return read(async () => {
      const months = await api.getBudgetMonths();
      if (!months.includes(month)) return reply.code(404).send({ error: 'no_such_month', months });
      const m = await api.getBudgetMonth(month);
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
      const lastCategoryByPayee = new Map<string, { id: string; name: string }>();
      for (const t of [...history].reverse()) {
        if (t.categoryId && t.categoryName && !t.isSplit && t.payeeName) {
          lastCategoryByPayee.set(t.payeeName.toLowerCase(), { id: t.categoryId, name: t.categoryName });
        }
      }
      const since = isoDate(start);
      const receipts = openReceiptsByTxn(db);
      return history
        .filter((t) => t.date >= since)
        .map((t) => ({
          ...t,
          needsCategory: !t.categoryId && !t.isSplit && !t.isTransfer && t.amount < 0,
          suggestion: !t.categoryId && !t.isSplit ? (lastCategoryByPayee.get(t.payeeName.toLowerCase()) ?? null) : null,
          receipt: receipts.get(t.id) ?? null,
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

  app.patch<{ Params: { id: string }; Body: { categoryId: string } }>('/api/transactions/:id', async (req, reply) => {
    const { categoryId } = req.body ?? ({} as never);
    if (!categoryId) return reply.code(400).send({ error: 'bad_category' });
    return write(async () => {
      const lookup = await loadLookup();
      if (!lookup.categories.has(categoryId)) return reply.code(400).send({ error: 'unknown_category' });
      const changed = await api.updateTransaction(req.params.id, { category: categoryId });
      if (!changed || changed.length === 0) return reply.code(404).send({ error: 'not_found' });
      return { ok: true };
    });
  });
}
