// Home values' connection to RentCast: where the API key is kept and how a
// value estimate is asked for. Only the home's address is sent.
//
// Where the key lives, as for the assistant's OpenRouter key:
// - In the phone apps, in the Keychain (iOS) or the Android Keystore. Requests
//   go straight to RentCast.
// - On the web, when Budgetier is served by its self-hosted helper, on that
//   server, encrypted with BUDGETIER_SECRET. The browser never holds it; its
//   requests go through the helper, signed with the Actual sign-in.
// - Otherwise, in this browser's storage, which the screen says.
import { CapacitorHttp } from '@capacitor/core';

import { hasSecretStore, SecretStore } from '../platform/secretStore';
import { actualToken, detectHelper } from '../receipts/gmail';

export const RENTCAST_API = 'https://api.rentcast.io/v1';
/** Where someone makes a RentCast API key. */
export const RENTCAST_KEYS_PAGE = 'https://app.rentcast.io/app/api';
const KEY_NAME = 'rentcast-key';
const BROWSER_KEY = 'budgetier.homevalues.key';

export type KeyPlace = 'device' | 'server' | 'browser';
export type ApiResponse = { status: number; body: unknown };
/** Answers a value estimate for one address. */
export type Transport = (address: string) => Promise<ApiResponse>;

export type Estimate = {
  /** RentCast's estimate, in whole dollars. */
  price: number;
  low: number;
  high: number;
  /** The address as RentCast understood it. */
  address: string | null;
  comps: number;
};

let transportOverride: Transport | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());

export function subscribeConnection(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For tests: answer RentCast's requests without the network. */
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
  return fetch(`/api/homevalues${route}`, {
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

/** Whether a RentCast key is saved for this device or server. */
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
  if (/\s/.test(trimmed) || trimmed.length > 200) throw new Error('That doesn’t look like a RentCast API key.');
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
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string; message?: string };
  const message = typeof body.error === 'string' ? body.error : (body.error?.message ?? body.message);
  return message || `The server answered ${res.status}.`;
}

// ---- Requests ----

export class NotConnected extends Error {
  constructor() {
    super('Add your RentCast API key first.');
  }
}

/** RentCast's answer for one address, from wherever the key is kept. */
async function request(address: string): Promise<ApiResponse> {
  if (transportOverride) return transportOverride(address);
  const place = await keyPlace();
  if (place === 'server') {
    const res = await helper('/value', { method: 'POST', body: JSON.stringify({ address }) });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  const key = place === 'device' ? (await SecretStore.get({ key: KEY_NAME })).value : browserStorage()?.getItem(BROWSER_KEY);
  if (!key) throw new NotConnected();
  const url = `${RENTCAST_API}/avm/value?${new URLSearchParams({ address })}`;
  const headers = { 'X-Api-Key': key, accept: 'application/json' };
  if (place === 'device') {
    // Native requests don't depend on RentCast's browser (CORS) headers.
    const res = await CapacitorHttp.request({ url, method: 'GET', headers });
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
  let res: Response;
  try {
    res = await fetch(url, { headers });
  } catch {
    throw new Error('This browser couldn’t reach RentCast. Use the Budgetier app on your phone, or a Budgetier server with its helper.');
  }
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** A plain message for an answer that isn't an estimate. */
export function errorMessage(response: ApiResponse) {
  const body = response.body as { message?: string; error?: { message?: string } | string } | null;
  const message = typeof body?.error === 'string' ? body.error : (body?.error?.message ?? body?.message);
  if (response.status === 401) return 'RentCast didn’t accept the key. Check it, or paste it again.';
  if (response.status === 402 || response.status === 403) return message ? `RentCast: ${message}` : 'Your RentCast account can’t make this request. Check your plan on RentCast.';
  if (response.status === 404) return 'RentCast couldn’t find a value for that address. Check the street, city, state and ZIP.';
  if (response.status === 429) return 'RentCast is busy or the key hit its limit. Try again later.';
  return message ? `RentCast: ${message}` : `RentCast answered ${response.status}.`;
}

/** Whether an answer was a request RentCast counts toward the month's use. */
export function counted(response: ApiResponse) {
  return response.status !== 401 && response.status !== 429 && response.status < 500;
}

/** RentCast's value estimate for an address. Throws with a plain message when there isn't one. */
export async function valueEstimate(address: string): Promise<{ estimate: Estimate; response: ApiResponse }> {
  const response = await request(address.trim());
  const body = response.body as {
    price?: unknown;
    priceRangeLow?: unknown;
    priceRangeHigh?: unknown;
    subjectProperty?: { formattedAddress?: unknown } | null;
    comparables?: unknown[];
  } | null;
  if (response.status !== 200 || typeof body?.price !== 'number' || !(body.price > 0)) {
    throw new EstimateError(response.status === 200 ? 'RentCast didn’t have a value for that address.' : errorMessage(response), response);
  }
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && v > 0 ? Math.round(v) : fallback);
  const price = Math.round(body.price);
  return {
    response,
    estimate: {
      price,
      low: num(body.priceRangeLow, price),
      high: num(body.priceRangeHigh, price),
      address: typeof body.subjectProperty?.formattedAddress === 'string' ? body.subjectProperty.formattedAddress : null,
      comps: Array.isArray(body.comparables) ? body.comparables.length : 0,
    },
  };
}

export class EstimateError extends Error {
  constructor(
    message: string,
    readonly response: ApiResponse,
  ) {
    super(message);
  }
}

/** For tests. */
export function resetConnectionForTests() {
  placeCache = null;
  browserStorage()?.removeItem(BROWSER_KEY);
}
