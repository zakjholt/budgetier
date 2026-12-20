// The assistant's OpenRouter sign-in pieces and spending count, without a budget.
import { appLinkFor } from '../src/assistant/returnPage';
import {
  callbackUrl,
  cleanSite,
  codeFromReturn,
  createPkce,
  errorMessage,
  resetConnectionForTests,
  returnSite,
  setReturnSite,
  startSignIn,
  waitingForCode,
} from '../src/assistant/openrouter';
import { addSpend, getSettings, getSpend, resetAssistantSettings, updateSettings } from '../src/assistant/settings';
import { toolByName, type Proposal, type ToolContext } from '../src/assistant/tools';
import { emptyState, saveState } from '../src/receipts/store';

afterEach(() => {
  resetConnectionForTests();
  resetAssistantSettings();
  localStorage.removeItem('budgetier.receipts');
});

const base64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('the PKCE challenge is the SHA-256 of the verifier', async () => {
  const { verifier, challenge } = await createPkce();
  expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  expect(challenge).toBe(base64Url(digest));
});

test('sign-in with a code leaves out the callback; the normal one comes back to this page', async () => {
  const withCode = await startSignIn(true);
  expect(withCode.mode).toBe('code');
  const codeUrl = new URL(withCode.url);
  expect(codeUrl.origin + codeUrl.pathname).toBe('https://openrouter.ai/auth');
  expect(codeUrl.searchParams.get('code_challenge_method')).toBe('S256');
  expect(codeUrl.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(codeUrl.searchParams.get('key_label')).toBe('Budgetier');
  expect(codeUrl.searchParams.has('callback_url')).toBe(false);
  expect(waitingForCode()).toBe(true);

  // The tests run on localhost, which OpenRouter accepts as a return address.
  const back = await startSignIn();
  expect(back.mode).toBe('return');
  expect(new URL(back.url).searchParams.get('callback_url')).toBe(`${location.origin}${location.pathname}`);
  expect(waitingForCode()).toBe(false);
});

test('only https and this computer get a return address on the web', () => {
  const real = window.location;
  const at = (href: string) => {
    Object.defineProperty(window, 'location', { configurable: true, value: new URL(href) });
    return callbackUrl();
  };
  try {
    expect(at('https://budget.example/budget')).toBe('https://budget.example/budget');
    expect(at('http://127.0.0.1:5173/')).toBe('http://127.0.0.1:5173/');
    expect(at('http://192.168.1.20:5006/budget')).toBeNull();
  } finally {
    Object.defineProperty(window, 'location', { configurable: true, value: real });
  }
});

test('a phone comes back through the hosted web app once it knows the address', () => {
  // No address: the phone uses a code.
  expect(callbackUrl(true)).toBeNull();
  expect(cleanSite('budgetier.example.com/')).toBe('https://budgetier.example.com');
  expect(cleanSite('https://example.com/budgetier/')).toBe('https://example.com/budgetier');
  expect(cleanSite('http://budgetier.example.com')).toBeNull();
  expect(cleanSite('https://me:pw@example.com')).toBeNull();
  expect(setReturnSite(' budgetier.example.com ')).toBe('https://budgetier.example.com');
  expect(returnSite()).toBe('https://budgetier.example.com');
  expect(callbackUrl(true)).toBe('https://budgetier.example.com/openrouter-return');
  setReturnSite('');
  expect(callbackUrl(true)).toBeNull();
  localStorage.removeItem('budgetier.assistant.returnSite');
});

test('the return page hands only OpenRouter’s answer on to the app', () => {
  expect(appLinkFor('https://budgetier.example.com/openrouter-return?code=abc&extra=x')).toBe('actualbudget://openrouter-cb?code=abc');
  expect(appLinkFor('https://example.com/budgetier/openrouter-return/?error=access_denied')).toBe('actualbudget://openrouter-cb?error=access_denied');
  expect(appLinkFor('https://budgetier.example.com/?code=abc')).toBeNull();
  expect(appLinkFor('https://budgetier.example.com/budget')).toBeNull();
});

test('a returning address only counts while a sign-in is waiting', async () => {
  expect(codeFromReturn('https://budget.example/?code=abc')).toBeNull();
  await startSignIn();
  expect(codeFromReturn('https://budget.example/?code=abc')).toEqual({ code: 'abc' });
  expect(codeFromReturn('actualbudget://openrouter-cb?code=xyz')).toEqual({ code: 'xyz' });
  expect(codeFromReturn('javascript:alert(1)?code=x')).toBeNull();
  expect(codeFromReturn('https://budget.example/?error=access_denied')).toEqual({ error: 'access_denied' });
  // A refusal ends that sign-in.
  expect(codeFromReturn('https://budget.example/?code=abc')).toBeNull();
});

test('OpenRouter errors read as plain sentences', () => {
  expect(errorMessage({ status: 401, body: {} })).toMatch(/didn’t accept the key/);
  expect(errorMessage({ status: 402, body: {} })).toMatch(/out of credits/);
  expect(errorMessage({ status: 404, body: { error: { message: 'No endpoints found matching your data policy (Zero data retention)' } } })).toMatch(
    /keeps no data/,
  );
});

test('settings and this month’s spending are kept on the device', () => {
  expect(getSettings()).toMatchObject({ zdr: true, sendNotes: false, maxSteps: 8, showButton: true });
  updateSettings({ model: 'vendor/model', monthlyLimitUsd: 2 });
  expect(JSON.parse(localStorage.getItem('budgetier.assistant')!)).toMatchObject({ model: 'vendor/model', monthlyLimitUsd: 2 });
  addSpend(0.25);
  addSpend(0.5);
  expect(getSpend().usd).toBeCloseTo(0.75);
});

test('receipt tools only work on receipts this phone has read', async () => {
  const added: Proposal[] = [];
  const ctx: ToolContext = { budgetType: 'envelope', sendNotes: false, proposals: [], addProposal: p => added.push(p) };
  const hide = toolByName('propose_hide_receipt')!;
  const link = toolByName('propose_link_receipt')!;
  const read = toolByName('read_receipt_email')!;

  // Nothing read yet: an id from the model (or an email) means nothing.
  expect(await hide.run({ message_id: 'm-1' }, ctx)).toMatchObject({ error: expect.stringMatching(/Unknown message_id/) });
  expect(await link.run({ message_id: 'm-1', transaction_ids: ['t-1'] }, ctx)).toMatchObject({ error: expect.stringMatching(/Unknown message_id/) });
  expect(await read.run({ message_id: 'm-1' }, ctx)).toMatchObject({ error: expect.stringMatching(/Unknown message_id/) });
  expect(await read.run({}, ctx)).toMatchObject({ error: expect.stringMatching(/Unknown message_id/) });

  const day = new Date().toISOString().slice(0, 10);
  const receipt = { messageId: 'm-1', kind: 'order' as const, merchant: 'Wayfair US', domain: 'paypal.com', orderId: null, date: day, total: 3815, subject: 'Wayfair US: $38.15 USD', label: null, count: null };
  saveState({ ...emptyState(), receipts: [receipt, { ...receipt, messageId: 'scan:1', source: 'scan' as const }] });
  expect(await link.run({ message_id: 'm-1', transaction_ids: [] }, ctx)).toMatchObject({ error: expect.stringMatching(/between 1 and 6/) });
  expect(await link.run({ message_id: 'm-1', transaction_ids: ['1', '2', '3', '4', '5', '6', '7'] }, ctx)).toMatchObject({ error: expect.stringMatching(/between 1 and 6/) });
  // A paper receipt has no email, and Gmail isn't set up in the tests.
  expect(await read.run({ message_id: 'scan:1' }, ctx)).toMatchObject({ error: expect.stringMatching(/scanned/) });
  expect(await read.run({ message_id: 'm-1' }, ctx)).toEqual({ error: 'Gmail is not available on this device.' });

  expect(await hide.run({ message_id: 'm-1', reason: 'A duplicate of the Wayfair email' }, ctx)).toMatchObject({ ok: true });
  expect(added).toEqual([
    expect.objectContaining({ kind: 'hide-receipt', messageId: 'm-1', title: expect.stringMatching(/^Hide Wayfair US \(.*38\.15.*\)$/), detail: `${day} · Wayfair US: $38.15 USD`, reason: 'A duplicate of the Wayfair email' }),
  ]);
});
