import type { FastifyInstance } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { api, listTransactions, read } from './actual.js';
import { AdminError, overview, spending } from './jarsAdmin.js';
import { addCategorizeBatch, addSuggestion, dismissSuggestion, listSuggestions, type Suggestion } from './suggestions.js';
import { TargetError, type Target } from './targets.js';
import type { Config } from './config.js';
import { bearerMatches } from './crypto.js';
import type { DB, ReceiptRow } from './db.js';
import { addReceipt, linkReceipt, ReceiptError, view } from './receipts/store.js';

const INSTRUCTIONS = `Budgetier keeps a household budget in Actual Budget.
Use add_receipt for each purchase receipt you find in email. Send one call per order (or per charge, if a store charged
several times). Include every line item you can see, with its price, and suggest a category for each item using the
exact names from list_categories. Use source_ref (for example the email's message ID) so resending is harmless.
The app matches each receipt to the bank charge and a person confirms the split; you never change the budget directly.
Skip newsletters, shipping updates without prices, and refunds for now.

You can also help plan the budget. Read get_jars, get_spending and get_transactions to understand how money is
spent, then propose changes with suggest_target, suggest_new_jar, suggest_jar_change and suggest_group_change.
Every proposal needs a short reason in plain words with the numbers behind it (for example "spent $612, $640 and
$674 over the last three months"). Proposals wait for a person to accept them in the app; check list_suggestions
first so you don't repeat one that is already waiting or was dismissed recently. Amounts are in dollars.

To help file purchases, call get_transactions with uncategorized_only, then suggest_categories with one entry per
purchase (its transaction id and a jar) and a reason. People accept or skip them in the app.
If you know which purchase a receipt belongs to, pass transaction_id to add_receipt or call link_receipt.`;

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}

function buildServer(db: DB) {
  const server = new McpServer({ name: 'budgetier', version: '0.1.0' }, { instructions: INSTRUCTIONS });

  server.registerTool(
    'list_categories',
    {
      title: 'List budget categories',
      description: 'Lists the spending categories (jars) in the budget, grouped. Use these exact names when suggesting categories.',
      annotations: { readOnlyHint: true },
    },
    async () => {
      const groups = await read(() => api.getCategoryGroups());
      return text(
        groups
          .filter((g) => !g.hidden && !g.is_income)
          .map((g) => ({ group: g.name, categories: (g.categories ?? []).filter((c) => !c.hidden).map((c) => c.name) })),
      );
    },
  );

  server.registerTool(
    'add_receipt',
    {
      title: 'Add a purchase receipt',
      description:
        'Adds one purchase receipt so it can be matched to its bank or card charge. Amounts are in US dollars. ' +
        'Returns whether a matching charge was found.',
      inputSchema: {
        merchant: z.string().min(1).describe('Store name as a person would say it, e.g. "Target" or "Uber Eats"'),
        total: z.number().positive().describe('Total charged for this order, including tax and shipping, in dollars'),
        order_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Date of the order, YYYY-MM-DD'),
        order_number: z.string().optional(),
        items: z
          .array(
            z.object({
              name: z.string().min(1),
              price: z.number().nonnegative().describe('Price for this line (unit price × quantity), before tax, in dollars'),
              quantity: z.number().int().positive().optional(),
              category: z.string().optional().describe('Suggested category, using an exact name from list_categories'),
            }),
          )
          .optional()
          .describe('Line items. Leave out if the email only shows a total'),
        inbox_owner: z.string().email().optional().describe('Email address of the inbox the receipt came from'),
        source_ref: z.string().optional().describe('A stable ID for this receipt, such as the email message ID'),
        currency: z.string().length(3).optional().describe('Defaults to USD; other currencies are rejected for now'),
        note: z.string().optional().describe('Anything a person should know, e.g. "partial shipment 1 of 2"'),
        transaction_id: z
          .string()
          .optional()
          .describe('The purchase this receipt is for, from get_transactions, if you know it. Its amount must match the total (or be up to 30% higher, for a tip).'),
      },
    },
    async (args) => {
      try {
        const { receipt, duplicate, unknownCategories, linkError } = await addReceipt(db, {
          merchant: args.merchant,
          total: args.total,
          orderDate: args.order_date,
          orderNumber: args.order_number,
          items: args.items,
          inboxOwner: args.inbox_owner,
          sourceRef: args.source_ref,
          currency: args.currency,
          note: args.note,
          transactionId: args.transaction_id,
        });
        return text({
          receipt_id: receipt.id,
          duplicate,
          match: receipt.status,
          linked_transaction_id: receipt.transactionId,
          link_error: linkError,
          candidates: receipt.candidates.map((c) => ({ date: c.date, amount: c.amount / 100, payee: c.payeeName, account: c.accountName })),
          unknown_categories: unknownCategories,
          hint:
            unknownCategories.length > 0
              ? 'Some suggested categories do not exist. Call list_categories and use exact names next time.'
              : undefined,
        });
      } catch (err) {
        if (err instanceof ReceiptError) return { ...text(`Not added: ${err.message}`), isError: true };
        throw err;
      }
    },
  );

  server.registerTool(
    'list_receipts',
    {
      title: 'List recent receipts',
      description: 'Lists receipts already added, newest first, with their match status. Use it to avoid duplicates or report progress.',
      inputSchema: {
        status: z.enum(['unmatched', 'matched', 'review', 'applied', 'dismissed']).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ status, limit }) => {
      const rows = (
        status
          ? db.prepare('SELECT * FROM receipts WHERE status = ? ORDER BY order_date DESC LIMIT ?').all(status, limit ?? 25)
          : db.prepare('SELECT * FROM receipts ORDER BY order_date DESC LIMIT ?').all(limit ?? 25)
      ) as ReceiptRow[];
      return text(
        rows.map(view).map((r) => ({
          receipt_id: r.id,
          merchant: r.merchant,
          order_date: r.orderDate,
          total: r.totalCents / 100,
          status: r.status,
          transaction: r.transaction
            ? { transaction_id: r.transaction.transactionId, date: r.transaction.date, payee: r.transaction.payeeName, amount: r.transaction.amount / 100 }
            : null,
        })),
      );
    },
  );

  const thisMonth = () => new Date().toISOString().slice(0, 7);
  const dollars = (c: number) => Math.round(c) / 100;
  const reason = z.string().min(10).describe('Why, in plain words with the numbers behind it. A person reads this before accepting.');
  const proposed = async (s: Suggestion, why: string) => {
    try {
      const { row, duplicate } = await addSuggestion(db, s, why);
      return text({ suggestion_id: row.id, summary: row.summary, duplicate, status: 'waiting for a person to accept in the app' });
    } catch (err) {
      if (err instanceof AdminError || err instanceof TargetError) return { ...text(`Not suggested: ${err.message}`), isError: true };
      throw err;
    }
  };
  const toTarget = (t: { kind: string; amount?: number; by_month?: string }): Target | null => {
    if (t.kind === 'none') return null;
    const amount = Math.round((t.amount ?? 0) * 100);
    if (t.kind === 'by') return { kind: 'by', amount, month: t.by_month ?? '' };
    return { kind: t.kind as 'monthly' | 'upto', amount };
  };
  const targetSchema = z
    .object({
      kind: z.enum(['monthly', 'upto', 'by', 'none']).describe('monthly: put this in every month. upto: top the jar back up to this. by: save this total by by_month. none: remove the target.'),
      amount: z.number().positive().optional().describe('Dollars'),
      by_month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('YYYY-MM, only for kind "by"'),
    })
    .describe('A jar target, stored in Actual as a #template line');

  server.registerTool(
    'get_jars',
    {
      title: 'Jars and their targets',
      description: 'Every jar (category) and group with ids, hidden flag, current target, and this month’s amount put in, spent and left, in dollars.',
      inputSchema: { month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('YYYY-MM, defaults to this month') },
      annotations: { readOnlyHint: true },
    },
    async ({ month }) => {
      const groups = await read(() => overview(month ?? thisMonth()));
      return text(
        groups.map((g) => ({
          group_id: g.id,
          group: g.name,
          hidden: g.hidden,
          jars: g.jars.map((j) => ({
            category_id: j.id,
            name: j.name,
            hidden: j.hidden,
            target: j.targetText,
            target_editable: j.targetEditable,
            put_in: dollars(j.budgeted),
            spent: dollars(-j.spent),
            left: dollars(j.balance),
            target_this_month: j.targetThisMonth == null ? null : dollars(j.targetThisMonth),
          })),
        })),
      );
    },
  );

  server.registerTool(
    'get_spending',
    {
      title: 'Spending per jar per month',
      description: 'How much was spent from each jar in each month, the monthly average, and the payees behind it. Split purchases count toward each jar they were split into.',
      inputSchema: {
        months: z.number().int().min(1).max(24).optional().describe('How many months back, ending at end_month. Default 6.'),
        end_month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('YYYY-MM, defaults to last month (the latest complete one)'),
        category_id: z.string().optional(),
        top_payees: z.number().int().min(1).max(20).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ months, end_month, category_id, top_payees }) => {
      const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
      const r = await read(() => spending({ endMonth: end_month ?? lastMonth, months: months ?? 6, categoryId: category_id, topPayees: top_payees }));
      const current = thisMonth();
      return text({
        months: r.months,
        note: r.months.includes(current) ? `${current} is still in progress, so its figures are partial; leave it out of averages.` : undefined,
        jars: r.jars.map((j) => ({
          category_id: j.id,
          name: j.name,
          spent_per_month: j.perMonth.map(dollars),
          monthly_average: dollars(j.average),
          top_payees: j.topPayees.map((p) => ({ payee: p.name, total: dollars(p.total), purchases: p.count })),
        })),
      });
    },
  );

  server.registerTool(
    'get_transactions',
    {
      title: 'Purchases and income',
      description: 'Transactions on budget accounts between two dates, newest first, optionally only one jar or payees containing some text.',
      inputSchema: {
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        category_id: z.string().optional(),
        payee_contains: z.string().optional(),
        uncategorized_only: z.boolean().optional().describe('Only purchases not yet in a jar (no transfers or split purchases)'),
        limit: z.number().int().min(1).max(500).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ from, to, category_id, payee_contains, uncategorized_only, limit }) => {
      const q = payee_contains?.toLowerCase();
      const list = await read(() => listTransactions(from, to));
      return text(
        list
          .filter((t) => (!category_id || t.categoryId === category_id) && (!q || t.payeeName.toLowerCase().includes(q)))
          .filter((t) => !uncategorized_only || (!t.categoryId && !t.isSplit && !t.isTransfer))
          .slice(0, limit ?? 100)
          .map((t) => ({
            transaction_id: t.id,
            date: t.date,
            payee: t.payeeName,
            amount: dollars(t.amount),
            jar: t.categoryName,
            category_id: t.categoryId,
            account: t.accountName,
            notes: t.notes || undefined,
          })),
      );
    },
  );

  server.registerTool(
    'suggest_target',
    {
      title: 'Suggest a jar target',
      description: 'Proposes a new or changed target for a jar. A person accepts or dismisses it in the app.',
      inputSchema: { category_id: z.string(), target: targetSchema, reason },
    },
    async ({ category_id, target, reason: why }) => {
      try {
        return await proposed({ kind: 'set_target', categoryId: category_id, target: toTarget(target) }, why);
      } catch (err) {
        return { ...text(`Not suggested: ${(err as Error).message}`), isError: true };
      }
    },
  );

  server.registerTool(
    'suggest_new_jar',
    {
      title: 'Suggest a new jar',
      description: 'Proposes a new jar in an existing group (group_id) or a new group (new_group_name), optionally with a target.',
      inputSchema: {
        name: z.string().min(1).max(60),
        group_id: z.string().optional(),
        new_group_name: z.string().max(60).optional(),
        target: targetSchema.optional(),
        reason,
      },
    },
    async ({ name, group_id, new_group_name, target, reason: why }) =>
      proposed({ kind: 'create_jar', name, groupId: group_id, newGroupName: new_group_name, target: target ? toTarget(target) : null }, why),
  );

  server.registerTool(
    'suggest_jar_change',
    {
      title: 'Suggest changing a jar',
      description:
        'Proposes renaming, moving to another group, hiding, showing, or deleting a jar. Deleting needs move_to_category_id: the jar that receives its purchases and money.',
      inputSchema: {
        category_id: z.string(),
        action: z.enum(['rename', 'move', 'hide', 'show', 'delete']),
        name: z.string().max(60).optional().describe('For rename'),
        group_id: z.string().optional().describe('For move'),
        move_to_category_id: z.string().optional().describe('For delete'),
        reason,
      },
    },
    async ({ category_id, action, name, group_id, move_to_category_id, reason: why }) => {
      const s: Suggestion =
        action === 'rename'
          ? { kind: 'rename_jar', categoryId: category_id, name: name ?? '' }
          : action === 'move'
            ? { kind: 'move_jar', categoryId: category_id, groupId: group_id ?? '' }
            : action === 'delete'
              ? { kind: 'delete_jar', categoryId: category_id, moveToCategoryId: move_to_category_id ?? '' }
              : { kind: 'hide_jar', categoryId: category_id, hidden: action === 'hide' };
      return proposed(s, why);
    },
  );

  server.registerTool(
    'suggest_group_change',
    {
      title: 'Suggest changing groups',
      description: 'Proposes creating, renaming or deleting a group. Deleting a group with jars needs move_to_category_id outside it.',
      inputSchema: {
        action: z.enum(['create', 'rename', 'delete']),
        group_id: z.string().optional(),
        name: z.string().max(60).optional(),
        move_to_category_id: z.string().optional(),
        reason,
      },
    },
    async ({ action, group_id, name, move_to_category_id, reason: why }) => {
      const s: Suggestion =
        action === 'create'
          ? { kind: 'create_group', name: name ?? '' }
          : action === 'rename'
            ? { kind: 'rename_group', groupId: group_id ?? '', name: name ?? '' }
            : { kind: 'delete_group', groupId: group_id ?? '', moveToCategoryId: move_to_category_id };
      return proposed(s, why);
    },
  );

  server.registerTool(
    'list_suggestions',
    {
      title: 'Suggestions already made',
      description: 'Your earlier suggestions and what happened to them (open, accepted, dismissed). Check before suggesting again.',
      inputSchema: { status: z.enum(['open', 'accepted', 'dismissed']).optional(), limit: z.number().int().min(1).max(100).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ status, limit }) =>
      text(
        (await listSuggestions(db, status, limit ?? 30)).map((x) => ({
          suggestion_id: x.id,
          summary: x.summary,
          reason: x.reason,
          status: x.status,
          created_at: x.createdAt,
          decided_at: x.decidedAt,
          transaction_id: 'transactionId' in x.payload ? x.payload.transactionId : undefined,
          category_id: 'categoryId' in x.payload ? x.payload.categoryId : undefined,
        })),
      ),
  );

  server.registerTool(
    'dismiss_suggestions',
    {
      title: 'Retract suggestions',
      description:
        'Dismisses your own open suggestions that have become wrong or stale, by suggestion_id from list_suggestions. Dismissing writes nothing to the budget; it only stops the suggestion waiting for a decision. Problems are reported per id.',
      inputSchema: { ids: z.array(z.string()).min(1).max(200) },
      annotations: { readOnlyHint: false },
    },
    async ({ ids }) => {
      const results: { suggestion_id: string; ok: boolean; error?: string }[] = [];
      for (const id of ids) {
        try {
          dismissSuggestion(db, id, 'agent');
          results.push({ suggestion_id: id, ok: true });
        } catch (err) {
          if (!(err instanceof AdminError)) throw err;
          results.push({ suggestion_id: id, ok: false, error: err.message });
        }
      }
      return text({ dismissed: results.filter((r) => r.ok).length, results });
    },
  );

  server.registerTool(
    'suggest_categories',
    {
      title: 'Suggest jars for many purchases',
      description:
        'Suggests a jar for each of up to 200 purchases (by transaction_id from get_transactions). Each one waits for a person to accept it in the app. Problems are reported per purchase.',
      inputSchema: {
        items: z
          .array(
            z.object({
              transaction_id: z.string(),
              category_id: z.string().optional().describe('Jar id from get_jars'),
              category_name: z.string().optional().describe('Or the exact jar name'),
              reason: z.string().optional().describe('Why this one, if it differs from the batch reason'),
            }),
          )
          .min(1)
          .max(200),
        reason: z.string().min(10).describe('Why, for the batch as a whole, e.g. "these payees have always been filed this way"'),
      },
    },
    async ({ items, reason: why }) => {
      try {
        const r = await addCategorizeBatch(
          db,
          items.map((i) => ({ transactionId: i.transaction_id, categoryId: i.category_id, categoryName: i.category_name, reason: i.reason })),
          why,
        );
        return text({ batch_id: r.batchId, suggested: r.added.length, skipped: r.skipped, added: r.added, status: 'waiting for a person to accept in the app' });
      } catch (err) {
        if (err instanceof AdminError) return { ...text(`Not suggested: ${err.message}`), isError: true };
        throw err;
      }
    },
  );

  server.registerTool(
    'link_receipt',
    {
      title: 'Link a receipt to its purchase',
      description:
        'Links a receipt (from list_receipts) to the purchase it belongs to (from get_transactions). The purchase amount must match the receipt total, or be up to 30% higher for a tip. Nothing is filed until a person confirms.',
      inputSchema: { receipt_id: z.string(), transaction_id: z.string() },
    },
    async ({ receipt_id, transaction_id }) => {
      try {
        const r = await linkReceipt(db, receipt_id, transaction_id, 'agent');
        return text({ receipt_id: r.id, status: r.status, linked_transaction_id: r.transactionId });
      } catch (err) {
        if (err instanceof ReceiptError) return { ...text(`Not linked: ${err.message}`), isError: true };
        throw err;
      }
    },
  );

  return server;
}

/**
 * Streamable HTTP MCP endpoint at /mcp, protected by a bearer token.
 * Stateless: each request gets a fresh server, which is plenty for one agent.
 */
export function registerMcp(app: FastifyInstance, config: Config, db: DB) {
  app.post('/mcp', async (req, reply) => {
    if (!bearerMatches(req.headers.authorization, config.mcpToken)) {
      return reply.code(401).send({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized' }, id: null });
    }
    const server = buildServer(db);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });

  const notAllowed = async (_req: unknown, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) =>
    reply.code(405).send({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);
}
