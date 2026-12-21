// Budgetier's self-hosted helper. It serves the web app (with the two headers
// Actual's engine needs), and keeps Gmail connected for it:
//
// - Each login on the Actual server connects its own Gmail, through Google's
//   web sign-in. The long-lived Google sign-in it gets back is kept in
//   DATA_DIR/users/<login>/, encrypted with BUDGETIER_SECRET, and is only
//   ever sent to Google. One login never sees or uses another's.
// - On a timer it reads receipt emails from each connected Gmail and keeps
//   them (encrypted, with that login's sign-in) so the app can match them as
//   soon as it opens.
// - The app reads Gmail through /api/gmail/v1, which answers from what was
//   kept for the signed-in login or asks Google. Only someone signed in to the
//   Actual server named in ACTUAL_SERVER_URL can use it: every request
//   carries their Actual token, and the helper asks that server whose it is.
// - It keeps the assistant's OpenRouter key (encrypted, like Gmail's sign-in)
//   and passes the app's requests on to OpenRouter, so the browser never
//   holds the key. Only BUDGETIER_SECRET and ACTUAL_SERVER_URL are needed.
// - It keeps Home values' RentCast key the same way, and asks RentCast for a
//   home's value estimate when the app sends an address.
//
// Written as plain TypeScript that Node runs directly (no build step).
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlib, gzip } from 'node:zlib';

import { isReceiptQuery, receiptQuery } from '../src/receipts/query.ts';

export type HelperConfig = {
  staticDir: string;
  dataDir: string;
  publicUrl: string;
  actualServerUrl: string;
  googleClientId: string;
  googleClientSecret: string;
  secret: string;
  checkMinutes: number;
  /** For tests: Google's and the Actual server's answers. */
  fetch?: typeof fetch;
  /** For tests: shorter waits. */
  timing?: { pace: number; limitWait: number; limitWaits: number };
  log?: (line: string) => void;
};

/** One login's Gmail sign-in. userId is missing only in a connection made before each login had its own. */
type Saved = { refreshToken: string; email: string; connectedAt: number; userId?: string };
type GmailMessage = { id: string; internalDate?: string; [key: string]: unknown };
type Kept = Record<string, GmailMessage>;
type Status = { lastCheck: number | null; lastError: string | null; checking: boolean };

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const OPENROUTER = 'https://openrouter.ai/api/v1';
const RENTCAST = 'https://api.rentcast.io/v1';
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
/** Emails older than this are dropped from what's kept. */
const KEEP_DAYS = 120;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
};

/** Files worth compressing: text, and the engine's WebAssembly and SQLite files. */
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.wasm', '.txt', '.sql', '.sqlite']);
const brotli = promisify(brotliCompress);
const gzipped = promisify(gzip);

/** Picks br, then gzip, from what the browser says it accepts. */
export function pickEncoding(accept: string | string[] | undefined): 'br' | 'gzip' | null {
  const listed = (Array.isArray(accept) ? accept.join(',') : (accept ?? ''))
    .split(',')
    .map(part => part.trim().split(';'))
    .filter(([, q]) => !q || Number(q.trim().replace(/^q=/, '')) > 0)
    .map(([name]) => name.trim().toLowerCase());
  if (listed.includes('br')) return 'br';
  if (listed.includes('gzip')) return 'gzip';
  return null;
}

/** Actual's engine runs SQLite with shared memory, which needs these on every page. */
const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export function missingSettings(config: HelperConfig) {
  const missing: string[] = [];
  if (!config.publicUrl) missing.push('PUBLIC_URL');
  if (!config.actualServerUrl) missing.push('ACTUAL_SERVER_URL');
  if (!config.googleClientId) missing.push('GOOGLE_CLIENT_ID');
  if (!config.googleClientSecret) missing.push('GOOGLE_CLIENT_SECRET');
  if (!config.secret || config.secret.length < 16) missing.push('BUDGETIER_SECRET (16 characters or more)');
  return missing;
}

export function createHelper(config: HelperConfig) {
  const doFetch = config.fetch ?? fetch;
  const timing = config.timing ?? { pace: 250, limitWait: 61000, limitWaits: 4 };
  const log = config.log ?? ((line: string) => console.log(`[budgetier] ${line}`));
  const publicUrl = config.publicUrl.replace(/\/+$/, '');
  const actualUrl = config.actualServerUrl.replace(/\/+$/, '');
  const redirectUri = `${publicUrl}/api/gmail/callback`;
  const key = config.secret ? scryptSync(config.secret, 'budgetier-helper', 32) : null;

  // ---- Encrypted files in DATA_DIR ----

  const file = (name: string) => path.join(config.dataDir, name);

  async function readSecret<T>(name: string): Promise<T | null> {
    if (!key) return null;
    let raw: Buffer;
    try {
      raw = await readFile(file(name));
    } catch {
      return null;
    }
    try {
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
      return JSON.parse(plain.toString('utf8')) as T;
    } catch {
      log(`${name} couldn't be read with this BUDGETIER_SECRET; connect Gmail again.`);
      return null;
    }
  }

  async function writeSecret(name: string, value: unknown) {
    if (!key) throw new Error('BUDGETIER_SECRET is not set.');
    await mkdir(path.dirname(file(name)), { recursive: true });
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    const tmp = file(`${name}.tmp`);
    await writeFile(tmp, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 });
    await rename(tmp, file(name));
  }

  // ---- Who may use it: people signed in to the Actual server ----

  // Each Actual login has its own Gmail connection. The Actual server says
  // who a token belongs to; Gmail routes need that login's id.
  type Login = { userId: string | null; userName: string | null };
  const validTokens = new Map<string, { login: Login; until: number }>();

  async function signedIn(req: IncomingMessage): Promise<Login | null> {
    const token = req.headers['x-actual-token'];
    if (typeof token !== 'string' || !token) return null;
    const known = validTokens.get(token);
    if (known && known.until > Date.now()) return known.login;
    try {
      const res = await doFetch(`${actualUrl}/account/validate`, { headers: { 'x-actual-token': token } });
      const body = (await res.json().catch(() => ({}))) as {
        status?: string;
        data?: { validated?: boolean; userId?: unknown; userName?: unknown };
      };
      if (res.ok && body.status === 'ok' && body.data?.validated) {
        const login: Login = {
          userId: typeof body.data.userId === 'string' && body.data.userId ? body.data.userId : null,
          userName: typeof body.data.userName === 'string' ? body.data.userName : null,
        };
        if (validTokens.size > 200) validTokens.clear();
        validTokens.set(token, { login, until: Date.now() + 5 * 60 * 1000 });
        return login;
      }
    } catch (e) {
      log(`couldn't reach the Actual server at ${actualUrl}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return null;
  }

  // ---- One Gmail connection per login ----

  type Mailbox = {
    /** The folder name: a hash of the login's id, so ids never become paths. */
    id: string;
    userId: string;
    saved: Saved | null | undefined;
    access: { token: string; until: number } | null;
    kept: Kept | null;
    status: Status;
    /** Ids that receipt searches returned: the only emails that can be fetched besides the kept ones. */
    receiptIds: Set<string>;
    saveTimer: ReturnType<typeof setTimeout> | null;
  };

  const mailboxes = new Map<string, Mailbox>();

  function mailboxId(userId: string) {
    return createHash('sha256').update(`budgetier-login:${userId}`).digest('hex').slice(0, 32);
  }

  function mailboxFor(userId: string) {
    const id = mailboxId(userId);
    let box = mailboxes.get(id);
    if (!box) {
      box = {
        id,
        userId,
        saved: undefined,
        access: null,
        kept: null,
        status: { lastCheck: null, lastError: null, checking: false },
        receiptIds: new Set(),
        saveTimer: null,
      };
      mailboxes.set(id, box);
    }
    return box;
  }

  const gmailFile = (box: Mailbox) => path.join('users', box.id, 'gmail.enc');
  const messagesFile = (box: Mailbox) => path.join('users', box.id, 'messages.enc');

  async function connection(box: Mailbox) {
    if (box.saved === undefined) box.saved = await readSecret<Saved>(gmailFile(box));
    return box.saved;
  }

  /** Every login with Gmail connected, for the background check. */
  async function connectedMailboxes() {
    const found: Mailbox[] = [];
    let names: string[] = [];
    try {
      names = await readdir(file('users'));
    } catch {
      return found;
    }
    for (const name of names) {
      if (!/^[0-9a-f]{32}$/.test(name)) continue;
      let box = mailboxes.get(name);
      if (!box) {
        const saved = await readSecret<Saved>(path.join('users', name, 'gmail.enc'));
        if (!saved?.userId) continue;
        box = mailboxFor(saved.userId);
        box.saved = saved;
      }
      if (await connection(box)) found.push(box);
    }
    return found;
  }

  // ---- A connection made before each login had its own ----

  // Older versions kept one Gmail connection for the whole server, in
  // gmail.enc and messages.enc. It goes to the login it most likely belongs
  // to: the one whose user name is that Gmail address, or else the server's
  // owner, or else (a server with only its password) the password's login.
  // Nobody else ever sees it.
  let legacyDone = false;
  let claiming: Promise<void> | null = null;

  async function claimLegacy(login: Login, token: string) {
    if (legacyDone || !login.userId) return;
    claiming ??= tryClaimLegacy(login, token).finally(() => {
      claiming = null;
    });
    await claiming;
  }

  async function tryClaimLegacy(login: Login, token: string) {
    const exists = await stat(file('gmail.enc')).catch(() => null);
    if (!exists) {
      legacyDone = true;
      return;
    }
    const legacy = await readSecret<Saved>('gmail.enc');
    if (!legacy?.email || !login.userId) return;
    type ServerUser = { id?: unknown; userName?: unknown; owner?: unknown };
    let users: ServerUser[] | null = null;
    try {
      const res = await doFetch(`${actualUrl}/admin/users/`, { headers: { 'x-actual-token': token } });
      const body = (await res.json().catch(() => null)) as unknown;
      if (res.ok && Array.isArray(body)) users = body as ServerUser[];
    } catch {
      // Ask again on a later request.
    }
    if (!users) return;
    const list: ServerUser[] = users;
    const address = legacy.email.toLowerCase();
    const named = list.find(u => typeof u.userName === 'string' && u.userName.toLowerCase() === address);
    const owner = list.find(u => u.owner === true);
    const target = named?.id ?? owner?.id ?? (list.length === 0 && login.userName === '' ? login.userId : null);
    if (target !== login.userId) return;
    const box = mailboxFor(login.userId);
    if (!(await connection(box))) {
      box.saved = { ...legacy, userId: login.userId };
      await writeSecret(gmailFile(box), box.saved);
      const messages = await readSecret<Kept>('messages.enc');
      if (messages) {
        box.kept = messages;
        await writeSecret(messagesFile(box), messages);
      }
      log('the Gmail connection made before logins had their own now belongs to the login that made it');
    }
    await rm(file('gmail.enc'), { force: true });
    await rm(file('messages.enc'), { force: true });
    legacyDone = true;
  }

  // ---- Google sign-in ----

  class NotConnected extends Error {}

  async function accessToken(box: Mailbox) {
    const current = await connection(box);
    if (!current) throw new NotConnected('Gmail isn\'t connected for your login yet.');
    if (box.access && box.access.until > Date.now()) return box.access.token;
    const res = await doFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        refresh_token: current.refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
    if (!res.ok || !body.access_token) {
      if (body.error === 'invalid_grant') {
        // Google took the sign-in back (it was removed, or the password changed).
        await forget(box);
        box.status.lastError = 'Google ended the Gmail connection. Connect Gmail again.';
        throw new NotConnected(box.status.lastError);
      }
      throw new Error(`Google sign-in answered ${res.status}${body.error_description ? `: ${body.error_description}` : ''}`);
    }
    box.access = { token: body.access_token, until: Date.now() + ((body.expires_in ?? 3600) - 60) * 1000 };
    return box.access.token;
  }

  async function forget(box: Mailbox) {
    if (box.saveTimer) clearTimeout(box.saveTimer);
    box.saveTimer = null;
    box.saved = null;
    box.access = null;
    box.kept = {};
    box.receiptIds.clear();
    await rm(file(gmailFile(box)), { force: true });
    await rm(file(messagesFile(box)), { force: true });
  }

  // Sign-ins started by a login on the Actual server, waiting for Google.
  // The callback comes from Google with no Actual token, so the state says
  // whose sign-in it is.
  const pending = new Map<string, { until: number; userId: string }>();

  function connectUrl(userId: string) {
    const state = randomBytes(24).toString('base64url');
    const now = Date.now();
    for (const [s, entry] of pending) if (entry.until < now) pending.delete(s);
    pending.set(state, { until: now + 10 * 60 * 1000, userId });
    const params = new URLSearchParams({
      client_id: config.googleClientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPE,
      access_type: 'offline',
      // Always show the account list, so someone sharing a browser picks
      // their own Google account rather than the one already signed in.
      prompt: 'consent select_account',
      include_granted_scopes: 'false',
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  }

  async function finishConnect(query: URLSearchParams) {
    const state = query.get('state') ?? '';
    const entry = pending.get(state);
    pending.delete(state);
    if (!entry || entry.until < Date.now()) return 'expired';
    if (query.get('error')) return query.get('error') === 'access_denied' ? 'denied' : 'google';
    const code = query.get('code');
    if (!code) return 'google';
    const res = await doFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        code,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error_description?: string;
    };
    if (!res.ok || !body.access_token) {
      log(`Google sign-in answered ${res.status}${body.error_description ? `: ${body.error_description}` : ''}`);
      return 'google';
    }
    if (!(body.scope ?? '').split(' ').includes(SCOPE)) return 'scope';
    if (!body.refresh_token) return 'google';
    const profile = await doFetch(`${GMAIL}/profile`, { headers: { Authorization: `Bearer ${body.access_token}` } });
    const me = (await profile.json().catch(() => ({}))) as { emailAddress?: string };
    if (!profile.ok || !me.emailAddress) return 'google';
    const box = mailboxFor(entry.userId);
    // A different account replaces this login's old one, and what was kept from it.
    const before = await connection(box);
    if (before && before.email !== me.emailAddress) {
      box.kept = {};
      box.receiptIds.clear();
      await rm(file(messagesFile(box)), { force: true });
    }
    box.saved = { refreshToken: body.refresh_token, email: me.emailAddress, connectedAt: Date.now(), userId: entry.userId };
    box.access = { token: body.access_token, until: Date.now() + ((body.expires_in ?? 3600) - 60) * 1000 };
    await writeSecret(gmailFile(box), box.saved);
    box.status.lastError = null;
    log('Gmail connected for one login');
    if (config.checkMinutes > 0) setTimeout(() => void backgroundCheck(box), 2000);
    return 'connected';
  }

  async function disconnect(box: Mailbox) {
    const current = await connection(box);
    if (current) {
      // Google ends a revoked sign-in for every login that connected the
      // same Gmail account, so it is only revoked when no other login uses it.
      const others = (await connectedMailboxes()).filter(other => other.id !== box.id);
      const shared = others.some(other => other.saved?.email.toLowerCase() === current.email.toLowerCase());
      if (!shared) {
        await doFetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: current.refreshToken }),
        }).catch(() => undefined);
      }
    }
    await forget(box);
    box.status.lastError = null;
    box.status.lastCheck = null;
    log('Gmail disconnected for one login');
  }

  // ---- Emails kept for the app, per login ----

  async function keptMessages(box: Mailbox) {
    box.kept ??= (await readSecret<Kept>(messagesFile(box))) ?? {};
    return box.kept;
  }

  function saveKeptSoon(box: Mailbox) {
    if (box.saveTimer) return;
    box.saveTimer = setTimeout(() => {
      box.saveTimer = null;
      if (box.kept && box.saved) void writeSecret(messagesFile(box), box.kept).catch(e => log(`couldn't save emails: ${String(e)}`));
    }, 500);
  }

  async function flushBox(box: Mailbox) {
    if (box.saveTimer) {
      clearTimeout(box.saveTimer);
      box.saveTimer = null;
    }
    if (box.kept && box.saved) await writeSecret(messagesFile(box), box.kept);
  }

  async function flush() {
    for (const box of mailboxes.values()) await flushBox(box);
  }

  function prune(messages: Kept) {
    const cutoff = Date.now() - KEEP_DAYS * 24 * 3600 * 1000;
    for (const [id, msg] of Object.entries(messages)) {
      if (Number(msg.internalDate) && Number(msg.internalDate) < cutoff) delete messages[id];
    }
  }

  /** Asks Gmail for one login, waiting out its per-minute limit a few times. */
  async function gmail(box: Mailbox, pathAndQuery: string) {
    let waits = 0;
    for (;;) {
      const token = await accessToken(box);
      const res = await doFetch(`${GMAIL}${pathAndQuery}`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 401) box.access = null;
      if ((res.status === 429 || res.status === 403) && waits < timing.limitWaits) {
        const body = await res.clone().json().catch(() => null);
        if (res.status === 429 || /rateLimitExceeded|RATE_LIMIT_EXCEEDED/.test(JSON.stringify(body))) {
          waits++;
          await sleep(timing.limitWait);
          continue;
        }
      }
      return res;
    }
  }

  function rememberReceipts(box: Mailbox, ids: string[]) {
    for (const id of ids) {
      box.receiptIds.delete(id);
      box.receiptIds.add(id);
    }
    while (box.receiptIds.size > 5000) box.receiptIds.delete(box.receiptIds.values().next().value as string);
  }

  /** Reads new receipt emails for one login, or for every connected login. */
  async function backgroundCheck(only?: Mailbox) {
    const boxes = only ? [only] : await connectedMailboxes();
    for (const box of boxes) await checkMailbox(box);
  }

  async function checkMailbox(box: Mailbox) {
    const { status } = box;
    if (status.checking || !(await connection(box))) return;
    status.checking = true;
    try {
      const messages = await keptMessages(box);
      const ids: string[] = [];
      let page: string | undefined;
      do {
        const params = new URLSearchParams({ q: receiptQuery(null), maxResults: '100' });
        if (page) params.set('pageToken', page);
        const res = await gmail(box, `/messages?${params}`);
        const body = (await res.json().catch(() => ({}))) as {
          messages?: Array<{ id: string }>;
          nextPageToken?: string;
          error?: { message?: string };
        };
        if (!res.ok) throw new Error(`Gmail answered ${res.status}${body.error?.message ? `: ${body.error.message}` : ''}`);
        ids.push(...(body.messages ?? []).map(m => m.id));
        rememberReceipts(box, (body.messages ?? []).map(m => m.id));
        page = body.nextPageToken;
      } while (page && ids.length < 300);
      let added = 0;
      for (const id of ids) {
        if (messages[id]) continue;
        const res = await gmail(box, `/messages/${encodeURIComponent(id)}?format=full`);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          throw new Error(`Gmail answered ${res.status}${body.error?.message ? `: ${body.error.message}` : ''}`);
        }
        messages[id] = (await res.json()) as GmailMessage;
        added++;
        if (added % 20 === 0) saveKeptSoon(box);
        await sleep(timing.pace);
      }
      prune(messages);
      await flushBox(box);
      status.lastError = null;
      if (added) log(`kept ${added} new emails for one login (${Object.keys(messages).length} in all)`);
    } catch (e) {
      status.lastError = e instanceof Error ? e.message : String(e);
      if (!(e instanceof NotConnected)) log(`background check stopped for one login: ${status.lastError}`);
      await flushBox(box).catch(() => undefined);
    } finally {
      status.lastCheck = Date.now();
      status.checking = false;
    }
  }

  /** For tests and the log: how one login's last check went. */
  function statusOf(userId: string) {
    return mailboxFor(userId).status;
  }

  // ---- HTTP ----

  function json(res: ServerResponse, code: number, body: unknown) {
    res.writeHead(code, { ...ISOLATION, 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  function googleError(res: ServerResponse, code: number, status: string, message: string) {
    json(res, code, { error: { code, status, message } });
  }

  async function forward(res: ServerResponse, upstream: Response) {
    const body = await upstream.text();
    res.writeHead(upstream.status, { ...ISOLATION, 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(body);
  }

  async function gmailApi(box: Mailbox, res: ServerResponse, url: URL) {
    const rest = url.pathname.slice('/api/gmail/v1'.length);
    const current = await connection(box);
    if (!current) return googleError(res, 409, 'HELPER_NOT_CONNECTED', 'Gmail isn\'t connected for your login yet.');
    try {
      if (rest === '/profile') return json(res, 200, { emailAddress: current.email });
      if (rest === '/messages') {
        // Only the app's receipt search goes through; the rest of the
        // mailbox stays out of reach.
        const q = url.searchParams.get('q') ?? '';
        if (!isReceiptQuery(q)) return googleError(res, 400, 'INVALID_ARGUMENT', 'Only the receipt search is allowed.');
        const params = new URLSearchParams({ q });
        const max = Number(url.searchParams.get('maxResults'));
        if (Number.isInteger(max) && max > 0) params.set('maxResults', String(Math.min(max, 500)));
        const page = url.searchParams.get('pageToken');
        if (page) params.set('pageToken', page);
        const upstream = await gmail(box, `/messages?${params}`);
        const body = await upstream.text();
        if (upstream.ok) {
          try {
            rememberReceipts(box, ((JSON.parse(body) as { messages?: Array<{ id: string }> }).messages ?? []).map(m => m.id));
          } catch {
            // Not JSON: nothing to remember.
          }
        }
        res.writeHead(upstream.status, { ...ISOLATION, 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(body);
        return;
      }
      const one = /^\/messages\/([A-Za-z0-9_-]+)$/.exec(rest);
      if (one) {
        const messages = await keptMessages(box);
        const found = messages[one[1]];
        if (found) return json(res, 200, found);
        // Only emails this login's receipt search turned up can be opened.
        if (!box.receiptIds.has(one[1])) return googleError(res, 404, 'NOT_FOUND', 'Not found');
        const upstream = await gmail(box, `/messages/${one[1]}?format=full`);
        if (upstream.ok) {
          const msg = (await upstream.json()) as GmailMessage;
          messages[msg.id] = msg;
          saveKeptSoon(box);
          return json(res, 200, msg);
        }
        return forward(res, upstream);
      }
      return googleError(res, 404, 'NOT_FOUND', 'Not found');
    } catch (e) {
      if (e instanceof NotConnected) return googleError(res, 409, 'HELPER_NOT_CONNECTED', e.message);
      return googleError(res, 502, 'HELPER_ERROR', e instanceof Error ? e.message : String(e));
    }
  }

  // ---- The assistant's OpenRouter key ----

  type AssistantKey = { key: string; savedAt: number };
  let assistantKey: AssistantKey | null | undefined;
  async function savedAssistantKey() {
    if (assistantKey === undefined) assistantKey = await readSecret<AssistantKey>('assistant.enc');
    return assistantKey;
  }

  async function readJson(req: IncomingMessage, limit = 2_000_000): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > limit) throw new Error('Request too large.');
      chunks.push(chunk as Buffer);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  }

  // Only these OpenRouter paths can be reached through the helper.
  const ASSISTANT_PATHS = [/^\/chat\/completions$/, /^\/key$/, /^\/endpoints\/zdr$/, /^\/models(\?[A-Za-z0-9_=&.-]*)?$/];

  async function assistantApi(req: IncomingMessage, res: ServerResponse, route: string) {
    const fail = (code: number, message: string) => json(res, code, { error: { code, message } });
    if (route === '/api/assistant/status' && req.method === 'GET') {
      return json(res, 200, { available: !!key && !!actualUrl, stored: !!key && !!(await savedAssistantKey()) });
    }
    if (!key) return fail(503, 'The server is missing BUDGETIER_SECRET (16 characters or more).');
    if (route === '/api/assistant/key' && req.method === 'POST') {
      const body = await readJson(req);
      const value = typeof body.key === 'string' ? body.key.trim() : '';
      if (!value || value.length > 500) return fail(400, 'That doesn’t look like an API key.');
      assistantKey = { key: value, savedAt: Date.now() };
      await writeSecret('assistant.enc', assistantKey);
      log('assistant key saved');
      return json(res, 200, { stored: true });
    }
    if (route === '/api/assistant/key/delete' && req.method === 'POST') {
      assistantKey = null;
      await rm(file('assistant.enc'), { force: true });
      log('assistant key removed');
      return json(res, 200, { stored: false });
    }
    if (route === '/api/assistant/exchange' && req.method === 'POST') {
      const body = await readJson(req);
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      const verifier = typeof body.verifier === 'string' ? body.verifier : '';
      if (!code || !verifier) return fail(400, 'The sign-in code is missing.');
      const upstream = await doFetch(`${OPENROUTER}/auth/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
      });
      const answer = (await upstream.json().catch(() => ({}))) as { key?: string; error?: { message?: string } };
      if (!upstream.ok || !answer.key) {
        return fail(upstream.status === 200 ? 502 : upstream.status, answer.error?.message ?? 'OpenRouter didn’t accept the code. Start the sign-in again.');
      }
      assistantKey = { key: answer.key, savedAt: Date.now() };
      await writeSecret('assistant.enc', assistantKey);
      log('assistant connected to OpenRouter');
      return json(res, 200, { stored: true });
    }
    if (route === '/api/assistant/proxy' && req.method === 'POST') {
      const saved = await savedAssistantKey();
      if (!saved) return fail(409, 'Connect OpenRouter in Settings first.');
      const body = await readJson(req);
      const target = typeof body.path === 'string' ? body.path : '';
      const method = body.method === 'GET' ? 'GET' : 'POST';
      if (!ASSISTANT_PATHS.some(re => re.test(target))) return fail(400, 'That request isn’t allowed.');
      const upstream = await doFetch(`${OPENROUTER}${target}`, {
        method,
        headers: { authorization: `Bearer ${saved.key}`, 'content-type': 'application/json', 'x-title': 'Budgetier' },
        body: method === 'POST' ? JSON.stringify(body.body ?? {}) : undefined,
      });
      return forward(res, upstream);
    }
    return fail(404, 'Not found');
  }

  // ---- Home values' RentCast key ----

  type RentCastKey = { key: string; savedAt: number };
  let rentCastKey: RentCastKey | null | undefined;
  async function savedRentCastKey() {
    if (rentCastKey === undefined) rentCastKey = await readSecret<RentCastKey>('rentcast.enc');
    return rentCastKey;
  }

  async function homeValuesApi(req: IncomingMessage, res: ServerResponse, route: string) {
    const fail = (code: number, message: string) => json(res, code, { error: { code, message } });
    if (route === '/api/homevalues/status' && req.method === 'GET') {
      return json(res, 200, { available: !!key && !!actualUrl, stored: !!key && !!(await savedRentCastKey()) });
    }
    if (!key) return fail(503, 'The server is missing BUDGETIER_SECRET (16 characters or more).');
    if (route === '/api/homevalues/key' && req.method === 'POST') {
      const body = await readJson(req, 10_000);
      const value = typeof body.key === 'string' ? body.key.trim() : '';
      if (!value || value.length > 200 || /\s/.test(value)) return fail(400, 'That doesn’t look like a RentCast API key.');
      rentCastKey = { key: value, savedAt: Date.now() };
      await writeSecret('rentcast.enc', rentCastKey);
      log('RentCast key saved');
      return json(res, 200, { stored: true });
    }
    if (route === '/api/homevalues/key/delete' && req.method === 'POST') {
      rentCastKey = null;
      await rm(file('rentcast.enc'), { force: true });
      log('RentCast key removed');
      return json(res, 200, { stored: false });
    }
    if (route === '/api/homevalues/value' && req.method === 'POST') {
      const saved = await savedRentCastKey();
      if (!saved) return fail(409, 'Add your RentCast API key first.');
      const body = await readJson(req, 10_000);
      const address = typeof body.address === 'string' ? body.address.trim() : '';
      if (!address || address.length > 300) return fail(400, 'Enter the home’s address.');
      const upstream = await doFetch(`${RENTCAST}/avm/value?${new URLSearchParams({ address })}`, {
        headers: { 'X-Api-Key': saved.key, accept: 'application/json' },
      });
      return forward(res, upstream);
    }
    return fail(404, 'Not found');
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
    const route = url.pathname;
    // Lets the app know it is running on a server with the helper. Says nothing else.
    if (route === '/api/gmail/helper' && req.method === 'GET') return json(res, 200, { helper: true });

    if (route === '/api/gmail/callback' && req.method === 'GET') {
      let outcome = 'google';
      try {
        outcome = await finishConnect(url.searchParams);
      } catch (e) {
        log(`Gmail sign-in failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      res.writeHead(302, { ...ISOLATION, location: `${publicUrl}/?gmail=${encodeURIComponent(outcome)}#/receipts`, 'cache-control': 'no-store' });
      return res.end();
    }

    const login = await signedIn(req);
    if (!login) {
      return googleError(res, 401, 'BUDGETIER_SIGN_IN', 'Sign in to your Actual server to use Gmail here.');
    }

    if (route.startsWith('/api/assistant/')) return assistantApi(req, res, route);
    if (route.startsWith('/api/homevalues/')) return homeValuesApi(req, res, route);

    // Gmail belongs to one login. A sign-in the Actual server can't say
    // whose it is (an API key) can't use it.
    if (!login.userId) {
      return googleError(res, 401, 'BUDGETIER_SIGN_IN', 'Sign in with your own login on your Actual server to use Gmail here.');
    }
    await claimLegacy(login, req.headers['x-actual-token'] as string).catch(e =>
      log(`couldn't move the older Gmail connection: ${e instanceof Error ? e.message : String(e)}`),
    );
    const box = mailboxFor(login.userId);

    if (route === '/api/gmail/status' && req.method === 'GET') {
      const current = await connection(box);
      return json(res, 200, {
        connected: !!current,
        email: current?.email ?? null,
        lastCheck: box.status.lastCheck,
        lastError: box.status.lastError,
        kept: current ? Object.keys(await keptMessages(box)).length : 0,
        everyMinutes: config.checkMinutes,
      });
    }
    if (route === '/api/gmail/connect' && req.method === 'POST') {
      const missing = missingSettings(config);
      if (missing.length) {
        return googleError(res, 503, 'HELPER_NOT_SET_UP', `The server is missing ${missing.join(', ')}.`);
      }
      return json(res, 200, { url: connectUrl(login.userId) });
    }
    if (route === '/api/gmail/disconnect' && req.method === 'POST') {
      await disconnect(box);
      return json(res, 200, { connected: false });
    }
    if (route === '/api/gmail/check' && req.method === 'POST') {
      await backgroundCheck(box);
      return json(res, 200, { lastCheck: box.status.lastCheck, lastError: box.status.lastError });
    }
    if (route.startsWith('/api/gmail/v1/') && req.method === 'GET') return gmailApi(box, res, url);
    return googleError(res, 404, 'NOT_FOUND', 'Not found');
  }

  async function staticFile(req: IncomingMessage, res: ServerResponse, url: URL) {
    const root = path.resolve(config.staticDir);
    let relative: string;
    try {
      relative = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, ISOLATION);
      return res.end();
    }
    let target = path.resolve(root, `.${relative}`);
    if (target !== root && !target.startsWith(root + path.sep)) {
      res.writeHead(404, ISOLATION);
      return res.end();
    }
    let info = await stat(target).catch(() => null);
    if (info?.isDirectory()) {
      target = path.join(target, 'index.html');
      info = await stat(target).catch(() => null);
    }
    if (!info) {
      // Unknown paths without a file extension are the app's own pages.
      if (path.extname(relative)) {
        res.writeHead(404, ISOLATION);
        return res.end();
      }
      target = path.join(root, 'index.html');
      info = await stat(target).catch(() => null);
      if (!info) {
        res.writeHead(404, ISOLATION);
        return res.end();
      }
    }
    const ext = path.extname(target).toLowerCase();
    const name = path.basename(target);
    // Built files with a content hash in their name never change.
    const hashed = /[-.][A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(name) && name !== 'index.html';
    const headers: Record<string, string> = {
      ...ISOLATION,
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    };
    const encoding = COMPRESSIBLE.has(ext) && info.size > 1024 ? pickEncoding(req.headers['accept-encoding']) : null;
    if (COMPRESSIBLE.has(ext)) headers.vary = 'accept-encoding';
    if (encoding) {
      const body = await compressed(target, info.mtimeMs, encoding);
      res.writeHead(200, { ...headers, 'content-encoding': encoding, 'content-length': String(body.length) });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    res.writeHead(200, { ...headers, 'content-length': String(info.size) });
    if (req.method === 'HEAD') return res.end();
    createReadStream(target).pipe(res);
  }

  // Compressed copies are made once per file and kept in memory: the web
  // app's own files come to a few megabytes this way.
  const packed = new Map<string, { mtime: number; body: Promise<Buffer> }>();
  function compressed(file: string, mtime: number, encoding: 'br' | 'gzip') {
    const key = `${encoding}:${file}`;
    const kept = packed.get(key);
    if (kept && kept.mtime === mtime) return kept.body;
    const body = readFile(file).then(raw =>
      encoding === 'br'
        ? brotli(raw, {
            params: {
              [zlib.BROTLI_PARAM_QUALITY]: 9,
              [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length,
            },
          })
        : gzipped(raw, { level: 9 }),
    );
    body.catch(() => packed.delete(key));
    packed.set(key, { mtime, body });
    return body;
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, ISOLATION);
        return res.end();
      }
      return await staticFile(req, res, url);
    } catch (e) {
      log(`request failed: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) googleError(res, 500, 'HELPER_ERROR', 'Something went wrong on the server.');
      else res.end();
    }
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  function start() {
    if (config.checkMinutes > 0) {
      setTimeout(() => void backgroundCheck(), 60 * 1000).unref?.();
      timer = setInterval(() => void backgroundCheck(), config.checkMinutes * 60 * 1000);
      timer.unref?.();
    }
  }
  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { handle, start, stop, backgroundCheck: () => backgroundCheck(), flush, statusOf };
}
