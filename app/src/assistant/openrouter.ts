// The assistant's connection to OpenRouter: where the API key is kept, how
// requests reach OpenRouter, and the sign-in that gets a key.
//
// Where the key lives:
// - In the phone apps, in the Keychain (iOS) or the Android Keystore, through
//   the app's own SecretStore plugin. Requests go straight to OpenRouter.
// - On the web, when Budgetier is served by its self-hosted helper, on that
//   server, encrypted with BUDGETIER_SECRET. The browser never holds it; its
//   requests go through the helper, signed with the Actual sign-in.
// - Otherwise, in this browser's storage, which the settings screen says.
import { Capacitor, CapacitorHttp } from '@capacitor/core';

import { hasSecretStore, SecretStore } from '../platform/secretStore';
import { actualToken, detectHelper } from '../receipts/gmail';

export const OPENROUTER_API = 'https://openrouter.ai/api/v1';
const OPENROUTER_AUTH = 'https://openrouter.ai/auth';
const KEY_NAME = 'openrouter-key';
const BROWSER_KEY = 'budgetier.assistant.key';
const PKCE_KEY = 'budgetier.assistant.pkce';
/** Where OpenRouter sends the phone apps back to, through the app's URL scheme. */
export const NATIVE_CALLBACK = 'actualbudget://openrouter-cb';
/** The page on the hosted web app that hands OpenRouter's code to the phone app. */
export const RETURN_PAGE = 'openrouter-return';
const RETURN_SITE_KEY = 'budgetier.assistant.returnSite';

export type KeyPlace = 'device' | 'server' | 'browser';

export type ApiResponse = { status: number; body: unknown };
export type OpenRouterRequest = { method: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal };
export type Transport = (path: string, init: OpenRouterRequest) => Promise<ApiResponse>;

let transportOverride: Transport | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());

export function subscribeConnection(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For tests: answer OpenRouter's requests without the network. */
export function setTransportForTests(transport: Transport | null) {
  transportOverride = transport;
  notify();
}

// ---- Where the key is kept ----

let placeCache: Promise<KeyPlace> | null = null;

export function keyPlace(): Promise<KeyPlace> {
  placeCache ??= (async () => {
    if (hasSecretStore()) return 'device';
    if (await detectHelper()) {
      try {
        const res = await helper('/status');
        const body = (await res.json()) as { available?: boolean };
        if (res.ok && body.available) return 'server';
      } catch {
        // Fall back to this browser.
      }
    }
    return 'browser';
  })();
  return placeCache;
}

async function helper(route: string, init: RequestInit = {}) {
  const token = await actualToken();
  if (!token) throw new Error('Sign in to your Actual server first.');
  return fetch(`/api/assistant${route}`, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      'x-actual-token': token,
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Whether an OpenRouter key is saved for this device or server. */
export async function isConnected(): Promise<boolean> {
  if (transportOverride) return true;
  const place = await keyPlace();
  if (place === 'device') return !!(await SecretStore.get({ key: KEY_NAME })).value;
  if (place === 'server') {
    const res = await helper('/status');
    const body = (await res.json().catch(() => ({}))) as { stored?: boolean };
    return !!body.stored;
  }
  return !!browserStorage()?.getItem(BROWSER_KEY);
}

export async function saveKey(key: string) {
  const trimmed = key.trim();
  if (!trimmed) throw new Error('The key is empty.');
  const place = await keyPlace();
  if (place === 'device') await SecretStore.set({ key: KEY_NAME, value: trimmed });
  else if (place === 'server') {
    const res = await helper('/key', { method: 'POST', body: JSON.stringify({ key: trimmed }) });
    if (!res.ok) throw new Error(await problem(res));
  } else browserStorage()?.setItem(BROWSER_KEY, trimmed);
  notify();
}

export async function forgetKey() {
  const place = await keyPlace();
  if (place === 'device') await SecretStore.remove({ key: KEY_NAME });
  else if (place === 'server') await helper('/key/delete', { method: 'POST' });
  else browserStorage()?.removeItem(BROWSER_KEY);
  notify();
}

async function problem(res: Response) {
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string };
  const message = typeof body.error === 'string' ? body.error : body.error?.message;
  return message || `The server answered ${res.status}.`;
}

// ---- Requests ----

/** A request to OpenRouter's API, from wherever the key is kept. */
export async function openRouter(path: string, init: OpenRouterRequest): Promise<ApiResponse> {
  if (transportOverride) return transportOverride(path, init);
  const place = await keyPlace();
  if (place === 'server') {
    const res = await helper('/proxy', {
      method: 'POST',
      body: JSON.stringify({ path, method: init.method, body: init.body }),
      signal: init.signal,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  const key =
    place === 'device' ? (await SecretStore.get({ key: KEY_NAME })).value : browserStorage()?.getItem(BROWSER_KEY);
  if (!key) throw new NotConnected();
  const headers: Record<string, string> = {
    authorization: `Bearer ${key}`,
    'content-type': 'application/json',
    'x-title': 'Budgetier',
  };
  if (place === 'device') {
    // Native requests don't depend on OpenRouter's browser (CORS) headers.
    const res = await CapacitorHttp.request({ url: `${OPENROUTER_API}${path}`, method: init.method, headers, data: init.body });
    let body: unknown = res.data;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        // Leave it as text.
      }
    }
    return { status: res.status, body };
  }
  const res = await fetch(`${OPENROUTER_API}${path}`, {
    method: init.method,
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

export class NotConnected extends Error {
  constructor() {
    super('Connect OpenRouter in Settings first.');
  }
}

/** The message in an error answer from OpenRouter, or a plain one. */
export function errorMessage(response: ApiResponse) {
  const body = response.body as { error?: { message?: string; metadata?: { raw?: string } } } | null;
  const message = body?.error?.message;
  if (response.status === 401) return 'OpenRouter didn’t accept the key. Connect again in Settings.';
  if (response.status === 402) return 'Your OpenRouter account is out of credits.';
  if (response.status === 429) return 'OpenRouter is busy or the key hit its rate limit. Try again in a minute.';
  if (message && /data policy|zero data retention|zdr/i.test(message)) {
    return 'No provider of this model keeps no data. Pick another model, or turn off “Only providers that keep no data” in Settings.';
  }
  return message ? `OpenRouter: ${message}` : `OpenRouter answered ${response.status}.`;
}

export type KeyInfo = { usageMonthly: number | null; limit: number | null; limitRemaining: number | null; limitReset: string | null };

/** What OpenRouter says about the key: this month's use and its own limit. */
export async function keyInfo(): Promise<KeyInfo | null> {
  const res = await openRouter('/key', { method: 'GET' });
  if (res.status !== 200) return null;
  const data = ((res.body as { data?: Record<string, unknown> } | null)?.data ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  return {
    usageMonthly: num(data.usage_monthly),
    limit: num(data.limit),
    limitRemaining: num(data.limit_remaining),
    limitReset: typeof data.limit_reset === 'string' ? data.limit_reset : null,
  };
}

// ---- Sign-in with OpenRouter (OAuth with PKCE) ----

function base64Url(bytes: Uint8Array) {
  let text = '';
  bytes.forEach(b => (text += String.fromCharCode(b)));
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function createPkce() {
  const random = new Uint8Array(32);
  crypto.getRandomValues(random);
  const verifier = base64Url(random);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: base64Url(digest) };
}

type Pending = { verifier: string; at: number; callback: string | null };

function savePending(pending: Pending) {
  browserStorage()?.setItem(PKCE_KEY, JSON.stringify(pending));
}

function takePending(): Pending | null {
  const storage = browserStorage();
  let pending: Pending | null = null;
  try {
    pending = JSON.parse(storage?.getItem(PKCE_KEY) ?? 'null') as Pending | null;
  } catch {
    pending = null;
  }
  // OpenRouter's codes last a few minutes; an old sign-in isn't finished.
  if (pending && Date.now() - pending.at > 30 * 60 * 1000) pending = null;
  return pending;
}

function clearPending() {
  browserStorage()?.removeItem(PKCE_KEY);
}

/**
 * The phone's Budgetier web address (the self-hosted web app), cleaned up to
 * its https origin and path, or null when it isn't one OpenRouter can return
 * to. Kept on this phone only.
 */
export function cleanSite(text: string): string | null {
  let trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^[a-z]+:\/\//i.test(trimmed)) trimmed = `https://${trimmed}`;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function returnSite(): string | null {
  return cleanSite(browserStorage()?.getItem(RETURN_SITE_KEY) ?? '');
}

/** Saves the web address the phone comes back through; empty forgets it. */
export function setReturnSite(text: string): string | null {
  const site = cleanSite(text);
  if (site) browserStorage()?.setItem(RETURN_SITE_KEY, site);
  else browserStorage()?.removeItem(RETURN_SITE_KEY);
  notify();
  return site;
}

/**
 * Where OpenRouter should send this app back to, or null to have OpenRouter
 * show a code to paste instead.
 *
 * OpenRouter documents only https and localhost return addresses, and a
 * return straight to the app's own actualbudget:// address left people on
 * OpenRouter's site. So the phone apps come back through a page on the
 * hosted web app, when this phone knows its address: the page hands the code
 * on to actualbudget://openrouter-cb. Without one they use the code.
 *
 * The web app comes back to itself when it is served over https or from this
 * computer; over plain http on a home network, OpenRouter may refuse the
 * address, so it uses the code too.
 */
export function callbackUrl(native = Capacitor.isNativePlatform()): string | null {
  if (native) {
    const site = returnSite();
    return site ? `${site}/${RETURN_PAGE}` : null;
  }
  if (typeof location === 'undefined') return null;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (location.protocol !== 'https:' && !(location.protocol === 'http:' && local)) return null;
  // The app's screens live after the # in the address, which OpenRouter
  // doesn't keep, so it comes back to the page the app is served from.
  return `${location.origin}${location.pathname}`;
}

export type SignIn = {
  url: string;
  /** 'return' when OpenRouter sends the browser back here; 'code' when it shows a code to paste. */
  mode: 'return' | 'code';
};

/**
 * Starts a sign-in: the address of OpenRouter's page and how it ends. With
 * `useCode`, OpenRouter shows a code to copy back into the app even where it
 * could come back by itself.
 */
export async function startSignIn(useCode = false): Promise<SignIn> {
  const { verifier, challenge } = await createPkce();
  const callback = useCode ? null : callbackUrl();
  savePending({ verifier, at: Date.now(), callback });
  const params = new URLSearchParams({ code_challenge: challenge, code_challenge_method: 'S256', key_label: 'Budgetier' });
  if (callback) params.set('callback_url', callback);
  return { url: `${OPENROUTER_AUTH}?${params}`, mode: callback ? 'return' : 'code' };
}

/** Whether a sign-in that ends with a code to paste was started a little while ago. */
export function waitingForCode(): boolean {
  const pending = takePending();
  return !!pending && pending.callback === null;
}

/** Forgets a sign-in that was started but not finished. */
export function cancelSignIn() {
  clearPending();
}

/** Trades the code OpenRouter gave for a key, and keeps the key. */
export async function finishSignIn(code: string) {
  const pending = takePending();
  if (!pending) throw new Error('Start the sign-in again: this one has expired.');
  const trimmed = code.trim();
  if (!trimmed) throw new Error('The code is empty.');
  const place = await keyPlace();
  if (place === 'server') {
    const res = await helper('/exchange', { method: 'POST', body: JSON.stringify({ code: trimmed, verifier: pending.verifier }) });
    if (!res.ok) throw new Error(await problem(res));
  } else {
    const body = { code: trimmed, code_verifier: pending.verifier, code_challenge_method: 'S256' };
    let status: number;
    let data: unknown;
    if (place === 'device') {
      const res = await CapacitorHttp.request({
        url: `${OPENROUTER_API}/auth/keys`,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        data: body,
      });
      status = res.status;
      data = typeof res.data === 'string' ? JSON.parse(res.data || 'null') : res.data;
    } else {
      const res = await fetch(`${OPENROUTER_API}/auth/keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      status = res.status;
      data = await res.json().catch(() => null);
    }
    const key = (data as { key?: string } | null)?.key;
    if (status !== 200 || !key) throw new Error(errorMessage({ status, body: data }));
    await saveKey(key);
  }
  clearPending();
  notify();
}

/**
 * What an address OpenRouter sent the app back to holds: the code to trade
 * for a key, OpenRouter's reason it stopped, or null when it isn't one.
 */
export function codeFromReturn(url: string): { code: string } | { error: string } | null {
  if (!takePending()) return null;
  try {
    const parsed = new URL(url);
    const isNative = url.startsWith(NATIVE_CALLBACK);
    if (!isNative && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const code = parsed.searchParams.get('code');
    if (code) return { code };
    const error = parsed.searchParams.get('error_description') || parsed.searchParams.get('error');
    if (error) {
      clearPending();
      return { error };
    }
    return null;
  } catch {
    return null;
  }
}

// On the web, OpenRouter comes back to the app's page with ?code=… in the
// address. Take it out as soon as this file loads, before the app's routes can
// move to another screen and drop it, and so a reload can't use it twice.
const RETURN_KEY = 'budgetier.assistant.return';

function captureReturn() {
  if (Capacitor.isNativePlatform() || typeof location === 'undefined' || typeof window === 'undefined') return;
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return;
  if (!browserStorage()?.getItem(PKCE_KEY)) return;
  try {
    sessionStorage.setItem(RETURN_KEY, location.href);
  } catch {
    return;
  }
  for (const name of ['code', 'error', 'error_description', 'state']) params.delete(name);
  const rest = params.toString();
  window.history.replaceState(window.history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
}
captureReturn();

/** The address OpenRouter sent this browser back to, once. */
export function takeReturnedUrl(): string | null {
  try {
    const url = sessionStorage.getItem(RETURN_KEY);
    if (url) sessionStorage.removeItem(RETURN_KEY);
    return url;
  } catch {
    return null;
  }
}

/** For tests. */
export function resetConnectionForTests() {
  placeCache = null;
  clearPending();
  browserStorage()?.removeItem(BROWSER_KEY);
}
