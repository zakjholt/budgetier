// Reads receipt emails from the person's Gmail with Gmail's REST API, using a
// read-only access token. On Android the token comes from Google's own
// sign-in on the phone (the GmailAuth plugin in mobile/android); it lasts an
// hour and is never stored by this app.
import { Capacitor, registerPlugin } from '@capacitor/core';

import { htmlToText } from './parse';
import type { ReceiptEmail } from './parse';

type GmailAuthPlugin = {
  authorize(options: { interactive: boolean }): Promise<{ accessToken: string }>;
  clearToken(options: { token: string }): Promise<void>;
};

const GmailAuth = registerPlugin<GmailAuthPlugin>('GmailAuth');

export type TokenProvider = {
  get(interactive: boolean): Promise<string>;
  clear(token: string): Promise<void>;
};

const nativeProvider: TokenProvider = {
  async get(interactive) {
    return (await GmailAuth.authorize({ interactive })).accessToken;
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

export function gmailAvailable() {
  return !!override || Capacitor.isPluginAvailable('GmailAuth');
}

function provider() {
  if (override) return override;
  if (!Capacitor.isPluginAvailable('GmailAuth')) throw new Error('Gmail sign-in is only in the Android app for now.');
  return nativeProvider;
}

export class NeedsSignIn extends Error {}

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

export class Gmail {
  private token: string | null = null;

  constructor(private interactive: boolean) {}

  private async authorized(): Promise<string> {
    if (!this.token) {
      try {
        this.token = await provider().get(this.interactive);
      } catch (e) {
        throw new NeedsSignIn(e instanceof Error ? e.message : String(e));
      }
    }
    return this.token;
  }

  private async get<T>(path: string, retry = true): Promise<T> {
    const token = await this.authorized();
    const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401 && retry) {
      // An expired or revoked token: drop it and ask Google for a new one once.
      await provider().clear(token).catch(() => {});
      this.token = null;
      return this.get(path, false);
    }
    if (!res.ok) throw new Error(`Gmail answered ${res.status}`);
    return (await res.json()) as T;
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
    return ids.slice(0, limit);
  }

  async message(id: string): Promise<ReceiptEmail> {
    const msg = await this.get<GmailMessage>(`/messages/${encodeURIComponent(id)}?format=full`);
    const header = (name: string) => msg.payload?.headers?.find(h => h.name.toLowerCase() === name)?.value ?? '';
    const html = findPart(msg.payload, 'text/html');
    const plain = findPart(msg.payload, 'text/plain');
    return {
      id: msg.id,
      subject: header('subject'),
      from: header('from'),
      date: Number(msg.internalDate) || Date.parse(header('date')) || Date.now(),
      text: html ? htmlToText(html) : (plain ?? msg.snippet ?? ''),
    };
  }
}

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

/** Gmail's search for receipts and refunds, from any store. */
export function receiptQuery(afterSeconds: number | null) {
  const when = afterSeconds ? `after:${afterSeconds}` : 'newer_than:90d';
  return `${when} -in:chats -in:spam -in:trash (category:purchases OR subject:(order OR ordered OR receipt OR invoice OR purchase OR refund OR payment OR confirmation OR booking OR reservation))`;
}
