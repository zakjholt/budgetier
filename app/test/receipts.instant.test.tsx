// Scanned receipts that count in the budget the day they're scanned, end to
// end on the demo budget with Actual's real engine: the scan makes a pending
// transaction in the card it was paid with; the bank's charge, brought in
// the way bank sync brings it in, becomes one with it (by Actual itself at
// the same amount, by Budgetier with a tip); "Not this charge" puts both
// back; one whose charge never comes is warned about and then removed, with
// Undo; and every transaction shows where it came from.
import { send } from '@actual-app/core/platform/client/connection';
import * as db from '@actual-app/core/server/db/index';
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { localDay } from '../src/receipts/parse';
import type { TextLine } from '../src/receipts/scan/parseScan';
import { addReceiptTransaction, shiftDay } from '../src/receipts/scan/instant';
import { loadScans } from '../src/receipts/scan/scans';
import { setTextReader } from '../src/receipts/scan/textReader';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
let app: Awaited<ReturnType<typeof renderApp>>;
let card: string;
const daysAgo = (n: number) => Date.now() - n * 86400000;
// The demo budget lives on the sync server and outlasts a run.
const run = Math.floor(Math.random() * 900) + 100;
const cents = (dollars: number) => dollars * 100 + (run % 100);
const fmt = (c: number) => (c / 100).toFixed(2);
let reading: string[] = [];

function linesOf(rows: string[]): TextLine[] {
  return rows.map((text, i) => ({ text, x: 0.1, y: 0.05 + i * 0.03, w: 0.6, h: 0.02 }));
}
const usDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
};

type Row = { id: string; amount: number; cleared: boolean; imported_id: string | null; category: string | null; account: string; date: string };
async function txs(filter: Record<string, unknown>) {
  const { data } = (await aqlQuery(q('transactions').filter(filter).select(['id', 'amount', 'cleared', 'imported_id', 'category', 'account', 'date']))) as { data: Row[] };
  return data;
}
async function note(txId: string) {
  const { data } = (await aqlQuery(q('notes').filter({ id: `receipt:${txId}` }).select('note'))) as { data: Array<{ note: string }> };
  return data[0]?.note ? JSON.parse(data[0].note) : null;
}
/** Brings in charges the way bank sync does, through Actual's own matching. */
async function bankBringsIn(transactions: Array<{ amount: number; date: string; imported_id: string; imported_payee: string }>) {
  await send('transactions-import', {
    accountId: card,
    transactions: transactions.map(t => ({ ...t, payee_name: t.imported_payee, cleared: true })),
    isPreview: false,
  } as never);
}

beforeAll(async () => {
  URL.createObjectURL ??= () => 'blob:receipt-photo';
  URL.revokeObjectURL ??= () => undefined;
  setTextReader(async () => linesOf(reading));
  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
  // A card that bank sync fills.
  card = (await send('account-create', { name: `Card ${run}`, balance: 0 } as never)) as string;
  await db.updateAccount({ id: card, account_sync_source: 'simpleFin' });
}, 240000);

afterAll(async () => {
  setTextReader(null);
  try {
    const left = await txs({ account: card });
    if (left.length) await send('transactions-batch-update', { deleted: left.map(t => ({ id: t.id })) } as never);
    await db.updateAccount({ id: card, account_sync_source: null });
    await send('account-close', { id: card, forced: true } as never);
  } finally {
    app?.unmount();
  }
});
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

async function go(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
}
async function scan(rows: string[]) {
  reading = rows;
  await go('#/receipts');
  const input = await screen.findByTestId('scan-receipt-input', {}, T);
  await app.user.upload(input, new File(['jpeg bytes'], 'receipt.jpg', { type: 'image/jpeg' }));
  await screen.findByTestId('scan-screen', {}, T);
  await screen.findByTestId('scan-merchant', {}, T);
}
async function pickFirstCategory() {
  const select = screen.getByTestId('scan-category') as HTMLSelectElement;
  const first = [...select.options].find(o => o.value)!;
  await app.user.selectOptions(select, first.value);
  return first.value;
}

test('a scan goes in the budget now; the bank’s charge with the tip becomes one with it; Not this charge puts both back', async () => {
  const { user } = app;
  const total = cents(31 + run);
  await scan([`DINER ${run}`, 'Burger 16.00', `Total ${fmt(total)}`, 'Tip ______', 'Total ______', usDay(daysAgo(1))]);
  await user.selectOptions(screen.getByTestId('scan-account'), card);
  const category = await pickFirstCategory();
  expect(screen.getByTestId('save-scan').textContent).toBe('Add to budget');
  await user.click(screen.getByTestId('save-scan'));
  expect((await screen.findByTestId('scan-outcome', {}, T)).textContent).toMatch(new RegExp(`Added to Card ${run} as pending`));

  // A pending transaction in the card, with its category, the receipt on it.
  let mine: Row[] = [];
  await waitFor(async () => {
    mine = await txs({ account: card, amount: -total });
    expect(mine).toHaveLength(1);
  }, T);
  const id = mine[0].id;
  expect(mine[0]).toMatchObject({ cleared: false, imported_id: null, category, date: localDay(daysAgo(1)) });
  expect(await note(id)).toMatchObject({ source: 'scan', created: true, total, merchant: `Diner ${run}` });
  // Receipts lists it as waiting for the bank.
  await waitFor(() => expect(screen.queryAllByTestId('pending-receipt').some(r => r.textContent?.includes(`Diner ${run}`))).toBe(true), T);

  // The bank brings in the charge with a 20% tip: Actual adds it as its own
  // transaction, and Budgetier folds it into the receipt's.
  const charged = Math.round(total * 1.2);
  await bankBringsIn([{ amount: -charged, date: localDay(Date.now()), imported_id: `tip-${run}`, imported_payee: `SQ *DINER ${run}` }]);
  await waitFor(async () => expect(await txs({ imported_id: `tip-${run}` })).toEqual([expect.objectContaining({ id, amount: -charged, cleared: true, category })]), T);
  expect(await note(id)).toMatchObject({ created: true, charged, merged: { before: { amount: -total } } });
  expect(await txs({ account: card, amount: -total })).toHaveLength(0);

  // Its details say both are behind it, and the receipt can be taken off that charge.
  await go(`#/transactions/${id}`);
  await waitFor(() => expect(screen.getByTestId('source-card').textContent).toMatch(/From the bank and a receipt/), T);
  const receipt = await screen.findByTestId('receipt-card', {}, T);
  expect(within(receipt).queryByTestId('unlink-receipt')).toBeNull();
  await user.click(within(receipt).getByTestId('unmerge-receipt'));
  await waitFor(async () => expect(await txs({ id })).toEqual([expect.objectContaining({ amount: -total, cleared: false, imported_id: null })]), T);
  const back = await txs({ imported_id: `tip-${run}` });
  expect(back).toHaveLength(1);
  expect(back[0].id).not.toBe(id);
  // It isn't merged with that charge again.
  await new Promise(r => setTimeout(r, 2500));
  expect(await txs({ id })).toEqual([expect.objectContaining({ amount: -total, cleared: false })]);
  expect((await note(id)).skip).toEqual([back[0].id]);
}, 240000);

test('at the same amount, Actual’s own sync makes them one, keeping the category', async () => {
  const { user } = app;
  const total = cents(52 + run);
  await scan([`HARDWARE ${run}`, `Tape ${fmt(total)}`, `TOTAL ${fmt(total)}`, usDay(daysAgo(2))]);
  await user.selectOptions(screen.getByTestId('scan-account'), card);
  const category = await pickFirstCategory();
  await user.click(screen.getByTestId('save-scan'));
  await screen.findByTestId('scan-outcome', {}, T);
  let id = '';
  await waitFor(async () => {
    const [tx] = await txs({ account: card, amount: -total });
    expect(tx).toBeTruthy();
    id = tx.id;
  }, T);

  await bankBringsIn([{ amount: -total, date: localDay(Date.now()), imported_id: `same-${run}`, imported_payee: `POS HARDWARE ${run}` }]);
  await waitFor(async () => expect(await txs({ account: card, amount: -total })).toEqual([expect.objectContaining({ id, cleared: true, imported_id: `same-${run}`, category })]), T);
  expect(await note(id)).toMatchObject({ created: true, total });

  // The register marks it as from the bank and a receipt, and a typed-in one with a pen.
  const typed = crypto.randomUUID();
  await send('transactions-batch-update', { added: [{ id: typed, account: card, amount: -123, date: localDay(Date.now()) }] } as never);
  await go(`#/accounts/${card}`);
  await waitFor(() => expect(screen.getAllByTestId('tx-receipt').length).toBeGreaterThan(0), T);
  expect(screen.getAllByTestId('tx-bank').length).toBeGreaterThan(0);
  expect(screen.getAllByTestId('tx-hand').length).toBeGreaterThan(0);
}, 240000);

test('a scan waiting for its charge can be added to the budget; the same receipt again is noticed', async () => {
  const { user } = app;
  const total = cents(64 + run);
  await scan([`BAKERY ${run}`, `TOTAL ${fmt(total)}`, usDay(daysAgo(1))]);
  await user.selectOptions(screen.getByTestId('scan-account'), '');
  await user.click(screen.getByTestId('save-scan'));
  await screen.findByTestId('scan-outcome', {}, T);
  const waiting = (await loadScans()).find(s => s.merchant === `Bakery ${run}`)!;
  expect(waiting).toBeTruthy();

  const row = await waitFor(() => {
    const r = screen.queryAllByTestId('scan-waiting').find(x => x.textContent?.includes(`Bakery ${run}`));
    expect(r).toBeTruthy();
    return r!;
  }, T);
  await user.click(row);
  await user.click(within(await screen.findByTestId('scan-menu', {}, T)).getByRole('button', { name: 'Add to budget' }));
  await screen.findByTestId('scan-merchant', {}, T);
  expect((screen.getByTestId('scan-total') as HTMLInputElement).value).toBe(fmt(total));
  await user.selectOptions(screen.getByTestId('scan-account'), card);
  await user.click(screen.getByTestId('save-scan'));
  await screen.findByTestId('scan-outcome', {}, T);
  await waitFor(async () => expect(await txs({ account: card, amount: -total })).toHaveLength(1), T);
  expect((await loadScans()).some(s => s.id === waiting.id)).toBe(false);

  // Scanning it again is noticed before it counts twice.
  await scan([`BAKERY ${run}`, `TOTAL ${fmt(total)}`, usDay(daysAgo(1))]);
  await user.selectOptions(screen.getByTestId('scan-account'), card);
  await user.click(screen.getByTestId('save-scan'));
  await screen.findByTestId('scan-again', {}, T);
  expect(screen.getByTestId('save-scan').textContent).toBe('Save it again');
  expect(await txs({ account: card, amount: -total })).toHaveLength(1);
}, 240000);

test('one with no charge is warned about at 25 days and removed at 30, with Undo bringing it back', async () => {
  const { user } = app;
  const base = { tip: null, tipAdded: false, createdAt: Date.now(), photo: false };
  const warnTotal = cents(75 + run);
  const oldTotal = cents(86 + run);
  const today = localDay(Date.now());
  await addReceiptTransaction(
    { ...base, id: crypto.randomUUID(), merchant: `Kiosk ${run}`, date: shiftDay(today, -26), total: warnTotal },
    { account: card, category: null, payee: null, cleared: false },
  );
  await go('#/receipts');
  const warned = await waitFor(() => {
    const r = screen.queryAllByTestId('pending-needs-look').find(x => x.textContent?.includes(`Kiosk ${run}`));
    expect(r).toBeTruthy();
    return r!;
  }, T);
  expect(warned.textContent).toMatch(/No charge yet\. Removing on .* unless you keep it/);
  // Keeping it stops the question.
  await user.click(warned);
  await user.click(within(await screen.findByTestId('pending-menu', {}, T)).getByRole('button', { name: 'Keep it, the charge is still coming' }));
  await waitFor(() => expect(screen.queryAllByTestId('pending-receipt').some(r => r.textContent?.includes(`Kiosk ${run}`))).toBe(true), T);

  // One a month old is removed by itself, and says so.
  const oldId = await addReceiptTransaction(
    { ...base, id: crypto.randomUUID(), merchant: `Stand ${run}`, date: shiftDay(today, -31), total: oldTotal },
    { account: card, category: null, payee: null, cleared: false },
  );
  await waitFor(async () => expect(await txs({ id: oldId })).toHaveLength(0), T);
  expect(await note(oldId)).toMatchObject({ removed: true, link: { merchant: `Stand ${run}` } });
  const toast = await screen.findByText(/Removed 1 receipts with no charge/, {}, T);
  expect(toast).toBeTruthy();

  // Undo, from Recent changes, brings it back with its receipt.
  await go('#/changes');
  await user.click(await screen.findByText('Removed receipts with no charge', {}, T));
  await user.click(await screen.findByRole('button', { name: /^Undo/ }, T));
  const confirm = await screen.findAllByRole('button', { name: /^Undo/ }, T);
  await user.click(confirm[confirm.length - 1]);
  await waitFor(async () => expect(await txs({ account: card, amount: -oldTotal })).toHaveLength(1), T);
  const [copy] = await txs({ account: card, amount: -oldTotal });
  expect(await note(copy.id)).toMatchObject({ merchant: `Stand ${run}`, created: true });
}, 240000);
