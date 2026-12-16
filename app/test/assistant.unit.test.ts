// The assistant's OpenRouter sign-in pieces and spending count, without a budget.
import { codeFromReturn, createPkce, errorMessage, resetConnectionForTests, startSignIn } from '../src/assistant/openrouter';
import { addSpend, getSettings, getSpend, resetAssistantSettings, updateSettings } from '../src/assistant/settings';

afterEach(() => {
  resetConnectionForTests();
  resetAssistantSettings();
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
  const withCode = new URL(await startSignIn(false));
  expect(withCode.origin + withCode.pathname).toBe('https://openrouter.ai/auth');
  expect(withCode.searchParams.get('code_challenge_method')).toBe('S256');
  expect(withCode.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(withCode.searchParams.has('callback_url')).toBe(false);

  const back = new URL(await startSignIn(true));
  expect(back.searchParams.get('callback_url')).toBe(`${location.origin}${location.pathname}`);
});

test('a returning address only counts while a sign-in is waiting', async () => {
  expect(codeFromReturn('https://budget.example/?code=abc')).toBeNull();
  await startSignIn(true);
  expect(codeFromReturn('https://budget.example/?code=abc')).toBe('abc');
  expect(codeFromReturn('actualbudget://openrouter-cb?code=xyz')).toBe('xyz');
  expect(codeFromReturn('javascript:alert(1)?code=x')).toBeNull();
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
