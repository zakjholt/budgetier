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

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const month = day(0).slice(0, 7);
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
  for (const [g, list] of groups) {
    const gid = await api.createCategoryGroup({ name: g } as never);
    for (const [name, amount] of list) {
      cats[name] = await api.createCategory({ name, group_id: gid } as never);
      await api.setBudgetAmount(month, cats[name], amount);
    }
  }
  await api.addTransactions(checking, [
    { date: day(-4), amount: -195000, payee_name: 'Oak Street Apartments', category: cats.Rent },
    { date: day(-3), amount: -11580, payee_name: 'City Water', category: cats.Utilities },
    { date: day(-2), amount: 248000, payee_name: 'Acme Corp payroll' },
    { date: day(-1), amount: -8815, payee_name: 'TARGET #1182' },
    { date: day(0), amount: -4718, payee_name: "Trader Joe's", category: cats.Groceries },
  ]);
  await api.addTransactions(visa, [
    { date: day(-6), amount: -34000, payee_name: 'Whole Foods', category: cats.Groceries },
    { date: day(-5), amount: -21810, payee_name: 'Blue Door Bistro', category: cats['Dining out'] },
    { date: day(-3), amount: -6400, payee_name: 'Shell', category: cats.Transport },
    { date: day(-2), amount: -1450, payee_name: 'SQ *Blue Door Cafe' },
    { date: day(-1), amount: -6299, payee_name: 'AMZN Mktp US*2K4RT81' },
    { date: day(-1), amount: -3640, payee_name: 'UBER EATS' },
    { date: day(-3), amount: -42000, payee_name: 'REI Co-op', category: cats['Holiday gifts'] },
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

const here = path.dirname(fileURLToPath(import.meta.url));
const app = await buildApp(config, db, { webDist: path.resolve(here, '../../web/dist'), logger: false });
app.get('/api/auth/demo', async (_req, reply) => {
  reply.setCookie('bg_session', sign({ email: 'you@example.com', name: 'You', exp: Date.now() + 86_400_000 }, config.sessionSecret), { path: '/', httpOnly: true });
  return reply.redirect('/');
});
await app.listen({ port: 3000, host: '0.0.0.0' });
console.log(`Demo running. Open http://localhost:3000/api/auth/demo  (MCP token: ${config.mcpToken})`);
