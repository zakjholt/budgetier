// @vitest-environment node
// The self-hosted helper: serving the web app with Actual's headers, Gmail's
// one-time connect, the encrypted files it keeps, its background check, and
// that only people signed in to the Actual server can use it. Google and the
// Actual server are stand-ins here.
import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, expect, test } from 'vitest';

import { createHelper } from '../server/helper.ts';
import { receiptQuery } from '../src/receipts/query.ts';

const receipts = encodeURIComponent(receiptQuery(null));

const GOOD = 'good-actual-token';
const PARTNER = 'partner-actual-token';
const API_KEY = 'actual_api-key-token';
const PASSWORD = 'password-login-token';
const REFRESH = 'refresh-token-from-google';
const REFRESH_SAM = 'refresh-token-for-sam';

/** The Actual server's logins, by token. */
const LOGINS: Record<string, { userId?: string; userName?: string }> = {
  [GOOD]: { userId: 'user-zak', userName: 'zak@example.com' },
  [PARTNER]: { userId: 'user-sam', userName: 'sam@example.com' },
  [API_KEY]: {},
  // A server with only its password has one login, with no user name.
  [PASSWORD]: { userId: 'user-password', userName: '' },
};

type Call = { url: string; init?: RequestInit };

function fakeGoogle() {
  const calls: Call[] = [];
  const messages: Record<string, { id: string; internalDate: string; payload: unknown }> = {};
  for (let i = 1; i <= 3; i++) {
    messages[`m${i}`] = { id: `m${i}`, internalDate: String(Date.now() - i * 86400000), payload: { mimeType: 'text/plain' } };
  }
  // Sam's own mailbox.
  const samMessages: typeof messages = {};
  for (let i = 1; i <= 2; i++) {
    samMessages[`s${i}`] = { id: `s${i}`, internalDate: String(Date.now() - i * 86400000), payload: { mimeType: 'text/plain' } };
  }
  const state = {
    refreshWorks: true,
    rateLimitOnce: false,
    users: [
      { id: 'user-zak', userName: 'zak@example.com', owner: false },
      { id: 'user-sam', userName: 'sam@example.com', owner: true },
    ] as Array<{ id: string; userName: string; owner: boolean }>,
  };
  const respond = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const bearer = (init?: RequestInit) => ((init?.headers ?? {}) as Record<string, string>).Authorization ?? '';
  const mailboxOf = (init?: RequestInit) => (bearer(init).includes('sam') ? samMessages : messages);
  const doFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith('/account/validate')) {
      const token = ((init?.headers ?? {}) as Record<string, string>)['x-actual-token'];
      const login = LOGINS[token];
      return login
        ? respond(200, { status: 'ok', data: { validated: true, ...login } })
        : respond(403, { status: 'error', reason: 'unauthorized' });
    }
    if (url.endsWith('/admin/users/')) {
      const token = ((init?.headers ?? {}) as Record<string, string>)['x-actual-token'];
      return LOGINS[token]?.userId ? respond(200, state.users) : respond(401, { status: 'error', reason: 'unauthorized' });
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(String(init?.body));
      if (body.get('grant_type') === 'authorization_code') {
        const sam = body.get('code') === 'sam-code';
        return respond(200, {
          access_token: sam ? 'access-sam-1' : 'access-1',
          refresh_token: sam ? REFRESH_SAM : REFRESH,
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/gmail.readonly',
        });
      }
      if (!state.refreshWorks) return respond(400, { error: 'invalid_grant' });
      return respond(200, { access_token: body.get('refresh_token') === REFRESH_SAM ? 'access-sam-2' : 'access-2', expires_in: 3600 });
    }
    if (url === 'https://oauth2.googleapis.com/revoke') return respond(200, {});
    if (url.endsWith('/gmail/v1/users/me/profile')) {
      return respond(200, { emailAddress: bearer(init).includes('sam') ? 'sam@example.com' : 'zak@example.com' });
    }
    if (url.includes('/gmail/v1/users/me/messages?')) {
      return respond(200, { messages: Object.keys(mailboxOf(init)).map(id => ({ id })) });
    }
    const one = /\/gmail\/v1\/users\/me\/messages\/([^?]+)\?format=full$/.exec(url);
    if (one) {
      if (state.rateLimitOnce) {
        state.rateLimitOnce = false;
        return respond(403, { error: { code: 403, errors: [{ reason: 'rateLimitExceeded' }] } });
      }
      const box = mailboxOf(init);
      return box[one[1]] ? respond(200, box[one[1]]) : respond(404, { error: { code: 404, message: 'Not Found' } });
    }
    if (url === 'https://openrouter.ai/api/v1/auth/keys') {
      const body = JSON.parse(String(init?.body)) as { code: string; code_verifier: string };
      return body.code === 'or-code' && body.code_verifier === 'the-verifier'
        ? respond(200, { key: 'sk-or-from-code' })
        : respond(403, { error: { message: 'Invalid code' } });
    }
    if (url.startsWith('https://openrouter.ai/api/v1/')) {
      const auth = ((init?.headers ?? {}) as Record<string, string>).authorization;
      return respond(200, { echo: url.slice('https://openrouter.ai/api/v1'.length), auth, body: init?.body ? JSON.parse(String(init.body)) : null });
    }
    if (url.startsWith('https://api.rentcast.io/v1/avm/value?')) {
      const key = ((init?.headers ?? {}) as Record<string, string>)['X-Api-Key'];
      if (key !== 'rc-key') return respond(401, { message: 'Invalid API key' });
      const address = new URL(url).searchParams.get('address');
      return respond(200, { price: 412000, priceRangeLow: 380000, priceRangeHigh: 445000, subjectProperty: { formattedAddress: address } });
    }
    return respond(500, { error: { message: `unexpected ${url}` } });
  }) as typeof fetch;
  return { calls, messages, samMessages, state, fetch: doFetch };
}

let dir: string;
let base: string;
let close: () => Promise<void>;
let google: ReturnType<typeof fakeGoogle>;
let helper: ReturnType<typeof createHelper>;

async function start() {
  google = fakeGoogle();
  helper = createHelper({
    staticDir: path.join(dir, 'dist'),
    dataDir: path.join(dir, 'data'),
    publicUrl: 'https://budgetier.example.test',
    actualServerUrl: 'https://actual.example.test',
    googleClientId: 'client-id',
    googleClientSecret: 'client-secret',
    secret: 'a-long-enough-test-secret',
    checkMinutes: 0,
    fetch: google.fetch,
    timing: { pace: 0, limitWait: 5, limitWaits: 2 },
    log: () => undefined,
  });
  const server = createServer((req, res) => void helper.handle(req, res));
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise(r => server.close(() => r()));
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'budgetier-helper-'));
  await (await import('node:fs/promises')).mkdir(path.join(dir, 'dist', 'static'), { recursive: true });
  await writeFile(path.join(dir, 'dist', 'index.html'), '<!doctype html><title>Budgetier</title>');
  await writeFile(path.join(dir, 'dist', 'static', 'index-Ab12Cd34.js'), 'console.log(1)');
  await start();
});

afterEach(async () => {
  helper.stop();
  await close();
  await rm(dir, { recursive: true, force: true });
});

const signedIn = { 'x-actual-token': GOOD };

const partner = { 'x-actual-token': PARTNER };

async function connect(headers: Record<string, string> = signedIn, code = 'the-code') {
  const res = await fetch(`${base}/api/gmail/connect`, { method: 'POST', headers });
  expect(res.status).toBe(200);
  const { url } = (await res.json()) as { url: string };
  const state = new URL(url).searchParams.get('state')!;
  const back = await fetch(`${base}/api/gmail/callback?code=${code}&state=${state}`, { redirect: 'manual' });
  return { url, back };
}

/** The encrypted files the helper keeps, by path under DATA_DIR. */
async function dataFiles() {
  const out: string[] = [];
  const walk = async (rel: string) => {
    for (const entry of await readdir(path.join(dir, 'data', rel), { withFileTypes: true }).catch(() => [])) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(next);
      else out.push(next);
    }
  };
  await walk('');
  return out.sort();
}

test('serves the web app with the headers Actual needs, and its own pages', async () => {
  const page = await fetch(`${base}/`);
  expect(page.status).toBe(200);
  expect(page.headers.get('cross-origin-opener-policy')).toBe('same-origin');
  expect(page.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
  expect(page.headers.get('cache-control')).toBe('no-cache');

  const built = await fetch(`${base}/static/index-Ab12Cd34.js`);
  expect(built.headers.get('content-type')).toMatch(/javascript/);
  expect(built.headers.get('cache-control')).toMatch(/immutable/);

  expect(await (await fetch(`${base}/receipts`)).text()).toContain('Budgetier');
  expect((await fetch(`${base}/missing.js`)).status).toBe(404);
  expect((await fetch(`${base}/..%2f..%2fetc%2fpasswd`)).status).toBe(404);
});

test('sends the app\'s files compressed when the browser accepts it', async () => {
  const { brotliDecompressSync, gunzipSync } = await import('node:zlib');
  const { get } = await import('node:http');
  // fetch() unpacks responses by itself, so read the raw bytes instead.
  const raw = (route: string, accept: string) =>
    new Promise<{ headers: Record<string, string | string[] | undefined>; body: Buffer }>((resolve, reject) => {
      get(`${base}${route}`, { headers: { 'accept-encoding': accept } }, res => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(parts) }));
      }).on('error', reject);
    });
  const big = 'const budget = 1;\n'.repeat(2000);
  await writeFile(path.join(dir, 'dist', 'static', 'big-Ef56Gh78.js'), big);
  await writeFile(path.join(dir, 'dist', 'icon.png'), Buffer.alloc(4096, 1));

  const br = await raw('/static/big-Ef56Gh78.js', 'gzip, br');
  expect(br.headers['content-encoding']).toBe('br');
  expect(br.headers.vary).toBe('accept-encoding');
  expect(br.headers['cross-origin-embedder-policy']).toBe('require-corp');
  expect(br.body.length).toBeLessThan(big.length / 10);
  expect(Number(br.headers['content-length'])).toBe(br.body.length);
  expect(brotliDecompressSync(br.body).toString()).toBe(big);

  const gz = await raw('/static/big-Ef56Gh78.js', 'gzip;q=1, br;q=0');
  expect(gz.headers['content-encoding']).toBe('gzip');
  expect(gunzipSync(gz.body).toString()).toBe(big);

  const plain = await fetch(`${base}/static/big-Ef56Gh78.js`, { headers: { 'accept-encoding': 'identity' } });
  expect(plain.headers.get('content-encoding')).toBeNull();
  expect(await plain.text()).toBe(big);

  // Pictures are already compressed, and tiny files aren't worth it.
  const icon = await fetch(`${base}/icon.png`, { headers: { 'accept-encoding': 'br' } });
  expect(icon.headers.get('content-encoding')).toBeNull();
  const small = await fetch(`${base}/static/index-Ab12Cd34.js`, { headers: { 'accept-encoding': 'br' } });
  expect(small.headers.get('content-encoding')).toBeNull();
});

test('only people signed in to the Actual server can use Gmail', async () => {
  expect(await (await fetch(`${base}/api/gmail/helper`)).json()).toEqual({ helper: true });
  for (const [route, method] of [
    ['/api/gmail/status', 'GET'],
    ['/api/gmail/connect', 'POST'],
    ['/api/gmail/v1/profile', 'GET'],
    ['/api/gmail/disconnect', 'POST'],
  ]) {
    const none = await fetch(`${base}${route}`, { method });
    expect(none.status).toBe(401);
    const wrong = await fetch(`${base}${route}`, { method, headers: { 'x-actual-token': 'nope' } });
    expect(wrong.status).toBe(401);
  }
  expect(google.calls.some(c => c.url.startsWith('https://oauth2') || c.url.includes('gmail'))).toBe(false);
});

test('connecting Gmail once keeps the sign-in encrypted, and the app reads through it', async () => {
  const { url, back } = await connect();
  const asked = new URL(url).searchParams;
  expect(asked.get('access_type')).toBe('offline');
  // Google always asks which account, for people who share a browser.
  expect(asked.get('prompt')).toBe('consent select_account');
  expect(asked.get('scope')).toBe('https://www.googleapis.com/auth/gmail.readonly');
  expect(asked.get('redirect_uri')).toBe('https://budgetier.example.test/api/gmail/callback');
  expect(back.status).toBe(302);
  expect(back.headers.get('location')).toBe('https://budgetier.example.test/?gmail=connected#/receipts');

  // The sign-in is on disk, in this login's own folder, but not readable.
  const files = await dataFiles();
  expect(files).toEqual([expect.stringMatching(/^users\/[0-9a-f]{32}\/gmail\.enc$/)]);
  expect(files[0]).not.toContain('user-zak');
  const saved = await readFile(path.join(dir, 'data', files[0]));
  expect(saved.toString('latin1')).not.toContain(REFRESH);
  expect(saved.toString('latin1')).not.toContain('zak@example.com');

  const status = (await (await fetch(`${base}/api/gmail/status`, { headers: signedIn })).json()) as { connected: boolean; email: string };
  expect(status).toMatchObject({ connected: true, email: 'zak@example.com' });

  expect(await (await fetch(`${base}/api/gmail/v1/profile`, { headers: signedIn })).json()).toEqual({ emailAddress: 'zak@example.com' });
  const list = (await (await fetch(`${base}/api/gmail/v1/messages?q=${receipts}`, { headers: signedIn })).json()) as { messages: unknown[] };
  expect(list.messages).toHaveLength(3);
  const since = encodeURIComponent(receiptQuery(1765000000));
  expect((await fetch(`${base}/api/gmail/v1/messages?q=${since}`, { headers: signedIn })).status).toBe(200);

  // A sign-in link can't be used twice.
  const again = await fetch(`${base}/api/gmail/callback?code=x&state=${asked.get('state')}`, { redirect: 'manual' });
  expect(again.headers.get('location')).toContain('gmail=expired');
});

test('the background check keeps emails ready, and a restart still reads them', async () => {
  await connect();
  google.state.rateLimitOnce = true;
  await helper.backgroundCheck();
  expect(helper.statusOf('user-zak').lastError).toBeNull();
  expect((await dataFiles()).some(f => f.endsWith('/messages.enc'))).toBe(true);

  // Restart with the same secret: emails come from what was kept, not from Google.
  helper.stop();
  await close();
  await start();
  const before = google.calls.length;
  const msg = (await (await fetch(`${base}/api/gmail/v1/messages/m2`, { headers: signedIn })).json()) as { id: string };
  expect(msg.id).toBe('m2');
  expect(google.calls.slice(before).some(c => c.url.includes('/messages/m2'))).toBe(false);
});

test('when Google takes the sign-in back, the app is told to connect again', async () => {
  await connect();
  google.state.refreshWorks = false;
  // Restart, so no short-lived access is left over.
  helper.stop();
  await close();
  google.state.refreshWorks = false;
  await start();
  google.state.refreshWorks = false;
  const res = await fetch(`${base}/api/gmail/v1/messages?q=${receipts}`, { headers: signedIn });
  expect(res.status).toBe(409);
  expect(((await res.json()) as { error: { status: string } }).error.status).toBe('HELPER_NOT_CONNECTED');
  expect(await dataFiles()).toEqual([]);
});

test('only the receipt search and the emails it found can be read', async () => {
  await connect();
  google.messages.other = { id: 'other', internalDate: String(Date.now()), payload: { mimeType: 'text/plain' } };
  for (const q of ['from:bank', 'in:anywhere', `${receiptQuery(null)} OR from:bank`, '']) {
    const res = await fetch(`${base}/api/gmail/v1/messages?q=${encodeURIComponent(q)}`, { headers: signedIn });
    expect(res.status).toBe(400);
  }
  // An email no receipt search turned up can't be opened, and Google isn't asked.
  const before = google.calls.length;
  expect((await fetch(`${base}/api/gmail/v1/messages/other`, { headers: signedIn })).status).toBe(404);
  expect(google.calls.slice(before).some(c => c.url.includes('/messages/other'))).toBe(false);
  // One the receipt search found can.
  await fetch(`${base}/api/gmail/v1/messages?q=${receipts}`, { headers: signedIn });
  const one = await fetch(`${base}/api/gmail/v1/messages/other`, { headers: signedIn });
  expect(one.status).toBe(200);
});

test('disconnecting revokes the sign-in and deletes what was kept', async () => {
  await connect();
  await helper.backgroundCheck();
  const res = await fetch(`${base}/api/gmail/disconnect`, { method: 'POST', headers: signedIn });
  expect(res.status).toBe(200);
  const revoke = google.calls.find(c => c.url === 'https://oauth2.googleapis.com/revoke');
  expect(String(revoke?.init?.body)).toContain(REFRESH);
  expect((await dataFiles()).filter(f => f.endsWith('.enc'))).toEqual([]);
  const status = (await (await fetch(`${base}/api/gmail/status`, { headers: signedIn })).json()) as { connected: boolean };
  expect(status.connected).toBe(false);
});

test('each login connects its own Gmail, and never sees or uses another’s', async () => {
  await connect();
  await helper.backgroundCheck();
  const get = (route: string, headers: Record<string, string>) => fetch(`${base}/api/gmail${route}`, { headers });
  const status = async (headers: Record<string, string>) =>
    (await (await get('/status', headers)).json()) as { connected: boolean; email: string | null; kept: number };

  // Sam's login sees nothing of Zak's Gmail.
  expect(await status(partner)).toMatchObject({ connected: false, email: null, kept: 0 });
  for (const route of ['/v1/profile', `/v1/messages?q=${receipts}`, '/v1/messages/m2']) {
    const res = await get(route, partner);
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).not.toContain('zak@example.com');
  }
  // Disconnecting from Sam's login leaves Zak's alone.
  await fetch(`${base}/api/gmail/disconnect`, { method: 'POST', headers: partner });
  expect(google.calls.some(c => c.url.endsWith('/revoke'))).toBe(false);
  expect(await status(signedIn)).toMatchObject({ connected: true, email: 'zak@example.com', kept: 3 });

  // Sam connects her own, and each login reads only its own mail.
  const { back } = await connect(partner, 'sam-code');
  expect(back.headers.get('location')).toContain('gmail=connected');
  expect(await status(partner)).toMatchObject({ connected: true, email: 'sam@example.com' });
  expect(await status(signedIn)).toMatchObject({ connected: true, email: 'zak@example.com' });
  const samList = (await (await get(`/v1/messages?q=${receipts}`, partner)).json()) as { messages: Array<{ id: string }> };
  expect(samList.messages.map(m => m.id)).toEqual(['s1', 's2']);
  const before = google.calls.length;
  expect((await get('/v1/messages/m1', partner)).status).toBe(404);
  expect(google.calls.slice(before).some(c => c.url.includes('/messages/m1'))).toBe(false);
  expect((await get('/v1/messages/s1', signedIn)).status).toBe(404);

  // The background check keeps each login's emails apart, in its own folder.
  await helper.backgroundCheck();
  expect(await status(partner)).toMatchObject({ kept: 2 });
  expect(await status(signedIn)).toMatchObject({ kept: 3 });
  const folders = new Set((await dataFiles()).map(f => f.split('/')[1]));
  expect(folders.size).toBe(2);

  // A restart keeps both apart too.
  helper.stop();
  await close();
  await start();
  expect(((await (await get('/v1/messages/s2', partner)).json()) as { id: string }).id).toBe('s2');
  expect((await get('/v1/messages/s2', signedIn)).status).toBe(404);

  // Zak disconnecting revokes only his sign-in.
  await fetch(`${base}/api/gmail/disconnect`, { method: 'POST', headers: signedIn });
  const revoked = google.calls.filter(c => c.url.endsWith('/revoke')).map(c => String(c.init?.body));
  expect(revoked).toEqual([expect.stringContaining(REFRESH)]);
  expect(revoked[0]).not.toContain(REFRESH_SAM);
  expect(await status(partner)).toMatchObject({ connected: true, email: 'sam@example.com' });
});

test('a sign-in that isn’t a login of its own (an API key) can’t use Gmail', async () => {
  await connect();
  const apiKey = { 'x-actual-token': API_KEY };
  for (const [route, method] of [
    ['/api/gmail/status', 'GET'],
    ['/api/gmail/connect', 'POST'],
    ['/api/gmail/v1/profile', 'GET'],
  ]) {
    const res = await fetch(`${base}${route}`, { method, headers: apiKey });
    expect(res.status).toBe(401);
  }
  // Server-wide keys still work for it.
  expect((await fetch(`${base}/api/assistant/status`, { headers: apiKey })).status).toBe(200);
});

/** Writes a file the way older versions kept the one server-wide Gmail. */
async function writeOldFile(name: string, value: unknown) {
  const key = scryptSync('a-long-enough-test-secret', 'budgetier-helper', 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  await mkdir(path.join(dir, 'data'), { recursive: true });
  await writeFile(path.join(dir, 'data', name), Buffer.concat([iv, cipher.getAuthTag(), body]));
}

async function writeOldConnection(email: string) {
  await writeOldFile('gmail.enc', { refreshToken: REFRESH, email, connectedAt: Date.now() - 86400000 });
  await writeOldFile('messages.enc', google.messages);
}

test('a Gmail connected before each login had its own goes to the login whose address it is', async () => {
  await writeOldConnection('zak@example.com');
  const status = async (headers: Record<string, string>) =>
    (await (await fetch(`${base}/api/gmail/status`, { headers })).json()) as { connected: boolean; email: string | null; kept: number };

  // Sam owns the server, but the Gmail address is Zak's user name: she never gets it.
  expect(await status(partner)).toMatchObject({ connected: false, email: null });
  expect(await dataFiles()).toEqual(['gmail.enc', 'messages.enc']);

  expect(await status(signedIn)).toMatchObject({ connected: true, email: 'zak@example.com', kept: 3 });
  const files = await dataFiles();
  expect(files).not.toContain('gmail.enc');
  expect(files).not.toContain('messages.enc');
  expect(files.filter(f => f.startsWith('users/'))).toHaveLength(2);
  expect(await status(partner)).toMatchObject({ connected: false });
});

test('an older Gmail with no matching user name goes to the server’s owner', async () => {
  google.state.users = [
    { id: 'user-zak', userName: 'zak', owner: true },
    { id: 'user-sam', userName: 'sam', owner: false },
  ];
  await writeOldConnection('zak.personal@example.com');
  const status = async (headers: Record<string, string>) =>
    (await (await fetch(`${base}/api/gmail/status`, { headers })).json()) as { connected: boolean; email: string | null };
  expect(await status(partner)).toMatchObject({ connected: false });
  expect(await status(signedIn)).toMatchObject({ connected: true, email: 'zak.personal@example.com' });
});

test('on a server with only its password, its login keeps the older Gmail', async () => {
  google.state.users = [];
  await writeOldConnection('zak@example.com');
  const res = await fetch(`${base}/api/gmail/status`, { headers: { 'x-actual-token': PASSWORD } });
  expect(await res.json()).toMatchObject({ connected: true, email: 'zak@example.com', kept: 3 });
  expect(await dataFiles()).not.toContain('gmail.enc');
});

test('the assistant’s OpenRouter key stays on the server, encrypted, and requests go through it', async () => {
  const post = (route: string, body?: unknown, headers: Record<string, string> = signedIn) =>
    fetch(`${base}/api/assistant${route}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

  expect((await fetch(`${base}/api/assistant/status`)).status).toBe(401);
  expect((await post('/key', { key: 'sk-or-x' }, {})).status).toBe(401);
  expect(await (await fetch(`${base}/api/assistant/status`, { headers: signedIn })).json()).toEqual({ available: true, stored: false });
  expect((await post('/proxy', { path: '/key', method: 'GET' })).status).toBe(409);

  // Signing in with OpenRouter: the code is traded for a key on the server.
  expect((await post('/exchange', { code: 'wrong', verifier: 'the-verifier' })).status).toBe(403);
  expect(await (await post('/exchange', { code: 'or-code', verifier: 'the-verifier' })).json()).toEqual({ stored: true });
  const saved = await readFile(path.join(dir, 'data', 'assistant.enc'));
  expect(saved.toString('latin1')).not.toContain('sk-or-from-code');

  // Requests carry the key; only OpenRouter's chat, key and model paths are allowed.
  const chat = (await (await post('/proxy', { path: '/chat/completions', method: 'POST', body: { model: 'm' } })).json()) as Record<string, unknown>;
  expect(chat).toEqual({ echo: '/chat/completions', auth: 'Bearer sk-or-from-code', body: { model: 'm' } });
  expect(((await (await post('/proxy', { path: '/models?supported_parameters=tools', method: 'GET' })).json()) as { echo: string }).echo).toBe(
    '/models?supported_parameters=tools',
  );
  for (const bad of ['/auth/keys', '/../../evil', '//evil.example/x', '/keys']) {
    expect((await post('/proxy', { path: bad, method: 'POST' })).status).toBe(400);
  }

  // A pasted key replaces it, and survives a restart.
  await post('/key', { key: 'sk-or-pasted' });
  helper.stop();
  await close();
  await start();
  const again = (await (await post('/proxy', { path: '/key', method: 'GET' })).json()) as { auth: string };
  expect(again.auth).toBe('Bearer sk-or-pasted');

  expect(await (await post('/key/delete')).json()).toEqual({ stored: false });
  expect(await (await fetch(`${base}/api/assistant/status`, { headers: signedIn })).json()).toEqual({ available: true, stored: false });
});

test('Home values’ RentCast key stays on the server, encrypted, and only value estimates go through it', async () => {
  const post = (route: string, body?: unknown, headers: Record<string, string> = signedIn) =>
    fetch(`${base}/api/homevalues${route}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

  expect((await fetch(`${base}/api/homevalues/status`)).status).toBe(401);
  expect((await post('/key', { key: 'rc-key' }, {})).status).toBe(401);
  expect(await (await fetch(`${base}/api/homevalues/status`, { headers: signedIn })).json()).toEqual({ available: true, stored: false });
  expect((await post('/value', { address: '1 Main St, Austin, TX 78701' })).status).toBe(409);

  expect((await post('/key', { key: 'not a key' })).status).toBe(400);
  expect(await (await post('/key', { key: 'rc-key' })).json()).toEqual({ stored: true });
  const saved = await readFile(path.join(dir, 'data', 'rentcast.enc'));
  expect(saved.toString('latin1')).not.toContain('rc-key');

  const answer = (await (await post('/value', { address: '1 Main St, Austin, TX 78701' })).json()) as { price: number; subjectProperty: { formattedAddress: string } };
  expect(answer.price).toBe(412000);
  expect(answer.subjectProperty.formattedAddress).toBe('1 Main St, Austin, TX 78701');
  expect((await post('/value', {})).status).toBe(400);

  // It survives a restart, and can be removed.
  helper.stop();
  await close();
  await start();
  expect((await post('/value', { address: '1 Main St' })).status).toBe(200);
  expect(await (await post('/key/delete')).json()).toEqual({ stored: false });
  expect((await post('/value', { address: '1 Main St' })).status).toBe(409);
});
