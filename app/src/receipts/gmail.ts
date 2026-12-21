// Reads receipt emails from the person's Gmail with Gmail's REST API, using a
// read-only access token. On Android the token comes from Google's own
// sign-in on the phone (the GmailAuth plugin in mobile/android); it lasts an
// hour and is never stored by this app.
//
// On the web, when Budgetier is served by its self-hosted helper (server/),
// the app reads Gmail through that helper instead: the helper holds the
// Google sign-in, and the app proves who it is with its Actual sign-in.
import { Capacitor, registerPlugin } from '@capacitor/core';

import { htmlToText } from './parse';
import type { ReceiptEmail } from './parse';

type GmailAuthPlugin = {
  authorize(options: { interactive: boolean; account?: string }): Promise<{ accessToken: string }>;
  clearToken(options: { token: string }): Promise<void>;
};

const GmailAuth = registerPlugin<GmailAuthPlugin>('GmailAuth');

export type TokenProvider = {
  /** account: the Gmail address this login connected, when it has one. */
  get(interactive: boolean, account?: string | null): Promise<string>;
  clear(token: string): Promise<void>;
};

const nativeProvider: TokenProvider = {
  async get(interactive, account) {
    return (await GmailAuth.authorize({ interactive, ...(account ? { account } : {}) })).accessToken;
  },
  async clear(token) {
    await GmailAuth.clearToken({ token });
  },
};

let override: TokenProvider | null = null;

/** For tests: supply tokens without the phone's sign-in. */
export function setTokenProvider(provider: TokenProvider | null) {
  override = provider;
}

// ---- The self-hosted helper (web only) ----

const HELPER = '/api/gmail';
let helper = false;
const helperListeners = new Set<() => void>();

/** True when this web app is served by Budgetier's self-hosted helper. */
export function usingHelper() {
  return helper && !override;
}

/** For tests: pretend the helper is (or isn't) there. */
export function setHelperForTests(value: boolean) {
  helper = value;
  helperListeners.forEach(l => l());
}

export function subscribeGmailAvailable(listener: () => void) {
  helperListeners.add(listener);
  return () => helperListeners.delete(listener);
}

let detecting: Promise<boolean> | null = null;

/** Looks once for the helper. Only on the web; the phone apps sign in to Google themselves. */
export function detectHelper() {
  detecting ??= lookForHelper();
  return detecting;
}

async function lookForHelper() {
  if (Capacitor.isNativePlatform() || typeof fetch !== 'function' || typeof location === 'undefined') return false;
  if (!/^https?:$/.test(location.protocol)) return false;
  try {
    const res = await fetch(`${HELPER}/helper`, { headers: { accept: 'application/json' } });
    const body = res.ok ? ((await res.json()) as { helper?: boolean }) : null;
    if (body?.helper) {
      helper = true;
      helperListeners.forEach(l => l());
    }
  } catch {
    // No helper; Gmail stays off on the web.
  }
  return helper;
}

/**
 * The Actual sign-in this browser has. Actual's engine keeps it in the
 * browser's own storage ("actual" database), which this page can read.
 */
export function actualToken(): Promise<string | null> {
  return new Promise(resolve => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const open = indexedDB.open('actual');
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const req = db.transaction(['asyncStorage'], 'readonly').objectStore('asyncStorage').get('user-token');
        req.onsuccess = () => {
          db.close();
          resolve(typeof req.result === 'string' ? req.result : null);
        };
        req.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    };
  });
}

/** A request to the helper, signed with the Actual sign-in. */
export async function helperFetch(route: string, init: RequestInit = {}) {
  const token = await actualToken();
  if (!token) throw new NeedsSignIn('Sign in to your Actual server first.');
  return fetch(`${HELPER}${route}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), 'x-actual-token': token, accept: 'application/json' },
  });
}

const helperProvider: TokenProvider = {
  async get() {
    const token = await actualToken();
    if (!token) throw new Error('Sign in to your Actual server first.');
    return token;
  },
  async clear() {},
};

export function gmailAvailable() {
  return !!override || helper || Capacitor.isPluginAvailable('GmailAuth');
}

function provider() {
  if (override) return override;
  if (helper) return helperProvider;
  if (!Capacitor.isPluginAvailable('GmailAuth')) throw new Error('Gmail sign-in is only in the Android app for now.');
  return nativeProvider;
}

export class NeedsSignIn extends Error {}

/**
 * A short in-memory log of Gmail sign-in and request problems, shown on the
 * Receipts screen to help find setup issues. It holds Google's answers and
 * which access the token has, never the token or any email content, and it
 * is gone when the app closes.
 */
export type GmailLogEntry = { at: number; text: string };
const log: GmailLogEntry[] = [];
const logListeners = new Set<() => void>();
let logSnapshot: GmailLogEntry[] = [];

export function gmailLog(text: string) {
  log.push({ at: Date.now(), text });
  if (log.length > 40) log.splice(0, log.length - 40);
  logSnapshot = [...log];
  logListeners.forEach(l => l());
}

export function gmailLogEntries() {
  return logSnapshot;
}

export function subscribeGmailLog(listener: () => void) {
  logListeners.add(listener);
  return () => logListeners.delete(listener);
}

export function clearGmailLog() {
  log.length = 0;
  logSnapshot = [];
  logListeners.forEach(l => l());
}

/** Which access a token has, from Google's token info (no token in the log). */
async function describeToken(token: string) {
  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
    const info = (await res.json()) as { scope?: string; azp?: string; aud?: string; expires_in?: string; error_description?: string };
    if (!res.ok) return `token info answered ${res.status}${info.error_description ? `: ${info.error_description}` : ''}`;
    return `token scopes: ${info.scope ?? '(none)'}; client: ${info.azp ?? info.aud ?? '?'}; expires in ${info.expires_in ?? '?'}s`;
  } catch (e) {
    return `token info failed: ${e instanceof Error ? e.message : String(e)}`;
  }
}

type GoogleError = {
  error?: {
    message?: string;
    status?: string;
    errors?: Array<{ reason?: string }>;
    details?: Array<{ reason?: string }>;
  };
};

/** What a failed Gmail request means, in words that say what to do. */
export function gmailProblem(status: number, body: unknown): { kind: 'expired' | 'scope' | 'busy' | 'disabled' | 'other'; message: string } {
  const error = (body as GoogleError | null)?.error;
  const reasons = [
    error?.status,
    ...(error?.errors ?? []).map(e => e.reason),
    ...(error?.details ?? []).map(d => d.reason),
  ].filter(Boolean) as string[];
  const has = (...names: string[]) => names.some(n => reasons.includes(n));
  if (status === 401) return { kind: 'expired', message: 'Gmail needs to be connected again.' };
  if (has('SERVICE_DISABLED', 'accessNotConfigured') || /has not been used|is disabled/i.test(error?.message ?? '')) {
    return {
      kind: 'disabled',
      message:
        'The Gmail API is turned off in your Google Cloud project. Enable it under APIs & Services → Library → Gmail API, wait a few minutes, then check again.',
    };
  }
  if (has('ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientPermissions') || /insufficient authentication scopes/i.test(error?.message ?? '')) {
    return {
      kind: 'scope',
      message: 'Google didn\'t give read access to Gmail. Connect Gmail again and tick the box to let Budgetier read your email.',
    };
  }
  if (/metadata scope/i.test(error?.message ?? '')) {
    return {
      kind: 'other',
      message:
        'Google gave this app only email metadata access, which can\'t search or read emails. Remove the gmail.metadata scope under Data Access in Google Cloud, remove Budgetier\'s access at myaccount.google.com → Security → Your connections to third-party apps, then connect Gmail again.',
    };
  }
  if (status === 429 || has('RATE_LIMIT_EXCEEDED', 'rateLimitExceeded', 'userRateLimitExceeded')) {
    return {
      kind: 'busy',
      message: 'Gmail is still limiting how fast the app can read. What was read so far is kept; check again in a few minutes to read the rest.',
    };
  }
  const detail = error?.message ? `: ${error.message}` : '';
  return { kind: 'other', message: `Gmail answered ${status}${detail}` };
}

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

/**
 * Gmail limits how much one person's app can ask for per minute (each email
 * read costs part of it). Reads are spaced out, and when Gmail says the
 * limit is reached, the check waits for the next minute and carries on.
 * Tests shorten these.
 */
export const gmailTiming = { pace: 250, limitWait: 61000, limitWaits: 4 };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export class Gmail {
  private token: string | null = null;
  private limitWaits = 0;

  /** Called while waiting out Gmail's per-minute limit. */
  onWait: ((seconds: number) => void) | null = null;

  /**
   * account: the Gmail address the signed-in login connected. The phone is
   * asked for that account only, so another login's Gmail is never used.
   */
  constructor(
    private interactive: boolean,
    private account: string | null = null,
  ) {}

  private async authorized(): Promise<string> {
    if (!this.token) {
      try {
        this.token = await provider().get(this.interactive, this.account);
        gmailLog(`signed in (${this.interactive ? 'with' : 'without'} asking)`);
      } catch (e) {
        const code = (e as { code?: string } | null)?.code;
        const message = e instanceof Error ? e.message : String(e);
        gmailLog(`sign-in failed${code ? ` [${code}]` : ''}: ${message}`);
        throw new NeedsSignIn(message);
      }
    }
    return this.token;
  }

  private async get<T>(path: string, attempt = 0): Promise<T> {
    const token = await this.authorized();
    const viaHelper = usingHelper();
    const res = viaHelper
      ? await fetch(`${HELPER}/v1${path}`, { headers: { 'x-actual-token': token, accept: 'application/json' } })
      : await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) return (await res.json()) as T;
    const body = await res.json().catch(() => null);
    if (viaHelper) {
      const status = (body as GoogleError | null)?.error?.status;
      const message = (body as GoogleError | null)?.error?.message ?? `Your server answered ${res.status}`;
      if (status === 'HELPER_NOT_CONNECTED' || status === 'BUDGETIER_SIGN_IN') {
        gmailLog(`server: ${message}`);
        throw new NeedsSignIn(message);
      }
      if (status === 'HELPER_ERROR') {
        gmailLog(`server: ${message}`);
        throw new Error(message);
      }
    }
    const problem = gmailProblem(res.status, body);
    const firstProblem = attempt === 0 && this.limitWaits === 0;
    const endpoint = path.split('?')[0].replace(/\/messages\/[^/]+$/, '/messages/<id>');
    const params = path.includes('?') ? ` (${[...new URLSearchParams(path.split('?')[1]).keys()].join(', ')})` : '';
    gmailLog(`GET ${endpoint}${params} → ${res.status} ${problem.kind}: ${JSON.stringify((body as GoogleError | null)?.error ?? body)}`);
    if (firstProblem && !viaHelper) gmailLog(await describeToken(token));
    if ((problem.kind === 'expired' || problem.kind === 'scope') && attempt === 0) {
      // An expired token, or one without Gmail read access (the box on
      // Google's consent screen left unticked): drop it and ask Google for a
      // new one once.
      await provider().clear(token).catch(() => {});
      this.token = null;
      return this.get(path, attempt + 1);
    }
    if (problem.kind === 'busy' && this.limitWaits < gmailTiming.limitWaits) {
      this.limitWaits++;
      gmailLog(`waiting ${Math.round(gmailTiming.limitWait / 1000)}s for Gmail's per-minute limit`);
      this.onWait?.(Math.round(gmailTiming.limitWait / 1000));
      await sleep(gmailTiming.limitWait);
      return this.get(path, attempt + 1);
    }
    if (problem.kind === 'scope') throw new NeedsSignIn(problem.message);
    throw new Error(problem.message);
  }

  async profile() {
    return this.get<{ emailAddress: string }>('/profile');
  }

  async search(query: string, limit = 300) {
    const ids: string[] = [];
    let page: string | undefined;
    do {
      const params = new URLSearchParams({ q: query, maxResults: '100' });
      if (page) params.set('pageToken', page);
      const res = await this.get<{ messages?: Array<{ id: string }>; nextPageToken?: string }>(`/messages?${params}`);
      ids.push(...(res.messages ?? []).map(m => m.id));
      page = res.nextPageToken;
    } while (page && ids.length < limit);
    gmailLog(`search found ${ids.length} emails`);
    return ids.slice(0, limit);
  }

  async message(id: string): Promise<ReceiptEmail> {
    const msg = await this.get<GmailMessage>(`/messages/${encodeURIComponent(id)}?format=full`);
    const header = (name: string) => msg.payload?.headers?.find(h => h.name.toLowerCase() === name)?.value ?? '';
    let text: string;
    try {
      const html = findPart(msg.payload, 'text/html');
      const plain = findPart(msg.payload, 'text/plain');
      text = html ? htmlToText(html) : (plain ?? msg.snippet ?? '');
    } catch (e) {
      // One badly made email mustn't stop every check after it: read what
      // Gmail's summary says instead.
      gmailLog(`couldn't read the body of one email: ${e instanceof Error ? e.message : String(e)}`);
      text = msg.snippet ?? '';
    }
    return {
      id: msg.id,
      subject: header('subject'),
      from: header('from'),
      date: Number(msg.internalDate) || Date.parse(header('date')) || Date.now(),
      text,
    };
  }

  /** One email as Gmail has it, for reading inside the app. */
  async preview(id: string): Promise<EmailPreview> {
    const msg = await this.get<GmailMessage>(`/messages/${encodeURIComponent(id)}?format=full`);
    const header = (name: string) => msg.payload?.headers?.find(h => h.name.toLowerCase() === name)?.value ?? '';
    return {
      id: msg.id,
      subject: header('subject'),
      from: header('from'),
      date: Number(msg.internalDate) || Date.parse(header('date')) || Date.now(),
      html: findPart(msg.payload, 'text/html'),
      text: findPart(msg.payload, 'text/plain') ?? msg.snippet ?? '',
    };
  }
}

export type EmailPreview = { id: string; subject: string; from: string; date: number; html: string | null; text: string };

type GmailPart = {
  mimeType?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { data?: string };
  parts?: GmailPart[];
};
type GmailMessage = { id: string; internalDate?: string; snippet?: string; payload?: GmailPart };

function findPart(part: GmailPart | undefined, type: string): string | null {
  if (!part) return null;
  if (part.mimeType === type && part.body?.data) return decodeBase64Url(part.body.data);
  for (const child of part.parts ?? []) {
    const found = findPart(child, type);
    if (found != null) return found;
  }
  return null;
}

export function decodeBase64Url(data: string) {
  const b64 = data.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export { receiptQuery } from './query';
