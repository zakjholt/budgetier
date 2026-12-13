// A second device running desktop Actual's own engine (Actual's Node API,
// built from the pinned Actual source). It downloads a budget from the
// sync server, optionally makes a change and syncs it, and prints what
// desktop Actual computes, so the tests can compare it with Signal.
//
// Usage: node desktop-peer.cjs '<json>' where json is
//   { serverURL, password, syncId, month, e2ePassword?, write?: { account, amount, payee, category, budget } }
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const api = require(path.join(__dirname, '../../../vendor/actual/packages/api/dist/index.js'));

async function main() {
  const args = JSON.parse(process.argv[2]);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-peer-'));
  await api.init({ dataDir, serverURL: args.serverURL, password: args.password });
  try {
    await api.downloadBudget(args.syncId, args.e2ePassword ? { password: args.e2ePassword } : undefined);
    // Pull every change made since the file's last upload.
    await api.sync();

    if (args.write) {
      const accounts = await api.getAccounts();
      const account = accounts.find(a => a.name === args.write.account);
      const categories = await api.getCategories();
      const category = categories.find(c => c.name === args.write.category);
      await api.addTransactions(account.id, [
        { date: `${args.month}-02`, amount: args.write.amount, payee_name: args.write.payee, category: category.id },
      ]);
      await api.setBudgetAmount(args.month, category.id, args.write.budget);
      await api.sync();
    }

    const accounts = [];
    for (const a of await api.getAccounts()) {
      accounts.push({ name: a.name, balance: await api.getAccountBalance(a.id) });
    }
    const month = await api.getBudgetMonth(args.month);
    const categories = [];
    for (const g of month.categoryGroups) {
      for (const c of g.categories) {
        categories.push({ name: c.name, budgeted: c.budgeted, spent: c.spent, balance: c.balance });
      }
    }
    // Receipt links that Signal saves as notes (src/receipts/store.ts).
    const { data: notes } = await api.aqlQuery(api.q('notes').select(['id', 'note']));
    const receiptNotes = notes.filter(n => n.id.startsWith('receipt:') && n.note);
    process.stdout.write(
      '\nPEER_RESULT ' +
        JSON.stringify({ accounts, toBudget: month.toBudget, totalBudgeted: month.totalBudgeted, categories, receiptNotes }) +
        '\n',
    );
  } finally {
    await api.shutdown();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  process.stderr.write(String(error?.stack ?? error) + '\n');
  process.exit(1);
});
