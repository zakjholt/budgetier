// Import and export, undo and redo, and privacy mode on the demo budget.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { redo, undo } from '@actual-app/web/src/undo';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };

let app: Awaited<ReturnType<typeof renderApp>>;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'signal-files-'));

beforeAll(async () => {
  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
}, 240000);

afterAll(() => {
  app?.unmount();
  fs.rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

async function go(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
}

async function accountId(name: string) {
  const { data } = (await aqlQuery(q('accounts').filter({ name }).select('id'))) as { data: Array<{ id: string }> };
  return data[0].id;
}

async function payeeTx(account: string, payee: string) {
  const { data } = (await aqlQuery(
    q('transactions').filter({ account, 'payee.name': payee }).select(['amount', 'date', 'imported_payee']),
  )) as { data: Array<{ amount: number; date: string }> };
  return data;
}

// Pick a file the way the phone's file picker would hand it to Actual.
function pickFile(file: string) {
  (window.Actual as { openFileDialog: unknown }).openFileDialog = async () => [file];
}

async function importFile(account: string, file: string, count: number) {
  pickFile(file);
  await go(`#/accounts/${account}`);
  await screen.findByTestId('register', {}, T);
  await app.user.click(screen.getByRole('button', { name: 'More options' }));
  await app.user.click(await screen.findByRole('button', { name: 'Import transactions' }, T));
  await app.user.click(await screen.findByRole('button', { name: `Import ${count} transactions` }, { timeout: 60000 }));
}

test('import a QIF file into an account', async () => {
  // A QIF row has no id, so Actual matches it to an existing charge of the
  // same amount a few days either side. The demo budget is full of small
  // charges around today, so these amounts are ones it never makes, and the
  // payees are unique to the run because the budget outlasts a run.
  const run = Math.floor(Math.random() * 900) + 100;
  const bakery = -(432100 + run);
  const parking = -(187600 + run);
  const dollars = (c: number) => (c / 100).toFixed(2);
  const file = path.join(dir, 'bank.qif');
  fs.writeFileSync(
    file,
    [
      '!Type:Bank',
      'D12/01/2026',
      `T${dollars(bakery)}`,
      `PQif Bakery ${run}`,
      '^',
      'D12/03/2026',
      `T${dollars(parking)}`,
      `PQif Parking ${run}`,
      '^',
      '',
    ].join('\n'),
  );
  const account = await accountId('Bank of America');
  await importFile(account, file, 2);
  await waitFor(async () => {
    expect(await payeeTx(account, `Qif Bakery ${run}`)).toMatchObject([{ amount: bakery, date: '2026-12-01' }]);
    expect(await payeeTx(account, `Qif Parking ${run}`)).toMatchObject([{ amount: parking, date: '2026-12-03' }]);
  }, T);
}, 240000);

test('import an OFX file into an account', async () => {
  const file = path.join(dir, 'bank.ofx');
  fs.writeFileSync(
    file,
    `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261205<TRNAMT>-61.20<FITID>sig-ofx-1<NAME>Ofx Hardware</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261206<TRNAMT>150.00<FITID>sig-ofx-2<NAME>Ofx Refund</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>
`,
  );
  const account = await accountId('Bank of America');
  await importFile(account, file, 2);
  await waitFor(async () => {
    expect(await payeeTx(account, 'Ofx Hardware')).toMatchObject([{ amount: -6120, date: '2026-12-05' }]);
    expect(await payeeTx(account, 'Ofx Refund')).toMatchObject([{ amount: 15000, date: '2026-12-06' }]);
  }, T);
}, 240000);

test('export the transactions the register shows as CSV', async () => {
  let saved: { data: string; name: string } | null = null;
  (window.Actual as { saveFile: unknown }).saveFile = async (data: string, name: string) => {
    saved = { data, name };
  };
  const account = await accountId('Bank of America');
  await go(`#/accounts/${account}`);
  await screen.findByTestId('register', {}, T);
  // Search first: the export holds what the register shows, as on desktop.
  await app.user.click(screen.getByRole('button', { name: 'Search' }));
  await app.user.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'Ofx');
  await waitFor(() => expect(screen.getAllByText('Ofx Hardware').length).toBeGreaterThan(0), T);
  await app.user.click(screen.getByRole('button', { name: 'More options' }));
  await app.user.click(await screen.findByRole('button', { name: 'Export transactions' }, T));
  await waitFor(() => expect(saved).not.toBeNull(), { timeout: 60000 });
  const { data, name } = saved!;
  expect(name).toBe('Bank-of-America.csv');
  const lines = String(data).trim().split(/\r?\n/);
  expect(lines[0]).toMatch(/Account.*Date.*Payee.*Amount/);
  expect(lines).toHaveLength(3);
  expect(String(data)).toContain('Ofx Hardware');
  expect(String(data)).toMatch(/,-61\.2(0)?(,|\r?\n|$)/);
  expect(String(data)).toContain('Ofx Refund');
  expect(String(data)).not.toContain('Qif Bakery');
}, 240000);

test('export the budget as a zip', async () => {
  let saved: { data: Uint8Array; name: string } | null = null;
  (window.Actual as { saveFile: unknown }).saveFile = async (data: Uint8Array, name: string) => {
    saved = { data, name };
  };
  await go('#/preferences');
  await app.user.click(await screen.findByTestId('export-budget', {}, T));
  await waitFor(() => expect(saved).not.toBeNull(), { timeout: 60000 });
  const { data, name } = saved!;
  expect(name).toMatch(/\.zip$/);
  // A zip file starts with "PK".
  expect(String.fromCharCode(data[0], data[1])).toBe('PK');
}, 240000);

test('undo and redo a new transaction', async () => {
  const { user } = app;
  const account = await accountId('Bank of America');
  const count = async () => {
    const { data } = (await aqlQuery(q('transactions').filter({ account, amount: -777 }).select('id'))) as { data: unknown[] };
    return data.length;
  };
  const before = await count();

  await go(`#/transactions/new?account=${account}`);
  await screen.findByTestId('transaction-editor', {}, T);
  await user.type(screen.getByTestId('amount'), '7.77');
  await user.tab();
  await user.click(screen.getByTestId('save-transaction'));
  await waitFor(async () => expect(await count()).toBe(before + 1), T);

  undo();
  await waitFor(async () => expect(await count()).toBe(before), T);
  redo();
  await waitFor(async () => expect(await count()).toBe(before + 1), T);
}, 240000);

test('hide amounts blurs this phone only and shows them again', async () => {
  const { user } = app;
  await go('#/preferences');
  await user.click(await screen.findByTestId('privacy-mode', {}, T));
  await go('#/accounts');
  await waitFor(() => expect(screen.getByTestId('net-worth').className).toMatch(/s-private/), T);
  // A choice for this phone, not saved in the budget for everyone.
  expect(localStorage.getItem('budgetier.hideAmounts')).toBe('true');
  const { data } = (await aqlQuery(q('preferences').filter({ id: 'isPrivacyEnabled' }).select('value'))) as { data: Array<{ value: string }> };
  expect(data[0]?.value ?? 'false').toBe('false');
  await go('#/preferences');
  await user.click(await screen.findByTestId('privacy-mode', {}, T));
  await go('#/accounts');
  await waitFor(() => expect(screen.getByTestId('net-worth').className).not.toMatch(/s-private/), T);
}, 240000);
