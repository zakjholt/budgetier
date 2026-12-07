/**
 * Try the app without Google or an Actual server: builds a throwaway local
 * budget with sample data and signs you in automatically.
 *   npm run build --workspace web && npm run demo --workspace server
 * Then open http://localhost:3000/api/auth/demo
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, disableSyncForTests } from '../src/actual.js';
import { buildApp } from '../src/app.js';
import { sign } from '../src/crypto.js';
import { openDb } from '../src/db.js';
import { addReceipt } from '../src/receipts/store.js';
import { addCategorizeBatch, addSuggestion } from '../src/suggestions.js';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const month = day(0).slice(0, 7);
const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetier-demo-'));
fs.mkdirSync(path.join(tmp, 'actual'));
disableSyncForTests();
await api.init({ dataDir: path.join(tmp, 'actual') });

await api.runImport('Demo household', async () => {
  const checking = await api.createAccount({ name: 'Joint checking', offbudget: false } as never, 640000);
  const visa = await api.createAccount({ name: 'Visa', offbudget: false } as never, -108200);
  await api.createAccount({ name: 'Savings', offbudget: true } as never, 1840000);

  const cats: Record<string, string> = {};
  const groups: [string, [string, number][]][] = [
    ['Bills', [['Rent', 195000], ['Utilities', 20000], ['Phone & internet', 8500]]],
    ['Everyday', [['Groceries', 60000], ['Dining out', 18000], ['Transport', 16000], ['Household', 20000], ['Kids', 15000]]],
    ['Goals', [['Holiday gifts', 60000], ['Travel', 40000]]],
  ];
  // Earlier months put a little more in some jars, so "usual" has something to say.
  const usualExtra: Record<string, number> = { Kids: 7500, Travel: 10000, Groceries: 5000 };
  for (const [g, list] of groups) {
    const gid = await api.createCategoryGroup({ name: g } as never);
    for (const [name, amount] of list) {
      cats[name] = await api.createCategory({ name, group_id: gid } as never);
    }
  }
  const income = ((await api.getCategories()) as { id: string; is_income?: boolean }[]).find((c) => c.is_income)!.id;
  // Each earlier month: a paycheck, jars filled a little above this month's amounts,
  // and one split purchase that spends them, so nothing piles up.
  for (const back of [-3, -2, -1]) {
    const m = shiftMonth(month, back);
    const lines = groups.flatMap(([, list]) => list.map(([name, amount]) => ({ name, amount: amount + (usualExtra[name] ?? 0) })));
    const total = lines.reduce((a, l) => a + l.amount, 0);
    await api.addTransactions(checking, [
      { date: `${m}-01`, amount: total, payee_name: 'Acme Corp payroll', category: income },
      {
        date: `${m}-15`,
        amount: -total,
        payee_name: 'Earlier spending (demo)',
        subtransactions: lines.map((l) => ({ amount: -l.amount, category: cats[l.name] })),
      } as never,
    ]);
    for (const l of lines) await api.setBudgetAmount(m, cats[l.name], l.amount);
  }
  for (const [, list] of groups) {
    for (const [name, amount] of list) await api.setBudgetAmount(month, cats[name], name === 'Kids' ? 7500 : amount);
  }
  await api.addTransactions(checking, [
    { date: day(-4), amount: -195000, payee_name: 'Oak Street Apartments', category: cats.Rent },
    { date: day(-3), amount: -11580, payee_name: 'City Water', category: cats.Utilities },
    { date: day(-2), amount: 248000, payee_name: 'Acme Corp payroll', category: income },
    { date: day(-1), amount: -8815, payee_name: 'TARGET #1182' },
    { date: day(0), amount: -4718, payee_name: "Trader Joe's", category: cats.Groceries },
  ]);
  await api.addTransactions(visa, [
    { date: day(-6), amount: -34000, payee_name: 'Whole Foods', category: cats.Groceries },
    { date: day(-2), amount: -21810, payee_name: 'Blue Door Bistro', category: cats['Dining out'] },
    { date: day(-3), amount: -6400, payee_name: 'Shell', category: cats.Transport },
    { date: day(0), amount: -6300, payee_name: 'Little Sprouts Daycare', category: cats.Kids },
    { date: day(-2), amount: -1450, payee_name: 'SQ *Blue Door Cafe' },
    { date: day(-1), amount: -6299, payee_name: 'AMZN Mktp US*2K4RT81' },
    { date: day(-1), amount: -3640, payee_name: 'UBER EATS' },
    { date: day(-3), amount: -42000, payee_name: 'REI Co-op', category: cats['Holiday gifts'] },
    { date: day(-4), amount: -1199, payee_name: 'SPOTIFY USA' },
    { date: day(-5), amount: -5212, payee_name: 'CHEVRON 0091' },
    { date: day(-5), amount: -2875, payee_name: 'WALGREENS #4410' },
  ]);
});

const dataDir = path.join(tmp, 'app');
const db = openDb(dataDir);
const config = {
  publicUrl: 'http://localhost:3000',
  port: 3000,
  dataDir,
  sessionSecret: 'demo-secret',
  mcpToken: 'demo-token-'.padEnd(40, 'x'),
  allowedEmails: ['you@example.com'],
  google: { clientId: 'demo', clientSecret: 'demo', redirectUri: '' },
  actual: { serverUrl: '', password: '', syncId: '', encryptionPassword: undefined },
  secureCookies: false,
};

await addReceipt(db, {
  merchant: 'Amazon', total: 62.99, orderDate: day(-2), orderNumber: '112-4839201-5512', inboxOwner: 'you@example.com',
  items: [
    { name: 'USB-C cable, 2-pack', price: 12.99, category: 'Household' },
    { name: 'Wooden puzzle, 100 pc', price: 18.49, category: 'Holiday gifts' },
    { name: 'Dish soap, 2 bottles', price: 26.38, quantity: 2, category: 'Household' },
  ],
});
await addReceipt(db, {
  merchant: 'Target', total: 88.15, orderDate: day(-1), inboxOwner: 'partner@example.com',
  items: [
    { name: 'Paper towels', price: 21.99, category: 'Household' },
    { name: 'Laundry pods', price: 19.21, category: 'Household' },
    { name: 'Milk, eggs, bread', price: 17.75, category: 'Groceries' },
    { name: 'Kids socks', price: 23.5, quantity: 2, category: 'Kids' },
  ],
});
await addReceipt(db, { merchant: 'Uber Eats', total: 31.4, orderDate: day(-2), items: [{ name: 'Thai Basil, 3 items', price: 27.9, category: 'Dining out' }] });
await addReceipt(db, { merchant: 'Etsy', total: 27.5, orderDate: day(0), note: 'Shipping from the seller, charge may take a few days', items: [{ name: 'Hand-thrown mug', price: 24, category: 'Holiday gifts' }] });

// Targets stored the way Actual stores them, and a few suggestions as if from an agent.
const catId = async (name: string) => ((await api.getCategories()) as { id: string; name: string }[]).find((c) => c.name === name)!.id;
await api.updateNote(await catId('Groceries'), 'Weekly shop for four\n#template 600');
await api.updateNote(await catId('Rent'), '#template 1950');
await api.updateNote(await catId('Utilities'), '#template up to 200');
await api.updateNote(await catId('Travel'), '#template 3000 by 2027-06');
await addSuggestion(db, { kind: 'set_target', categoryId: await catId('Groceries'), target: { kind: 'monthly', amount: 65000 } },
  'You spent $612, $640 and $674 over the last three months, and topped this jar up from other jars twice.');
await addSuggestion(db, { kind: 'set_target', categoryId: await catId('Dining out'), target: { kind: 'monthly', amount: 22000 } },
  'This jar went over in two of the last three months, by $38 on average. Weekend takeout is the steady part.');
const everyday = ((await api.getCategoryGroups()) as { id: string; name: string }[]).find((g) => g.name === 'Everyday')!.id;
await addSuggestion(db, { kind: 'create_jar', name: 'Pets', groupId: everyday, target: { kind: 'monthly', amount: 7000 } },
  'Chewy and Banfield Pet Hospital show up 9 times since September, about $68 a month, all filed under Household.');

// A batch of "file this purchase" suggestions, as an agent would send through suggest_categories.
const uncategorized = (
  (await api.aqlQuery(api.q('transactions').filter({ category: null, amount: { $lt: 0 } }).select(['id', 'payee.name']))) as {
    data: { id: string; 'payee.name': string }[];
  }
).data;
const idFor = (payee: string) => uncategorized.find((t) => t['payee.name'] === payee)?.id;
await addCategorizeBatch(
  db,
  [
    { transactionId: idFor('SPOTIFY USA')!, categoryName: 'Phone & internet', reason: 'Same $11.99 every month' },
    { transactionId: idFor('CHEVRON 0091')!, categoryName: 'Transport' },
    { transactionId: idFor('WALGREENS #4410')!, categoryName: 'Household', reason: 'Receipt in your inbox: toothpaste and batteries' },
    { transactionId: idFor('SQ *Blue Door Cafe')!, categoryName: 'Dining out' },
  ].filter((i) => i.transactionId),
  'Filed the way you filed these payees over the last three months.',
);

const here = path.dirname(fileURLToPath(import.meta.url));
const app = await buildApp(config, db, { webDist: path.resolve(here, '../../web/dist'), logger: false });
app.get('/api/auth/demo', async (_req, reply) => {
  reply.setCookie('bg_session', sign({ email: 'you@example.com', name: 'You', exp: Date.now() + 86_400_000 }, config.sessionSecret), { path: '/', httpOnly: true });
  return reply.redirect('/');
});
await app.listen({ port: 3000, host: '0.0.0.0' });
console.log(`Demo running. Open http://localhost:3000/api/auth/demo  (MCP token: ${config.mcpToken})`);

