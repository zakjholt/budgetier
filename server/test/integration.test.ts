import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { api, disableSyncForTests } from '../src/actual.js';
import { buildApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import { sign } from '../src/crypto.js';
import { openDb, type DB } from '../src/db.js';

/**
 * Runs the real server against a throwaway local Actual budget: an agent adds a
 * receipt over MCP, it is matched to the bank charge, and a person applies the split.
 */
const MCP_TOKEN = 'x'.repeat(40);
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

let tmp: string;
let app: FastifyInstance;
let db: DB;
let visa: string;
let usualMonths = 0;
const config: Config = {
  publicUrl: 'http://localhost',
  port: 0,
  dataDir: '',
  sessionSecret: 'test-secret',
  mcpToken: MCP_TOKEN,
  allowedEmails: ['you@gmail.com'],
  google: { clientId: 'x', clientSecret: 'x', redirectUri: 'http://localhost/cb' },
  actual: { serverUrl: 'http://localhost', password: 'x', syncId: 'x', encryptionPassword: undefined },
  secureCookies: false,
};
const session = `bg_session=${sign({ email: 'you@gmail.com', name: 'You', exp: Date.now() + 60_000 }, 'test-secret')}`;

async function mcp(method: string, params: object = {}, token = MCP_TOKEN) {
  const res = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    payload: { jsonrpc: '2.0', id: 1, method, params },
  });
  return { status: res.statusCode, body: res.json() };
}

async function callTool(name: string, args: object) {
  const { body } = await mcp('tools/call', { name, arguments: args });
  return JSON.parse(body.result.content[0].text);
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetier-'));
  fs.mkdirSync(path.join(tmp, 'actual'));
  disableSyncForTests();
  await api.init({ dataDir: path.join(tmp, 'actual') });
  await api.runImport('Test budget', async () => {
    visa = await api.createAccount({ name: 'Visa', offbudget: false } as never, 0);
    const group = await api.createCategoryGroup({ name: 'Everyday' } as never);
    for (const name of ['Household', 'Holiday gifts', 'Groceries']) {
      await api.createCategory({ name, group_id: group } as never);
    }
    await api.addTransactions(visa, [
      { date: day(-1), amount: -6299, payee_name: 'AMZN Mktp US' },
      { date: day(0), amount: -4718, payee_name: "Trader Joe's" },
      { date: day(0), amount: -10000, payee_name: 'Costco' },
    ]);
  });
  // Money to budget, and three earlier months of Groceries budgets for "usual".
  const income = ((await api.getCategories()) as { id: string; is_income?: boolean }[]).find((c) => c.is_income)!.id;
  await api.addTransactions(visa, [{ date: day(0), amount: 500000, payee_name: 'Payroll', category: income }]);
  const months = (await api.getBudgetMonths()).sort();
  const thisMonth = day(0).slice(0, 7);
  const prev = months.filter((m) => m < thisMonth).slice(-3);
  const groceries = ((await api.getCategories()) as { id: string; name: string }[]).find((c) => c.name === 'Groceries')!.id;
  const amounts = [40000, 41000, 43200];
  for (const [i, m] of prev.entries()) await api.setBudgetAmount(m, groceries, amounts[i]);
  usualMonths = prev.length;
  db = openDb(path.join(tmp, 'app'));
  app = await buildApp({ ...config, dataDir: path.join(tmp, 'app') }, db, { logger: false });
}, 60_000);

afterAll(async () => {
  await app?.close();
  await api.shutdown();
  db?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('MCP endpoint', () => {
  it('rejects a missing or wrong token', async () => {
    expect((await mcp('tools/list', {}, 'wrong-token')).status).toBe(401);
  });

  it('lists its tools', async () => {
    const { body } = await mcp('tools/list');
    expect(body.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(['add_receipt', 'list_categories', 'list_receipts']);
  });

  it('lists categories by name', async () => {
    expect(await callTool('list_categories', {})).toEqual([
      { group: 'Everyday', categories: expect.arrayContaining(['Household', 'Holiday gifts', 'Groceries']) },
    ]);
  });

  it('adds a receipt and finds its charge', async () => {
    const result = await callTool('add_receipt', {
      merchant: 'Amazon',
      total: 62.99,
      order_date: day(-2),
      order_number: '112-4839201-5512',
      inbox_owner: 'you@gmail.com',
      source_ref: 'gmail:abc123',
      items: [
        { name: 'USB-C cable, 2-pack', price: 12.99, category: 'Household' },
        { name: 'Wooden puzzle', price: 18.49, category: 'Holiday gifts' },
        { name: 'Dish soap, 2 bottles', price: 26.38, quantity: 2, category: 'household' },
        { name: 'Mystery item', price: 0, category: 'Not a real jar' },
      ],
    });
    expect(result.match).toBe('matched');
    expect(result.candidates[0]).toMatchObject({ amount: -62.99, payee: 'AMZN Mktp US' });
    expect(result.unknown_categories).toEqual(['Not a real jar']);
  });

  it('treats a resent receipt as a duplicate', async () => {
    const result = await callTool('add_receipt', { merchant: 'Amazon', total: 62.99, order_date: day(-2), source_ref: 'gmail:abc123' });
    expect(result.duplicate).toBe(true);
  });

  it('refuses bad input without throwing', async () => {
    const { body } = await mcp('tools/call', { name: 'add_receipt', arguments: { merchant: 'X', total: 5, order_date: '2026-1-1' } });
    expect(body.result?.isError ?? !!body.error).toBe(true);
  });
});

describe('web API', () => {
  it('needs a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/receipts' })).statusCode).toBe(401);
  });

  it('shows the month', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/months/${day(0).slice(0, 7)}`, headers: { cookie: session } });
    expect(res.statusCode).toBe(200);
    expect(res.json().groups[0].categories.map((c: { name: string }) => c.name)).toContain('Household');
  });

  it('flags uncategorized spending', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/transactions?days=7', headers: { cookie: session } });
    const tj = res.json().find((t: { payeeName: string }) => t.payeeName === "Trader Joe's");
    expect(tj.needsCategory).toBe(true);
  });

  it('applies a receipt as a split', async () => {
    const [receipt] = (await app.inject({ method: 'GET', url: '/api/receipts', headers: { cookie: session } })).json();
    const categories = (await api.getCategories()) as { id: string; name: string }[];
    const idOf = (n: string) => categories.find((c) => c.name === n)!.id;
    const itemCategories = receipt.items.map((i: { suggestedCategoryId: string | null }) => i.suggestedCategoryId ?? idOf('Household'));

    const res = await app.inject({
      method: 'POST',
      url: `/api/receipts/${receipt.id}/apply`,
      headers: { cookie: session },
      payload: { transactionId: receipt.candidates[0].transactionId, itemCategories },
    });
    expect(res.statusCode).toBe(200);

    const txns = await api.getTransactions(visa, day(-5), day(1));
    const parent = txns.find((t) => t.amount === -6299)!;
    expect(parent.is_parent).toBe(true);
    expect(parent.notes).toContain('Receipt: Amazon #112-4839201-5512');
    const parts = parent.subtransactions!.map((s) => ({ cat: categories.find((c) => c.id === s.category)!.name, amount: s.amount }));
    expect(parts).toEqual(
      expect.arrayContaining([
        { cat: 'Household', amount: -4286 },
        { cat: 'Holiday gifts', amount: -2013 },
      ]),
    );
    expect(parts.reduce((a, p) => a + p.amount, 0)).toBe(-6299);
  });

  it('sets, clears and refuses bad categories', async () => {
    const categories = (await api.getCategories()) as { id: string; name: string }[];
    const groceries = categories.find((c) => c.name === 'Groceries')!.id;
    const tj = (await api.getTransactions(visa, day(-5), day(1))).find((t) => t.amount === -4718)!;
    const patch = (categoryId: unknown) =>
      app.inject({ method: 'PATCH', url: `/api/transactions/${tj.id}`, headers: { cookie: session }, payload: { categoryId } });
    expect((await patch(groceries)).statusCode).toBe(200);
    expect((await api.getTransactions(visa, day(-5), day(1))).find((t) => t.id === tj.id)!.category).toBe(groceries);
    expect((await patch(null)).statusCode).toBe(200);
    expect((await api.getTransactions(visa, day(-5), day(1))).find((t) => t.id === tj.id)!.category ?? null).toBeNull();
    expect((await patch('nope')).statusCode).toBe(400);
  });

  it('splits a transaction only when the parts add up', async () => {
    const categories = (await api.getCategories()) as { id: string; name: string }[];
    const idOf = (n: string) => categories.find((c) => c.name === n)!.id;
    const costco = (await api.getTransactions(visa, day(-5), day(1))).find((t) => t.amount === -10000)!;
    const split = (parts: object[]) =>
      app.inject({ method: 'POST', url: `/api/transactions/${costco.id}/split`, headers: { cookie: session }, payload: { parts } });

    const bad = await split([{ categoryId: idOf('Groceries'), amount: -6000 }, { categoryId: idOf('Household'), amount: -3000 }]);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('parts_dont_add_up');
    expect((await split([{ categoryId: idOf('Groceries'), amount: -10000 }])).statusCode).toBe(400);

    const ok = await split([
      { categoryId: idOf('Groceries'), amount: -6500, notes: 'Food' },
      { categoryId: idOf('Household'), amount: -3500 },
    ]);
    expect(ok.statusCode).toBe(200);
    const parent = (await api.getTransactions(visa, day(-5), day(1))).find((t) => t.id === costco.id)!;
    expect(parent.is_parent).toBe(true);
    expect(parent.subtransactions!.map((p) => [p.category, p.amount])).toEqual(
      expect.arrayContaining([
        [idOf('Groceries'), -6500],
        [idOf('Household'), -3500],
      ]),
    );
    expect((await split([{ categoryId: idOf('Groceries'), amount: -5000 }, { categoryId: idOf('Household'), amount: -5000 }])).statusCode).toBe(409);
  });

  it('reports the usual amount and what carried over', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/months/${day(0).slice(0, 7)}`, headers: { cookie: session } });
    const cat = res.json().groups.flatMap((g: { categories: object[] }) => g.categories).find((c: { name: string }) => c.name === 'Groceries');
    expect(cat).toHaveProperty('carried');
    if (usualMonths === 3) expect(cat.usual).toBe(41500); // (400 + 410 + 432) / 3 = 414 -> nearest $5
    else expect(cat.usual === null || typeof cat.usual === 'number').toBe(true);
  });

  it('adds and moves money between jars, never past what is waiting', async () => {
    const month = day(0).slice(0, 7);
    const categories = (await api.getCategories()) as { id: string; name: string }[];
    const idOf = (n: string) => categories.find((c) => c.name === n)!.id;
    const post = (changes: object[]) =>
      app.inject({ method: 'POST', url: `/api/months/${month}/budget`, headers: { cookie: session }, payload: { changes } });
    const budgetOf = async (n: string) =>
      ((await api.getBudgetMonth(month)).categoryGroups as { categories?: { id: string; budgeted: number }[] }[])
        .flatMap((g) => g.categories ?? [])
        .find((c) => c.id === idOf(n))!.budgeted;
    const waitingBefore = (await api.getBudgetMonth(month)).toBudget;

    const add = await post([{ categoryId: idOf('Household'), add: 20000 }]);
    expect(add.statusCode).toBe(200);
    expect(await budgetOf('Household')).toBe(20000);
    expect(add.json().toBudget).toBe(waitingBefore - 20000);

    const move = await post([
      { categoryId: idOf('Household'), add: -5000 },
      { categoryId: idOf('Holiday gifts'), add: 5000 },
    ]);
    expect(move.statusCode).toBe(200);
    expect(await budgetOf('Household')).toBe(15000);
    expect(await budgetOf('Holiday gifts')).toBe(5000);
    expect(move.json().toBudget).toBe(waitingBefore - 20000);

    const tooMuch = await post([{ categoryId: idOf('Household'), add: waitingBefore }]);
    expect(tooMuch.statusCode).toBe(400);
    expect(tooMuch.json().error).toBe('not_enough_waiting');
  });

  it("lists a jar's purchases including split lines", async () => {
    const month = day(0).slice(0, 7);
    const categories = (await api.getCategories()) as { id: string; name: string }[];
    const res = await app.inject({
      method: 'GET',
      url: `/api/months/${month}/categories/${categories.find((c) => c.name === 'Holiday gifts')!.id}/transactions`,
      headers: { cookie: session },
    });
    expect(res.statusCode).toBe(200);
    const list = res.json();
    expect(list.some((t: { partOfSplit: boolean; amount: number }) => t.partOfSplit && t.amount === -2013)).toBe(true);
  });
});
