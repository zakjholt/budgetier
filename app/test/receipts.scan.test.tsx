// Paper receipts, end to end on the demo budget: take a photo (the phone's
// text reader is stood in for with the lines a real one returns), check what
// was read, save it, and watch it link itself when the charge posts. Also:
// picking among a few charges, unlinking, deleting, and scanning straight
// onto a transaction.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { localDay } from '../src/receipts/parse';
import type { TextLine } from '../src/receipts/scan/parseScan';
import { getPhoto } from '../src/receipts/scan/photos';
import { loadScans } from '../src/receipts/scan/scans';
import { setTextReader } from '../src/receipts/scan/textReader';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
let app: Awaited<ReturnType<typeof renderApp>>;
let account: string;
const daysAgo = (n: number) => Date.now() - n * 86400000;
// The demo budget lives on the sync server and outlasts a run, so amounts
// and store names are made unique to this run.
const run = Math.floor(Math.random() * 900) + 100;
const cents = (dollars: number) => dollars * 100 + (run % 100);
const fmt = (c: number) => (c / 100).toFixed(2);
/** How the app shows an amount: with a comma for thousands. */
const shown = (c: number) => fmt(c).replace(/\B(?=(\d{3})+\.)/g, ',');

/** What the phone reads off a receipt: one line per row, top to bottom. */
let reading: string[] = [];
let readCount = 0;

function linesOf(rows: string[]): TextLine[] {
  return rows.map((text, i) => ({ text, x: 0.1, y: 0.05 + i * 0.03, w: 0.6, h: 0.02 }));
}

beforeAll(async () => {
  // jsdom can't make addresses for photos; the app shows them from these.
  URL.createObjectURL ??= () => 'blob:receipt-photo';
  URL.revokeObjectURL ??= () => undefined;
  setTextReader(async () => {
    readCount++;
    return linesOf(reading);
  });
  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
  const { data } = (await aqlQuery(q('accounts').filter({ name: 'Bank of America' }).select('id'))) as { data: Array<{ id: string }> };
  account = data[0].id;
}, 240000);

afterAll(() => {
  setTextReader(null);
  app?.unmount();
});
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

async function go(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
}

async function note(txId: string) {
  const { data } = (await aqlQuery(q('notes').filter({ id: `receipt:${txId}` }).select('note'))) as { data: Array<{ note: string }> };
  return data[0]?.note ? JSON.parse(data[0].note) : null;
}

const usDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
};

async function takePhoto(testId = 'scan-receipt') {
  const input = await screen.findByTestId(`${testId}-input`, {}, T);
  await app.user.upload(input, new File(['jpeg bytes'], 'receipt.jpg', { type: 'image/jpeg' }));
  return screen.findByTestId('scan-screen', {}, T);
}

test('scan a restaurant receipt; it waits, then links itself when the charge with the tip posts', async () => {
  const { user } = app;
  const total = cents(23 + run);
  const store = `DINER ${run}`;
  reading = [store, '412 Elm St', 'Burger 16.00', `Total ${fmt(total)}`, 'Tip ______', 'Total ______', usDay(daysAgo(2))];

  await go('#/more');
  expect((await screen.findByTestId('nav-receipts', {}, T)).textContent).toMatch(/Receipts/);
  await user.click(screen.getByTestId('nav-receipts'));
  await screen.findByTestId('receipts-screen', {}, T);
  await takePhoto();

  // What was read, ready to check.
  const merchant = (await screen.findByTestId('scan-merchant', {}, T)) as HTMLInputElement;
  expect(merchant.value).toBe(`Diner ${run}`);
  expect((screen.getByTestId('scan-date') as HTMLInputElement).value).toBe(localDay(daysAgo(2)));
  expect((screen.getByTestId('scan-total') as HTMLInputElement).value).toBe(fmt(total));
  expect((screen.getByTestId('scan-tip') as HTMLInputElement).checked).toBe(true);

  // Tapping the photo opens it over the whole screen, to zoom in on the total.
  await user.click(screen.getByTestId('scan-photo-zoom'));
  const viewer = await screen.findByTestId('photo-viewer', {}, T);
  const photo = within(viewer).getByTestId('photo-viewer-photo');
  expect(photo.style.transform).toContain('scale(1)');
  await user.dblClick(within(viewer).getByTestId('photo-viewer-stage'));
  expect(photo.style.transform).toContain('scale(3)');
  expect(viewer.textContent).toMatch(/Double-tap to zoom out/);
  await user.dblClick(within(viewer).getByTestId('photo-viewer-stage'));
  expect(photo.style.transform).toContain('scale(1)');
  await user.click(within(viewer).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByTestId('photo-viewer')).toBeNull(), T);
  // What was typed is still there.
  expect((screen.getByTestId('scan-merchant') as HTMLInputElement).value).toBe(`Diner ${run}`);

  // Not sure which card it was: it waits for its charge instead of going in the budget now.
  await user.selectOptions(screen.getByTestId('scan-account'), '');
  await user.click(screen.getByTestId('save-scan'));

  // No charge yet: it waits, synced as a budget note, with its photo kept here.
  expect((await screen.findByTestId('scan-outcome', {}, T)).textContent).toMatch(/matched to its charge when the charge posts/);
  const mine = () => screen.queryAllByTestId('scan-waiting').filter(r => r.textContent?.includes(`Diner ${run}`));
  await waitFor(() => expect(mine()).toHaveLength(1), T);
  // Totals of 1,000 or more show with a comma (run 977 and up).
  expect(mine()[0].textContent).toMatch(new RegExp(`Waiting for the charge.*${shown(total).replace(/[.,]/g, '\\$&')}`));
  const saved = (await loadScans()).find(x => x.merchant === `Diner ${run}`)!;
  expect(saved).toMatchObject({ total, tipAdded: true, photo: true, date: localDay(daysAgo(2)) });
  expect(await getPhoto(saved.id)).not.toBeNull();

  // Two days later the bank posts it, with a 20% tip, and it links itself.
  const charged = Math.round(total * 1.2);
  const id = crypto.randomUUID();
  await send('transactions-batch-update', { added: [{ id, account, amount: -charged, date: localDay(Date.now()), imported_payee: `SQ *DINER ${run}` }] } as never);
  await waitFor(async () => expect(await note(id)).toMatchObject({ source: 'scan', merchant: `Diner ${run}`, total, charged }), T);
  await waitFor(() => expect(mine()).toHaveLength(0), T);
  expect((await loadScans()).some(x => x.id === saved.id)).toBe(false);

  // The transaction shows the receipt, with the difference put down to the tip.
  await go(`#/transactions/${id}`);
  const card = await screen.findByTestId('receipt-card', {}, T);
  expect(card.textContent).toContain(`Receipt from Diner ${run}`);
  expect(within(card).getByTestId('receipt-charged').textContent).toContain(`${fmt(charged - total)} more, likely a tip`);
  expect(within(card).queryByRole('button', { name: 'Open email' })).toBeNull();

  // Unlinking puts it back with the waiting ones, and it isn't linked to that charge again.
  await user.click(within(card).getByTestId('unlink-receipt'));
  await waitFor(() => expect(screen.queryByTestId('receipt-card')).toBeNull(), T);
  await waitFor(async () => expect((await loadScans()).find(x => x.id === saved.id)?.skip).toEqual([id]), T);
  await go('#/receipts');
  await waitFor(() => expect(mine()).toHaveLength(1), T);
  await new Promise(r => setTimeout(r, 2500));
  expect(await note(id)).toBeNull();

  // Delete it: gone, photo and all.
  await user.click(mine()[0]);
  await user.click(within(await screen.findByTestId('scan-menu', {}, T)).getByRole('button', { name: 'Delete this receipt' }));
  await waitFor(() => expect(mine()).toHaveLength(0), T);
  expect(await getPhoto(saved.id)).toBeNull();
}, 240000);

test('when two charges of the same total could be it, the receipt asks to pick one', async () => {
  const { user } = app;
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const total = cents(1700 + run);
  const mine = () => screen.queryAllByTestId('scan-needs-look').filter(r => r.textContent?.includes(`Hardware ${run}`));
  await send('transactions-batch-update', {
    added: [
      { id: a, account, amount: -total, date: localDay(daysAgo(1)), imported_payee: 'POS DEBIT 7781' },
      { id: b, account, amount: -total, date: localDay(daysAgo(1)), imported_payee: 'POS DEBIT 7782' },
    ],
  } as never);
  reading = [`HARDWARE ${run}`, `Tape ${fmt(total)}`, `TOTAL ${fmt(total)}`, `VISA ${fmt(total)}`, usDay(daysAgo(2))];

  await go('#/receipts');
  await takePhoto();
  await user.click(await screen.findByTestId('save-scan', {}, T));
  await waitFor(() => expect(mine()).toHaveLength(1), T);
  expect(mine()[0].textContent).toMatch(/2 charges could be it, pick one/);
  // More counts it as needing a look.
  await go('#/more');
  await waitFor(() => expect(screen.getByTestId('receipts-count').textContent).toMatch(/\d+ to match/), T);

  await go('#/receipts');
  await waitFor(() => expect(mine()).toHaveLength(1), T);
  await user.click(mine()[0]);
  await user.click(within(await screen.findByTestId('scan-menu', {}, T)).getByRole('button', { name: 'Link to a charge' }));
  const options = await within(await screen.findByTestId('link-scan', {}, T)).findAllByTestId('scan-option');
  expect(options).toHaveLength(2);
  await user.click(options.find(o => /7782/.test(o.textContent ?? ''))!);
  await waitFor(async () => expect(await note(b)).toMatchObject({ merchant: `Hardware ${run}`, total, manual: true }), T);
  expect(await note(a)).toBeNull();
  await waitFor(() => expect(mine()).toHaveLength(0), T);
}, 240000);

test('a receipt the phone can’t read is typed in; one scanned from a transaction links to it', async () => {
  const { user } = app;
  const id = crypto.randomUUID();
  await send('transactions-batch-update', { added: [{ id, account, amount: -4250, date: localDay(daysAgo(1)), imported_payee: 'FARMERS MKT' }] } as never);
  reading = ['blurry'];
  const before = readCount;

  await go(`#/transactions/${id}`);
  await takePhoto('scan-for-transaction');
  expect(readCount).toBe(before + 1);
  expect((await screen.findByText(/The total couldn’t be read/, {}, T))).toBeTruthy();
  expect((screen.getByTestId('scan-total') as HTMLInputElement).value).toBe('');

  // A total is needed.
  await user.click(screen.getByTestId('save-scan'));
  await screen.findByText('Enter the total from the receipt.', {}, T);
  await user.clear(screen.getByTestId('scan-merchant'));
  await user.type(screen.getByTestId('scan-merchant'), 'Union Square Greenmarket');
  await user.type(screen.getByTestId('scan-total'), '42.50');
  await user.click(screen.getByRole('button', { name: 'Add to this transaction' }));

  // Back on the transaction, with the receipt on it.
  await waitFor(() => expect(window.location.hash).toBe(`#/transactions/${id}`), T);
  const card = await screen.findByTestId('receipt-card', {}, T);
  expect(card.textContent).toMatch(/Receipt from Union Square Greenmarket/);
  expect(await note(id)).toMatchObject({ source: 'scan', total: 4250, manual: true });
  expect((await note(id)).charged).toBeUndefined();
  expect((await loadScans()).some(x => x.merchant === 'Union Square Greenmarket')).toBe(false);
}, 240000);
