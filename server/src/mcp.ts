import type { FastifyInstance } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { api, read } from './actual.js';
import type { Config } from './config.js';
import { bearerMatches } from './crypto.js';
import type { DB, ReceiptRow } from './db.js';
import { addReceipt, ReceiptError, view } from './receipts/store.js';

const INSTRUCTIONS = `Budgetier keeps a household budget in Actual Budget.
Use add_receipt for each purchase receipt you find in email. Send one call per order (or per charge, if a store charged
several times). Include every line item you can see, with its price, and suggest a category for each item using the
exact names from list_categories. Use source_ref (for example the email's message ID) so resending is harmless.
The app matches each receipt to the bank charge and a person confirms the split; you never change the budget directly.
Skip newsletters, shipping updates without prices, and refunds for now.`;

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
      },
    },
    async (args) => {
      try {
        const { receipt, duplicate, unknownCategories } = await addReceipt(db, {
          merchant: args.merchant,
          total: args.total,
          orderDate: args.order_date,
          orderNumber: args.order_number,
          items: args.items,
          inboxOwner: args.inbox_owner,
          sourceRef: args.source_ref,
          currency: args.currency,
          note: args.note,
        });
        return text({
          receipt_id: receipt.id,
          duplicate,
          match: receipt.status,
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
        })),
      );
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
