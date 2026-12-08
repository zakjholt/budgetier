import type { FastifyInstance } from 'fastify';
import { api, loadLookup, read, write } from '../actual.js';

const MONTH = /^\d{4}-\d{2}$/;

type Change = { categoryId: string; add: number };

function monthBounds(month: string) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, '0')}` };
}

type MonthCat = { id: string; budgeted?: number };
type MonthGrp = { is_income?: boolean; categories?: MonthCat[] };

export function registerJarRoutes(app: FastifyInstance) {
  /**
   * Add money to jars, take it out, or move it between them, as one change.
   * Each change adds (or, if negative, removes) cents from a jar's budgeted
   * amount for the month. Refuses anything that would leave "money waiting
   * for a jar" below zero.
   */
  app.post<{ Params: { month: string }; Body: { changes: Change[] } }>('/api/months/:month/budget', async (req, reply) => {
    const { month } = req.params;
    const changes = req.body?.changes;
    if (!MONTH.test(month)) return reply.code(400).send({ error: 'bad_month' });
    if (!Array.isArray(changes) || changes.length === 0 || changes.length > 100) return reply.code(400).send({ error: 'no_changes' });
    if (changes.some((c) => !c || typeof c.categoryId !== 'string' || !Number.isInteger(c.add) || Math.abs(c.add) > 100_000_000)) {
      return reply.code(400).send({ error: 'bad_change' });
    }
    return write(async () => {
      const months = await api.getBudgetMonths();
      if (!months.includes(month)) return reply.code(404).send({ error: 'no_such_month' });
      const lookup = await loadLookup();
      if (changes.some((c) => !lookup.categories.has(c.categoryId) || lookup.categories.get(c.categoryId)!.is_income)) {
        return reply.code(400).send({ error: 'unknown_category' });
      }
      const before = await api.getBudgetMonth(month);
      const net = changes.reduce((a, c) => a + c.add, 0);
      if (net > 0 && before.toBudget - net < 0) {
        return reply.code(400).send({ error: 'not_enough_waiting', waiting: before.toBudget, wanted: net });
      }
      const budgeted = new Map<string, number>();
      for (const g of before.categoryGroups as unknown as MonthGrp[]) {
        for (const c of g.categories ?? []) budgeted.set(c.id, c.budgeted ?? 0);
      }
      // Merge repeated jars so a move into and out of the same jar nets out.
      const totals = new Map<string, number>();
      for (const c of changes) totals.set(c.categoryId, (totals.get(c.categoryId) ?? 0) + c.add);
      await api.batchBudgetUpdates(async () => {
        for (const [id, add] of totals) {
          if (add !== 0) await api.setBudgetAmount(month, id, (budgeted.get(id) ?? 0) + add);
        }
      });
      const after = await api.getBudgetMonth(month);
      return { ok: true, toBudget: after.toBudget };
    });
  });

  /** A jar's purchases this month, including its share of split purchases. */
  app.get<{ Params: { month: string; id: string } }>('/api/months/:month/categories/:id/transactions', async (req, reply) => {
    const { month, id } = req.params;
    if (!MONTH.test(month)) return reply.code(400).send({ error: 'bad_month' });
    const { start, end } = monthBounds(month);
    return read(async () => {
      const lookup = await loadLookup();
      const query = api
        .q('transactions')
        .filter({ category: id, $and: [{ date: { $gte: start } }, { date: { $lte: end } }] })
        .select(['id', 'date', 'amount', 'payee', 'account', 'notes', 'parent_id'])
        .options({ splits: 'inline' });
      const { data } = (await api.aqlQuery(query)) as {
        data: { id: string; date: string; amount: number; payee: string | null; account: string; notes: string | null; parent_id: string | null }[];
      };
      return data
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .slice(0, 50)
        .map((t) => ({
          id: t.id,
          date: t.date,
          amount: t.amount,
          payeeName: (t.payee && lookup.payees.get(t.payee)?.name) || '',
          accountName: lookup.accounts.get(t.account)?.name ?? '',
          notes: t.notes ?? '',
          partOfSplit: !!t.parent_id,
          parentId: t.parent_id ?? null,
        }));
    });
  });
}
