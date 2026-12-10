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
    expect(body.result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
      'add_receipt', 'dismiss_suggestions', 'get_jars', 'get_spending', 'get_transactions', 'link_receipt', 'list_categories', 'list_receipts', 'list_suggestions',
      'suggest_categories', 'suggest_group_change', 'suggest_jar_change', 'suggest_new_jar', 'suggest_target',
    ]);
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

describe('managing jars and agent suggestions', () => {
  const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie: session }, ...(payload ? { payload } : {}) });
  const month = () => day(0).slice(0, 7);
  const jarByName = async (name: string) => {
    const groups = (await req('GET', `/api/manage?month=${month()}`)).json() as { id: string; name: string; jars: { id: string; name: string; targetText: string; targetThisMonth: number | null; groupId: string }[] }[];
    return groups.flatMap((g) => g.jars).find((j) => j.name === name);
  };

  it('creates groups and jars with targets that Actual understands', async () => {
    const g = await req('POST', '/api/groups', { name: 'Pets & Home' });
    expect(g.statusCode).toBe(200);
    const created = await req('POST', '/api/jars', { name: 'Pets', groupId: g.json().id, target: { kind: 'monthly', amount: 7000 } });
    expect(created.statusCode).toBe(200);
    const pets = await jarByName('Pets');
    expect(pets).toMatchObject({ targetText: '$70 a month', targetThisMonth: 7000 });
    expect((await api.getNote(created.json().id))?.note).toBe('#template 70');
    expect((await req('POST', '/api/jars', { name: 'pets', groupId: g.json().id })).statusCode).toBe(409);
  });

  it('renames, moves, retargets and keeps other note text', async () => {
    const pets = (await jarByName('Pets'))!;
    await api.updateNote(pets.id, 'Food, vet and toys\n#template 70');
    const everyday = ((await req('GET', `/api/manage?month=${month()}`)).json() as { id: string; name: string }[]).find((g) => g.name === 'Everyday')!;
    const r = await req('PATCH', `/api/jars/${pets.id}`, { name: 'Pet care', groupId: everyday.id, target: { kind: 'upto', amount: 15000 } });
    expect(r.statusCode).toBe(200);
    const after = (await jarByName('Pet care'))!;
    expect(after).toMatchObject({ groupId: everyday.id, targetText: 'Refill up to $150' });
    expect((await api.getNote(pets.id))?.note).toBe('Food, vet and toys\n#template up to 150');
    expect((await req('PATCH', `/api/jars/${pets.id}`, { target: { kind: 'by', amount: 100 } })).statusCode).toBe(400);
  });

  it('leaves custom templates alone', async () => {
    const pets = (await jarByName('Pet care'))!;
    await api.updateNote(pets.id, '#template 50\n#template schedule Vet visit');
    expect((await jarByName('Pet care'))!.targetText).toBe('Custom template in Actual');
    const r = await req('PATCH', `/api/jars/${pets.id}`, { target: { kind: 'monthly', amount: 5000 } });
    expect(r.statusCode).toBe(409);
    await api.updateNote(pets.id, '');
  });

  it('turns agent suggestions into changes only when accepted', async () => {
    const groceries = (await jarByName('Groceries'))!;
    const s1 = await callTool('suggest_target', {
      category_id: groceries.id,
      target: { kind: 'monthly', amount: 650 },
      reason: 'Spent $612, $640 and $674 over the last three months.',
    });
    expect(s1.summary).toBe('Groceries: $650 a month');
    expect((await api.getNote(groceries.id))?.note ?? '').not.toContain('#template');

    const again = await callTool('suggest_target', { category_id: groceries.id, target: { kind: 'monthly', amount: 650 }, reason: 'Same idea, asked twice by mistake.' });
    expect(again.duplicate).toBe(true);

    const s2 = await callTool('suggest_new_jar', {
      name: 'Subscriptions',
      new_group_name: 'Monthly',
      target: { kind: 'monthly', amount: 45 },
      reason: 'Spotify, iCloud and Netflix add up to about $45 a month.',
    });
    const short = await mcp('tools/call', { name: 'suggest_target', arguments: { category_id: groceries.id, target: { kind: 'monthly', amount: 1 }, reason: 'no' } });
    expect(short.body.result?.isError ?? !!short.body.error).toBe(true);

    const open = (await req('GET', '/api/suggestions?status=open')).json() as { id: string; currentTarget?: string; proposedTarget?: string }[];
    expect(open).toHaveLength(2);
    const first = open.find((o) => o.id === s1.suggestion_id)!;
    expect(first).toMatchObject({ currentTarget: 'No target', proposedTarget: '$650 a month' });

    // Accept the first with a person's tweak, dismiss the second.
    const acc = await req('POST', `/api/suggestions/${s1.suggestion_id}/accept`, { override: { target: { kind: 'monthly', amount: 62500 } } });
    expect(acc.statusCode).toBe(200);
    expect((await api.getNote(groceries.id))?.note).toBe('#template 625');
    expect((await req('POST', `/api/suggestions/${s2.suggestion_id}/dismiss`)).statusCode).toBe(200);
    expect(await jarByName('Subscriptions')).toBeUndefined();
    expect((await req('POST', `/api/suggestions/${s1.suggestion_id}/accept`)).statusCode).toBe(409);

    const history = await callTool('list_suggestions', {});
    expect(history.map((h: { status: string }) => h.status).sort()).toEqual(['accepted', 'dismissed']);
  });

  it('creates a jar in a new group from a suggestion', async () => {
    const s = await callTool('suggest_new_jar', {
      name: 'Streaming',
      new_group_name: 'Fun',
      target: { kind: 'monthly', amount: 30 },
      reason: 'Netflix and Spotify run about $30 a month and land in Household.',
    });
    expect((await req('POST', `/api/suggestions/${s.suggestion_id}/accept`)).statusCode).toBe(200);
    expect(await jarByName('Streaming')).toMatchObject({ targetText: '$30 a month' });
  });

  it('deletes a jar by moving its purchases and money', async () => {
    const pet = (await jarByName('Pet care'))!;
    const household = (await jarByName('Household'))!;
    await api.addTransactions(visa, [{ date: day(0), amount: -2500, payee_name: 'Chewy', category: pet.id }]);
    const usage = (await req('GET', `/api/jars/${pet.id}/usage?month=${month()}`)).json();
    expect(usage.purchases).toBe(1);
    expect((await req('DELETE', `/api/jars/${pet.id}`, {})).statusCode).toBe(400);
    expect((await req('DELETE', `/api/jars/${pet.id}`, { moveTo: household.id })).statusCode).toBe(200);
    expect(await jarByName('Pet care')).toBeUndefined();
    const chewy = (await api.getTransactions(visa, day(-1), day(1))).find((t) => t.amount === -2500 && t.category === household.id);
    expect(chewy).toBeTruthy();
  });

  it('gives agents spending by jar and payee', async () => {
    const r = await callTool('get_spending', { months: 2, end_month: day(0).slice(0, 7) });
    expect(r.note).toContain('still in progress');
    const household = r.jars.find((j: { name: string }) => j.name === 'Household');
    expect(household.top_payees.map((p: { payee: string }) => p.payee)).toContain('Chewy');
    const jars = await callTool('get_jars', {});
    expect(jars.flatMap((g: { jars: { name: string }[] }) => g.jars).map((j: { name: string }) => j.name)).toContain('Groceries');
  });
});

describe('receipts linked to purchases', () => {
  const req = (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie: session }, ...(payload ? { payload } : {}) });
  const txnBy = async (payee: string) => (await api.getTransactions(visa, day(-10), day(1))).find((t) => (t as { imported_payee?: string }).imported_payee === payee || false);
  let target = '';
  let cafe = '';
  let shell = '';

  beforeAll(async () => {
    await api.addTransactions(visa, [
      { date: day(0), amount: -8815, payee_name: 'TARGET #1182', imported_payee: 'TARGET #1182' },
      { date: day(0), amount: -1450, payee_name: 'Blue Door Cafe', imported_payee: 'Blue Door Cafe' },
      { date: day(0), amount: -4102, payee_name: 'Shell', imported_payee: 'Shell' },
    ] as never);
    target = (await txnBy('TARGET #1182'))!.id;
    cafe = (await txnBy('Blue Door Cafe'))!.id;
    shell = (await txnBy('Shell'))!.id;
  });

  it('links a clear match automatically, and shows it on the purchase', async () => {
    const r = await callTool('add_receipt', { merchant: 'Target', total: 88.15, order_date: day(0), source_ref: 'gmail:target1' });
    expect(r.match).toBe('matched');
    expect(r.linked_transaction_id).toBe(target);
    const txns = (await req('GET', '/api/transactions?days=7')).json() as { id: string; receipt: { linked: boolean; merchant: string } | null }[];
    expect(txns.find((t) => t.id === target)!.receipt).toMatchObject({ linked: true, merchant: 'Target' });
  });

  it('keeps one receipt per purchase', async () => {
    const r = await callTool('add_receipt', { merchant: 'Target', total: 88.15, order_date: day(0), source_ref: 'gmail:target2', transaction_id: target });
    expect(r.link_error).toContain('already has a receipt');
    expect(r.linked_transaction_id).toBeNull();
  });

  it('lets a person unlink a wrong match, and never auto-links it again', async () => {
    const receipts = (await req('GET', '/api/receipts')).json() as { id: string; transactionId: string | null; merchant: string }[];
    const first = receipts.find((x) => x.transactionId === target)!;
    const un = await req('POST', `/api/receipts/${first.id}/unlink`);
    expect(un.statusCode).toBe(200);
    const after = (await req('GET', '/api/receipts')).json() as { id: string; transactionId: string | null; status: string }[];
    expect(after.find((x) => x.id === first.id)!.transactionId).not.toBe(target);
  });

  it('lets a person link any purchase, but an agent only a matching amount', async () => {
    const receipts = (await req('GET', '/api/receipts')).json() as { id: string; transactionId: string | null; merchant: string; status: string }[];
    const loose = receipts.find((x) => x.merchant === 'Target' && x.status !== 'applied' && x.transactionId !== target)!;
    const linkable = (await req('GET', `/api/receipts/${loose.id}/linkable`)).json() as { transactionId: string; exact: boolean }[];
    expect(linkable.length).toBeGreaterThan(0);

    const agent = await mcp('tools/call', { name: 'link_receipt', arguments: { receipt_id: loose.id, transaction_id: shell } });
    expect(agent.body.result.isError).toBe(true);
    const person = await req('POST', `/api/receipts/${loose.id}/link`, { transactionId: shell });
    expect(person.statusCode).toBe(200);
    expect(person.json()).toMatchObject({ transactionId: shell, linkSource: 'person', status: 'matched' });
  });

  it('applies a receipt to its linked purchase without naming it again', async () => {
    const receipts = (await req('GET', '/api/receipts')).json() as { id: string; transactionId: string | null }[];
    const linked = receipts.find((x) => x.transactionId === shell)!;
    const household = ((await api.getCategories()) as { id: string; name: string }[]).find((c) => c.name === 'Household')!.id;
    const res = await req('POST', `/api/receipts/${linked.id}/apply`, { categoryId: household });
    expect(res.statusCode).toBe(200);
    expect((await api.getTransactions(visa, day(-1), day(1))).find((t) => t.id === shell)!.category).toBe(household);
  });

  it('turns bulk agent suggestions into categories only when accepted', async () => {
    const cats = (await api.getCategories()) as { id: string; name: string }[];
    const r = await callTool('suggest_categories', {
      reason: 'These payees have always been filed this way.',
      items: [
        { transaction_id: cafe, category_name: 'Groceries' },
        { transaction_id: target, category_name: 'Household' },
        { transaction_id: 'nope', category_name: 'Household' },
        { transaction_id: cafe, category_name: 'Household' },
        { transaction_id: shell, category_name: 'Not a jar' },
      ],
    });
    expect(r.suggested).toBe(2);
    expect(r.skipped.map((s: { why: string }) => s.why)).toEqual(
      expect.arrayContaining(['No such purchase', 'listed twice in this batch', 'no jar called Not a jar']),
    );
    // Nothing changed yet, but Activity shows the suggestion.
    expect((await api.getTransactions(visa, day(-1), day(1))).find((t) => t.id === cafe)!.category ?? null).toBeNull();
    const txns = (await req('GET', '/api/transactions?days=7')).json() as { id: string; agentSuggestion: { categoryId: string } | null }[];
    expect(txns.find((t) => t.id === cafe)!.agentSuggestion?.categoryId).toBe(cats.find((c) => c.name === 'Groceries')!.id);

    // Someone files the Target purchase by hand before accepting: that one goes stale.
    await app.inject({ method: 'PATCH', url: `/api/transactions/${target}`, headers: { cookie: session }, payload: { categoryId: cats.find((c) => c.name === 'Holiday gifts')!.id } });

    const ids = r.added.map((a: { suggestion_id: string }) => a.suggestion_id);
    const acc = await req('POST', '/api/suggestions/accept-many', { ids });
    const results = acc.json().results as { ok: boolean; error?: string }[];
    expect(results.filter((x) => x.ok)).toHaveLength(1);
    expect(results.find((x) => !x.ok)!.error).toBe('Someone already filed this purchase');
    expect((await api.getTransactions(visa, day(-1), day(1))).find((t) => t.id === cafe)!.category).toBe(cats.find((c) => c.name === 'Groceries')!.id);
    const history = await callTool('list_suggestions', {});
    expect(history.some((h: { status: string }) => h.status === 'failed')).toBe(true);
  });

  it('replaces an older open suggestion for the same purchase', async () => {
    const tj = (await api.getTransactions(visa, day(-5), day(1))).find((t) => t.amount === -4718)!;
    await callTool('suggest_categories', { reason: 'Grocery store, first guess.', items: [{ transaction_id: tj.id, category_name: 'Household' }] });
    await callTool('suggest_categories', { reason: 'Grocery store, better guess.', items: [{ transaction_id: tj.id, category_name: 'Groceries' }] });
    const open = (await req('GET', '/api/suggestions?status=open')).json() as { kind: string; payload: { transactionId: string } }[];
    expect(open.filter((s) => s.kind === 'categorize' && s.payload.transactionId === tj.id)).toHaveLength(1);
  });

  it('lets the agent retract open suggestions and shows their transaction id', async () => {
    await api.addTransactions(visa, [{ date: day(0), amount: -2345, payee_name: 'Dismiss Test Cafe' }]);
    const txn = (await api.getTransactions(visa, day(-1), day(1))).find((t) => t.amount === -2345)!;
    const r = await callTool('suggest_categories', { reason: 'Cafe, always filed here.', items: [{ transaction_id: txn.id, category_name: 'Household' }] });
    const sid = r.added[0].suggestion_id as string;

    const open = await callTool('list_suggestions', { status: 'open' });
    const listed = open.find((o: { suggestion_id: string }) => o.suggestion_id === sid);
    expect(listed.transaction_id).toBe(txn.id);
    expect(listed.category_id).toBeTruthy();

    const out = await callTool('dismiss_suggestions', { ids: [sid, 'nope'] });
    expect(out.dismissed).toBe(1);
    expect(out.results).toEqual([
      { suggestion_id: sid, ok: true },
      { suggestion_id: 'nope', ok: false, error: 'No open suggestion with that id' },
    ]);
    expect((await callTool('list_suggestions', { status: 'open' })).some((o: { suggestion_id: string }) => o.suggestion_id === sid)).toBe(false);
    expect((await callTool('list_suggestions', { status: 'dismissed' })).some((o: { suggestion_id: string }) => o.suggestion_id === sid)).toBe(true);
    // Nothing was written to the budget.
    expect((await api.getTransactions(visa, day(-1), day(1))).find((t) => t.id === txn.id)!.category ?? null).toBeNull();
    // Already decided: reported, not thrown.
    expect((await callTool('dismiss_suggestions', { ids: [sid] })).dismissed).toBe(0);
  });

  it('gives agents transaction ids and an uncategorized filter', async () => {
    const list = await callTool('get_transactions', { from: day(-10), to: day(1), uncategorized_only: true });
    expect(list.every((t: { transaction_id: string; category_id: string | null }) => t.transaction_id && !t.category_id)).toBe(true);
  });

  it('reads split detail, edits transaction fields, deletes, syncs, and restores a hidden receipt', async () => {
    // 1. Inspect a split transaction (Amazon split from earlier)
    const txns = await api.getTransactions(visa, day(-5), day(1));
    const splitTxn = txns.find((t) => t.is_parent)!;
    const detail = await app.inject({ method: 'GET', url: `/api/transactions/${splitTxn.id}`, headers: { cookie: session } });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().isSplit).toBe(true);
    expect(detail.json().subtransactions.length).toBeGreaterThanOrEqual(2);

    // 2. Edit payee, amount, date, notes on a simple transaction, then delete a newly added one
    const added = await app.inject({
      method: 'POST',
      url: '/api/transactions',
      headers: { cookie: session },
      payload: { accountId: visa, date: day(0), amount: -1234, payeeName: 'Temp Coffee', notes: 'latte' },
    });
    expect(added.statusCode).toBe(200);
    const temp = (await api.getTransactions(visa, day(-1), day(1))).find((t) => t.amount === -1234)!;
    const edited = await app.inject({
      method: 'PATCH',
      url: `/api/transactions/${temp.id}`,
      headers: { cookie: session },
      payload: { payeeName: 'Corner Roasters', amount: -1550, notes: 'latte + scone' },
    });
    expect(edited.statusCode).toBe(200);
    const afterEdit = (await app.inject({ method: 'GET', url: `/api/transactions/${temp.id}`, headers: { cookie: session } })).json();
    expect(afterEdit).toMatchObject({ payeeName: 'Corner Roasters', amount: -1550, notes: 'latte + scone' });

    const del = await app.inject({ method: 'DELETE', url: `/api/transactions/${temp.id}`, headers: { cookie: session } });
    expect(del.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/transactions/${temp.id}`, headers: { cookie: session } })).statusCode).toBe(404);

    // 3. On-demand sync endpoint
    expect((await app.inject({ method: 'POST', url: '/api/sync', headers: { cookie: session } })).statusCode).toBe(200);

    // 4. Dismiss & restore a receipt
    const addedReceipt = await callTool('add_receipt', { merchant: 'Bookshop', total: 19.99, order_date: day(0), source_ref: 'gmail:book1' });
    const rid = addedReceipt.receipt_id;
    expect((await req('POST', `/api/receipts/${rid}/dismiss`)).statusCode).toBe(200);
    const hidden = (await req('GET', '/api/receipts')).json() as { id: string }[];
    expect(hidden.some((r) => r.id === rid)).toBe(false);
    const restored = await req('POST', `/api/receipts/${rid}/restore`);
    expect(restored.statusCode).toBe(200);
    const back = (await req('GET', '/api/receipts')).json() as { id: string }[];
    expect(back.some((r) => r.id === rid)).toBe(true);
  });

  it('serves index.html uncached and returns 404 for missing hashed assets', async () => {
    const webDir = path.join(tmp, 'web-dist');
    fs.mkdirSync(path.join(webDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><div id="root"></div>');
    fs.writeFileSync(path.join(webDir, 'assets', 'app-abc123.js'), 'console.log(1);');
    const staticApp = await buildApp({ ...config, dataDir: path.join(tmp, 'app') }, db, { webDist: webDir, logger: false });
    try {
      const rootRes = await staticApp.inject({ method: 'GET', url: '/' });
      expect(rootRes.statusCode).toBe(200);
      expect(rootRes.headers['cache-control']).toContain('no-store');

      const spaRes = await staticApp.inject({ method: 'GET', url: '/activity' });
      expect(spaRes.statusCode).toBe(200);
      expect(spaRes.headers['cache-control']).toContain('no-store');

      const assetRes = await staticApp.inject({ method: 'GET', url: '/assets/app-abc123.js' });
      expect(assetRes.statusCode).toBe(200);
      expect(assetRes.headers['cache-control']).toContain('immutable');

      const staleAsset = await staticApp.inject({ method: 'GET', url: '/assets/index-OLDHASH.js' });
      expect(staleAsset.statusCode).toBe(404);
    } finally {
      await staticApp.close();
    }
  });
});
