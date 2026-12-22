// Google sign-in for Google Drive on each platform: Google's own sign-in on
// Android (DriveAuthPlugin.java), a secure browser sheet on iPhone
// (DriveAuthPlugin in MainViewController.swift), and Google's sign-in
// library on the web. Every one gives short-lived access tokens with the
// drive.file scope; the app can open only the files it made in the Drive.
import { Capacitor, registerPlugin } from '@capacitor/core';

import { DriveSignInNeeded } from './driveFolder';
import { GOOGLE_CLIENTS } from './googleClients';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const CONNECTED_KEY = 'budgetier.storage.drive';

type NativeDriveAuth = {
  // Android
  authorize(args: { interactive: boolean }): Promise<{ accessToken: string }>;
  clearToken(args: { token: string }): Promise<void>;
  // iPhone
  status(): Promise<{ bundleId: string; signedIn: boolean }>;
  signIn(args: { clientId: string }): Promise<{ accessToken: string }>;
  token(args: { clientId: string; fresh: boolean }): Promise<{ accessToken: string }>;
  signOut(): Promise<void>;
};

const Native = registerPlugin<NativeDriveAuth>('DriveAuth');
const platform = () => Capacitor.getPlatform();

let iosClientId: Promise<string> | null = null;
const iosClient = () =>
  (iosClientId ??= Native.status().then(
    s => GOOGLE_CLIENTS.ios[s.bundleId] ?? '',
    () => ''
  ));

/** Whether this build can sign in to Google Drive here. */
export async function driveAvailable(): Promise<boolean> {
  if (platform() === 'android') return Capacitor.isPluginAvailable('DriveAuth');
  if (platform() === 'ios') return Capacitor.isPluginAvailable('DriveAuth') && (await iosClient()) !== '';
  return GOOGLE_CLIENTS.web !== '' && typeof document !== 'undefined';
}

/** Whether a Google account was connected for Drive on this device. */
export function driveConnected(): boolean {
  try {
    return localStorage.getItem(CONNECTED_KEY) === 'on';
  } catch {
    return false;
  }
}

function remember(on: boolean) {
  try {
    if (on) localStorage.setItem(CONNECTED_KEY, 'on');
    else localStorage.removeItem(CONNECTED_KEY);
  } catch {
    // Asked again next time.
  }
}

const isCancel = (e: unknown) => /CANCELLED/.test(String((e as { code?: string })?.code ?? ''));
const needsSignIn = (e: unknown) => /NEEDS_CONSENT|SIGN_IN_NEEDED/.test(String((e as { code?: string })?.code ?? ''));

let lastToken: string | null = null;

/** Asks the person to sign in to Google for Drive. False if they cancel. */
export async function connectDrive(): Promise<boolean> {
  try {
    if (platform() === 'android') lastToken = (await Native.authorize({ interactive: true })).accessToken;
    else if (platform() === 'ios') lastToken = (await Native.signIn({ clientId: await iosClient() })).accessToken;
    else lastToken = await webToken({ prompt: 'consent' });
  } catch (e) {
    if (isCancel(e)) return false;
    throw e;
  }
  remember(true);
  return true;
}

/** A Drive access token, for driveFolder.ts. */
export async function driveToken({ fresh = false } = {}): Promise<string> {
  try {
    if (platform() === 'android') {
      if (fresh && lastToken) await Native.clearToken({ token: lastToken }).catch(() => undefined);
      lastToken = (await Native.authorize({ interactive: false })).accessToken;
    } else if (platform() === 'ios') {
      lastToken = (await Native.token({ clientId: await iosClient(), fresh })).accessToken;
    } else {
      lastToken = await webToken({ prompt: '', fresh });
    }
    return lastToken;
  } catch (e) {
    if (needsSignIn(e) || e instanceof DriveSignInNeeded) throw new DriveSignInNeeded();
    throw e;
  }
}

/** Forgets the Google account on this device. Budgets already copied here stay. */
export async function disconnectDrive() {
  remember(false);
  if (platform() === 'android' && lastToken) await Native.clearToken({ token: lastToken }).catch(() => undefined);
  if (platform() === 'ios') await Native.signOut().catch(() => undefined);
  lastToken = null;
  web = null;
}

// --- the web: Google's sign-in library (Google Identity Services) ---

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  error?: string;
};
type TokenClient = {
  requestAccessToken(opts: { prompt: string }): void;
  callback: (r: TokenResponse) => void;
};
type Gis = {
  accounts: { oauth2: { initTokenClient(c: object): TokenClient } };
};

let web: { token: string; expiresAt: number } | null = null;
let gis: Promise<Gis> | null = null;

function loadGis(): Promise<Gis> {
  gis ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve((window as unknown as { google: Gis }).google);
    script.onerror = () => {
      gis = null;
      reject(new Error('Couldn’t reach Google. Check the connection and try again.'));
    };
    document.head.appendChild(script);
  });
  return gis;
}

async function webToken({ prompt, fresh = false }: { prompt: string; fresh?: boolean }): Promise<string> {
  if (!fresh && prompt === '' && web && web.expiresAt - Date.now() > 60_000) return web.token;
  if (prompt === '' && !driveConnected()) throw new DriveSignInNeeded();
  const google = await loadGis();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENTS.web,
      scope: SCOPE,
      callback: (r: TokenResponse) => {
        if (!r.access_token) {
          reject(
            r.error === 'access_denied' ? Object.assign(new Error('cancelled'), { code: 'CANCELLED' }) : new DriveSignInNeeded()
          );
          return;
        }
        web = {
          token: r.access_token,
          expiresAt: Date.now() + (r.expires_in ?? 3600) * 1000,
        };
        resolve(r.access_token);
      },
      error_callback: () => reject(Object.assign(new Error('cancelled'), { code: 'CANCELLED' })),
    });
    client.requestAccessToken({ prompt });
  });
}
