// Receipts from Gmail, end to end on the demo budget: connect, read receipt
// emails (Gmail's REST API is answered by a stand-in that serves the emails
// below), match them to transactions, show the receipt on the transaction,
// link one by hand and unlink one.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { checkReceipts, disconnectGmail } from '../src/receipts/check';
import { gmailTiming, setTokenProvider } from '../src/receipts/gmail';
import { localDay } from '../src/receipts/parse';
import { loadState, saveState } from '../src/receipts/store';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const TOKEN = 'test-access-token';

let app: Awaited<ReturnType<typeof renderApp>>;
const realFetch = globalThis.fetch;
const daysAgo = (n: number) => Date.now() - n * 86400000;

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

const inbox = [
  {
    id: 'g-amazon',
    internalDate: String(daysAgo(3)),
    headers: { Subject: 'Ordered: 2 Home and Kitchen items', From: '"Amazon.com" <auto-confirm@amazon.com>' },
    html: '<table><tr><td>Order #</td><td>112-3456789-0123456</td></tr><tr><td>Order Total</td><td>$54.17</td></tr></table>',
  },
  {
    id: 'g-cafe',
    internalDate: String(daysAgo(2)),
    headers: { Subject: 'Your receipt from Corner Cafe', From: 'Corner Cafe <receipts@messaging.squareup.com>' },
    html: '<p>Receipt #4K2Z1</p><p>Total $12.50</p>',
  },
  {
    id: 'g-promo',
    internalDate: String(daysAgo(1)),
    headers: { Subject: '20% off your next order', From: 'Target <promo@oe.target.com>' },
    html: '<p>Total savings $10.00</p>',
  },
];

// Set to make Gmail refuse searches the way it does for a metadata-only token.
let refuseSearch = false;
// Set to make Gmail answer this many email reads with its per-minute limit.
let limitReads = 0;

function gmailStandIn(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.host === 'oauth2.googleapis.com' && url.pathname === '/tokeninfo') {
    return Promise.resolve(
      new Response(JSON.stringify({ azp: 'client-123', scope: 'https://www.googleapis.com/auth/gmail.metadata', expires_in: '3500' })),
    );
  }
  if (url.host !== 'gmail.googleapis.com') return realFetch(input, init);
  if (refuseSearch && url.pathname.endsWith('/messages')) {
    return Promise.resolve(
      new Response(JSON.stringify({ error: { code: 403, message: "Metadata scope does not support 'q' parameter", status: 'PERMISSION_DENIED' } }), {
        status: 403,
      }),
    );
  }
  const auth = new Headers(init?.headers).get('authorization');
  if (auth !== `Bearer ${TOKEN}`) return Promise.resolve(new Response('{}', { status: 401 }));
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }));
  if (url.pathname.endsWith('/profile')) return json({ emailAddress: 'someone@example.com' });
  if (url.pathname.endsWith('/messages')) return json({ messages: inbox.map(m => ({ id: m.id })) });
  if (limitReads > 0) {
    limitReads--;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'",
            errors: [{ reason: 'rateLimitExceeded' }],
            status: 'PERMISSION_DENIED',
          },
        }),
        { status: 403 },
      ),
    );
  }
  const id = decodeURIComponent(url.pathname.split('/').pop()!);
  const m = inbox.find(x => x.id === id)!;
  return json({
    id: m.id,
    internalDate: m.internalDate,
    payload: {
      mimeType: 'multipart/alternative',
      headers: Object.entries(m.headers).map(([name, value]) => ({ name, value })),
      parts: [
        { mimeType: 'text/plain', body: { data: b64('plain version') } },
        { mimeType: 'text/html', body: { data: b64(m.html) } },
      ],
    },
  });
}

let account: string;
const ids = { amazon: crypto.randomUUID(), cafe: crypto.randomUUID(), kroger: crypto.randomUUID() };

beforeAll(async () => {
  localStorage.removeItem('budgetier.receipts');
  setTokenProvider({ get: async () => TOKEN, clear: async () => {} });
  globalThis.fetch = gmailStandIn as typeof fetch;
  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });

  const { data } = (await aqlQuery(q('accounts').filter({ name: 'Bank of America' }).select('id'))) as { data: Array<{ id: string }> };
  account = data[0].id;
  // What the bank imported: Amazon charged when it shipped, the cafe charge
  // includes a tip (so it can't match on its own), and a Kroger charge for
  // the same amount as the Amazon order must be left alone.
  await send('transactions-batch-update', {
    added: [
      { id: ids.amazon, account, amount: -5417, date: localDay(daysAgo(1)), imported_payee: 'AMZN Mktp US*2K4LL1' },
      { id: ids.cafe, account, amount: -1500, date: localDay(daysAgo(2)), imported_payee: 'SQ *CORNER CAFE' },
      { id: ids.kroger, account, amount: -5417, date: localDay(daysAgo(3)), imported_payee: 'KROGER #123' },
    ],
  } as never);
}, 240000);

afterAll(() => {
  globalThis.fetch = realFetch;
  setTokenProvider(null);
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

test('connect Gmail from More, and receipts match their transactions', async () => {
  const { user } = app;
  await go('#/more');
  await user.click(await screen.findByTestId('nav-receipts', {}, T));
  await user.click(await screen.findByTestId('connect-gmail', {}, T));

  await screen.findByText(/Read 3 new emails, found 2 receipts and matched 1\./, {}, T);
  expect(screen.getByTestId('gmail-account').textContent).toMatch(/someone@example\.com/);
  expect(loadState()).toMatchObject({ connected: true, seen: expect.arrayContaining(['g-amazon', 'g-cafe', 'g-promo']) });

  // Amazon's order went to the Amazon charge, not the Kroger one.
  expect(await note(ids.amazon)).toMatchObject({ merchant: 'Amazon', orderId: '112-3456789-0123456', total: 5417, label: 'Home and Kitchen', count: 2 });
  expect(await note(ids.kroger)).toBeNull();
  expect(screen.getAllByTestId('matched-receipt').some(r => /Amazon/.test(r.textContent ?? ''))).toBe(true);

  // The cafe receipt waits to be linked by hand.
  const unmatched = screen.getAllByTestId('unmatched-receipt');
  expect(unmatched.map(r => r.textContent)).toEqual([expect.stringMatching(/Corner Cafe.*12\.50/)]);

  // An unmatched receipt's email can be read from its menu.
  await app.user.click(unmatched[0]);
  await app.user.click(within(await screen.findByTestId('receipt-menu', {}, T)).getByRole('button', { name: 'Read email' }));
  const cafeEmail = await screen.findByTestId('email-screen', {}, T);
  expect((await within(cafeEmail).findByTestId('email-subject', {}, T)).textContent).toBe('Your receipt from Corner Cafe');
  expect(within(cafeEmail).getByTestId('email-frame').getAttribute('srcdoc')).toContain('Total $12.50');

  // The receipt shows on the transaction's details.
  await go(`#/transactions/${ids.amazon}`);
  const card = await screen.findByTestId('receipt-card', {}, T);
  expect(card.textContent).toMatch(/Receipt from Amazon/);
  expect(within(card).getByTestId('receipt-order').textContent).toBe('112-3456789-0123456');
  expect(within(card).getByTestId('receipt-items').textContent).toBe('2 items: Home and Kitchen');
  expect(within(card).getByRole('button', { name: 'Open order' })).toBeTruthy();

  // Open email reads the email here, with Gmail one tap away.
  await app.user.click(within(card).getByRole('button', { name: 'Open email' }));
  const email = await screen.findByTestId('email-screen', {}, T);
  expect(window.location.hash).toBe('#/email/g-amazon');
  expect((await within(email).findByTestId('email-subject', {}, T)).textContent).toBe('Ordered: 2 Home and Kitchen items');
  const frame = within(email).getByTestId('email-frame') as HTMLIFrameElement;
  expect(frame.getAttribute('sandbox')).toBe('allow-same-origin');
  expect(frame.getAttribute('srcdoc')).toContain('Order Total');
  expect(within(email).queryByTestId('show-images')).toBeNull();
  expect(within(email).getByTestId('open-in-gmail')).toBeTruthy();

  // In the account's list, only the Amazon charge carries the receipt icon.
  await go(`#/accounts/${account}`);
  await waitFor(() => {
    const rows = screen.getAllByTestId('transaction');
    const row = (id: string) => rows.find(r => r.dataset.id === id);
    const amazon = row(ids.amazon);
    const kroger = row(ids.kroger);
    expect(amazon && within(amazon).queryByLabelText('Has receipt')).toBeTruthy();
    expect(kroger && within(kroger).queryByLabelText('Has receipt')).toBeNull();
  }, T);
}, 240000);

test('link a receipt by hand, then unlink one so it stays unlinked', async () => {
  const { user } = app;
  await go('#/receipts');
  await user.click((await screen.findAllByTestId('unmatched-receipt', {}, T))[0]);
  await user.click(await screen.findByRole('button', { name: 'Link to a transaction' }, T));
  const sheet = await screen.findByTestId('link-receipt', {}, T);
  // The cafe charge (with the tip) is offered first.
  const first = within(sheet).getAllByRole('button').filter(b => b.className.includes('s-option'))[0];
  expect(first.textContent).toMatch(/CORNER CAFE.*15\.00/);
  await user.click(first);
  await waitFor(async () => expect(await note(ids.cafe)).toMatchObject({ merchant: 'Corner Cafe', total: 1250, manual: true }), T);
  await waitFor(() => expect(screen.queryAllByTestId('unmatched-receipt')).toHaveLength(0), T);

  // Unlink the Amazon receipt from its transaction.
  await go(`#/transactions/${ids.amazon}`);
  const card = await screen.findByTestId('receipt-card', {}, T);
  await user.click(within(card).getByTestId('unlink-receipt'));
  await waitFor(() => expect(screen.queryByTestId('receipt-card')).toBeNull(), T);

  // The cafe charge now shows the icon, and the Amazon charge no longer does.
  await go(`#/accounts/${account}`);
  await waitFor(() => {
    const rows = screen.getAllByTestId('transaction');
    const row = (id: string) => rows.find(r => r.dataset.id === id);
    const cafe = row(ids.cafe);
    const amazon = row(ids.amazon);
    expect(cafe && within(cafe).queryByLabelText('Has receipt')).toBeTruthy();
    expect(amazon && within(amazon).queryByLabelText('Has receipt')).toBeNull();
  }, T);

  // Checking again doesn't link it back.
  await go('#/receipts');
  await user.click(await screen.findByTestId('check-receipts', {}, T));
  await screen.findByText(/Read 0 new emails, found 0 receipts and matched 0\./, {}, T);
  expect(await note(ids.amazon)).toMatchObject({ dismissed: true, messageId: 'g-amazon' });
}, 240000);

test('waits out Gmail\'s per-minute limit and carries on, keeping what it read', async () => {
  const { user } = app;
  const timing = { ...gmailTiming };
  Object.assign(gmailTiming, { pace: 0, limitWait: 50, limitWaits: 4 });
  inbox.push(
    { id: 'g-limit-1', internalDate: String(daysAgo(1)), headers: { Subject: 'Your receipt', From: 'Shop <r@shop.example>' }, html: '<p>Total $3.00</p>' },
    { id: 'g-limit-2', internalDate: String(daysAgo(1)), headers: { Subject: 'Your receipt', From: 'Shop <r@shop.example>' }, html: '<p>Total $4.00</p>' },
  );
  try {
    window.location.hash = '#/receipts';
    // Once: it waits and reads both.
    limitReads = 1;
    await user.click(await screen.findByTestId('check-receipts', {}, T));
    await screen.findByText(/Read 2 new emails/, {}, T);
    expect((await screen.findByTestId('gmail-log', {}, T)).textContent).toMatch(/waiting 0s for Gmail's per-minute limit/);
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    // Every time: it gives up after a few waits, and says so.
    inbox.push({ id: 'g-limit-3', internalDate: String(daysAgo(1)), headers: { Subject: 'Your receipt', From: 'Shop <r@shop.example>' }, html: '<p>Total $5.00</p>' });
    limitReads = 100;
    await user.click(screen.getByTestId('check-receipts'));
    await screen.findByText(/still limiting how fast the app can read/, {}, T);
    // Next time it's fine, and it reads only the email it didn't get to.
    limitReads = 0;
    await user.click(screen.getByTestId('check-receipts'));
    await screen.findByText(/Read 1 new emails/, {}, T);
  } finally {
    limitReads = 0;
    Object.assign(gmailTiming, timing);
  }
}, 240000);

test('a refused Gmail search shows what Google said, ready to copy', async () => {
  const { user } = app;
  refuseSearch = true;
  try {
    window.location.hash = '#/receipts';
    await user.click(await screen.findByTestId('check-receipts', {}, T));
    await screen.findByText(/only email metadata access/, {}, T);
    const log = await screen.findByTestId('gmail-log', {}, T);
    expect(log.textContent).toMatch(/GET \/messages \(q, maxResults\) → 403/);
    expect(log.textContent).toMatch(/Metadata scope does not support/);
    expect(log.textContent).toMatch(/token scopes: https:\/\/www.googleapis.com\/auth\/gmail.metadata; client: client-123/);
    expect(log.textContent).not.toMatch(new RegExp(TOKEN));
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByTestId('gmail-log')).toBeNull());
  } finally {
    refuseSearch = false;
  }
}, 240000);

test('an automatic check that stops says so on the Receipts screen', async () => {
  const { user } = app;
  refuseSearch = true;
  try {
    window.location.hash = '#/budget';
    await waitFor(() => expect(screen.queryByTestId('receipts-screen')).toBeNull(), T);
    // The background check never asks anything and has no screen of its own.
    await expect(checkReceipts()).rejects.toThrow(/metadata access/);
  } finally {
    refuseSearch = false;
  }
  window.location.hash = '#/receipts';
  await screen.findByText(/The check on .* stopped: .*metadata access/, {}, T);
  // The next full check clears it.
  await user.click(await screen.findByTestId('check-receipts', {}, T));
  await waitFor(() => expect(screen.queryByText(/The check on .* stopped/)).toBeNull(), T);
}, 240000);


test('an email that can\'t be read is skipped, not read again on every check', async () => {
  // A character code past the end of Unicode once made reading the email
  // throw, so every check stopped at the same email.
  inbox.push({
    id: 'g-bad-entity',
    internalDate: String(daysAgo(1)),
    headers: { Subject: 'Your receipt', From: 'Shop <r@shop.example>' },
    html: '<p>Total &#99999999; $6.00</p>',
  });
  await checkReceipts();
  expect(loadState().seen).toContain('g-bad-entity');
  expect(loadState().lastError).toBeNull();
}, 240000);

test('disconnecting Gmail or hiding a receipt while a check runs sticks', async () => {
  let release!: () => void;
  const held = new Promise<void>(r => (release = r));
  let reached = false;
  inbox.push({ id: 'g-slow', internalDate: String(daysAgo(1)), headers: { Subject: 'Your receipt', From: 'Shop <r@shop.example>' }, html: '<p>Total $7.00</p>' });
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/messages/g-slow')) {
      reached = true;
      await held;
    }
    return gmailStandIn(input, init);
  }) as typeof fetch;
  try {
    expect(loadState().connected).toBe(true);
    const run = checkReceipts();
    await waitFor(() => expect(reached).toBe(true), T);
    const current = loadState();
    saveState({ ...current, hidden: [...current.hidden, 'g-hidden-meanwhile'] });
    disconnectGmail();
    release();
    await run;
    const after = loadState();
    expect(after.connected).toBe(false);
    expect(after.email).toBeNull();
    expect(after.hidden).toContain('g-hidden-meanwhile');
  } finally {
    globalThis.fetch = before;
  }
}, 240000);
