// Sits in front of the engine's fetch. Actual's sync calls for a budget that
// lives in a Budgetier store are answered by that store (localServer.ts);
// everything else, including every call for a budget on an Actual server,
// goes out unchanged, byte for byte.
import { fromBinary, SyncRequestSchema } from '@actual-app/crdt';

import { handleSyncCall, isSyncEndpoint, listFiles } from './localServer';
import type { SyncEndpoint } from './localServer';
import type { BudgetStore } from './types';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * The server address the engine uses when no Actual server is connected.
 * ".invalid" is reserved, so nothing sent there can reach the internet.
 */
/** The store for the app's own folder on the phone (budgetHome.ts's DEVICE_STORE). */
export const DEVICE_STORE_ID = 'device';

export const LOCAL_SERVER_URL = 'https://budgetier.invalid';

/** The sync call an address names, if it is one. */
export function syncEndpointOf(url: string): SyncEndpoint | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const parts = path.split('/').filter(Boolean);
  const last = parts.at(-1);
  if (parts.length < 2 || parts.at(-2) !== 'sync' || !last || !isSyncEndpoint(last)) return null;
  return last;
}

const urlOf = (input: RequestInfo | URL) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

const isLocalServer = (url: string) => {
  try {
    return new URL(url).origin === new URL(LOCAL_SERVER_URL).origin;
  } catch {
    return false;
  }
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export class StorageRouter {
  private readonly stores = new Map<string, BudgetStore>();
  /** Which store holds each budget, by file id, once known. */
  private readonly owners = new Map<string, string>();
  /** Where the next new budget is uploaded; null means the Actual server. */
  private newBudgetsGoTo: string | null = null;

  constructor(private readonly baseFetch: FetchLike) {}

  addStore(store: BudgetStore) {
    this.stores.set(store.id, store);
  }

  removeStore(id: string) {
    this.stores.delete(id);
    for (const [fileId, owner] of this.owners) if (owner === id) this.owners.delete(fileId);
    if (this.newBudgetsGoTo === id) this.newBudgetsGoTo = null;
  }

  /** Sends the next new budget's first upload to this store (null: the server). */
  placeNewBudgets(storeId: string | null) {
    if (storeId != null && !this.stores.has(storeId)) throw new Error(`No store ${storeId}`);
    this.newBudgetsGoTo = storeId;
  }

  /** The store that holds a budget, by its file id; null for the server or none. */
  async ownerOf(fileId: string): Promise<string | null> {
    const store = await this.storeFor(fileId, 'get-user-file-info');
    return store?.id ?? null;
  }

  get hasStores() {
    return this.stores.size > 0;
  }

  fetch: FetchLike = async (input, init) => {
    const url = urlOf(input);
    const endpoint = syncEndpointOf(url);
    const local = isLocalServer(url);

    // Not a sync call, or nothing to route: send it on untouched.
    if (!endpoint || (!this.hasStores && !local)) {
      if (local) return localAccountCall(url);
      return this.baseFetch(input, init);
    }

    const request = new Request(input, init);
    const body = new Uint8Array(await request.clone().arrayBuffer());

    try {
      if (endpoint === 'list-user-files') return await this.listAll(input, init, local);

      const fileId = fileIdOf(endpoint, request.headers, body);
      const store = await this.storeFor(fileId, endpoint, local);
      if (!store) {
        if (local) return new Response('file-not-found', { status: 400 });
        return await this.baseFetch(input, init);
      }
      return await handleSyncCall(store, endpoint, { method: request.method, headers: request.headers, body });
    } catch {
      // The engine reports a 500 as an internal error, as for a server.
      return jsonResponse(500, { status: 'error', reason: 'internal' });
    }
  };

  private async storeFor(fileId: string | null, endpoint: SyncEndpoint, local = false) {
    if (!fileId) return null;
    const known = this.owners.get(fileId);
    if (known && this.stores.has(known)) return this.stores.get(known)!;
    for (const store of this.stores.values()) {
      if (await store.get(fileId)) {
        this.owners.set(fileId, store.id);
        return store;
      }
    }
    if (endpoint === 'upload-user-file') {
      // With no Actual server, a new budget has nowhere else to go: the app's
      // own folder takes it, as on the first-run choice "On this device".
      const target = this.newBudgetsGoTo ?? (local && this.stores.has(DEVICE_STORE_ID) ? DEVICE_STORE_ID : null);
      if (target) {
        this.owners.set(fileId, target);
        return this.stores.get(target)!;
      }
    }
    return null;
  }

  private async listAll(input: RequestInfo | URL, init: RequestInit | undefined, local: boolean) {
    let server: unknown[] = [];
    if (!local) {
      const res = await this.baseFetch(input, init);
      if (!this.hasStores) return res;
      const parsed = (await res.json().catch(() => null)) as { status?: string; data?: unknown[] } | null;
      if (parsed?.status !== 'ok') return jsonResponse(res.status, parsed ?? { status: 'error' });
      server = parsed.data ?? [];
    }
    const mine: unknown[] = [];
    for (const store of this.stores.values()) {
      for (const file of await listFiles(store)) {
        this.owners.set(file.fileId, store.id);
        mine.push(file);
      }
    }
    return jsonResponse(200, { status: 'ok', data: [...server, ...mine] });
  }
}

/**
 * With no Actual server, the engine still needs a server to sign in to
 * before it syncs a budget kept in a folder. These are that server's
 * answers: one person, signed in, with nothing else a server offers.
 */
export const LOCAL_TOKEN = 'budgetier-local';

function localAccountCall(url: string): Response {
  const path = new URL(url).pathname.replace(/\/+$/, '');
  switch (path) {
    case '/info':
      return jsonResponse(200, { build: { name: 'Budgetier', description: 'On this phone', version: 'local' } });
    case '/account/needs-bootstrap':
      return jsonResponse(200, {
        status: 'ok',
        data: {
          bootstrapped: true,
          loginMethod: 'password',
          availableLoginMethods: [{ method: 'password', active: true, displayName: 'Password' }],
          multiuser: false,
        },
      });
    case '/account/login-methods':
      return jsonResponse(200, {
        status: 'ok',
        methods: [{ method: 'password', active: true, displayName: 'Password' }],
      });
    case '/account/login':
      return jsonResponse(200, { status: 'ok', data: { token: LOCAL_TOKEN } });
    case '/account/validate':
      return jsonResponse(200, {
        status: 'ok',
        data: { validated: true, userName: null, permission: 'ADMIN', userId: 'local', displayName: null, loginMethod: 'password' },
      });
    case '/account/logout':
      return jsonResponse(200, { status: 'ok' });
    default:
      return jsonResponse(404, { status: 'error', reason: 'not-found', details: 'Needs an Actual server' });
  }
}

/** Whether a server address is a real Actual server, not this app's own. */
export function isActualServer(url: string | null | undefined) {
  return !!url && !isLocalServer(url);
}

function fileIdOf(endpoint: SyncEndpoint, headers: Headers, body: Uint8Array): string | null {
  switch (endpoint) {
    case 'sync':
      try {
        return fromBinary(SyncRequestSchema, body).fileId || null;
      } catch {
        return null;
      }
    case 'upload-user-file':
    case 'download-user-file':
    case 'get-user-file-info':
      return headers.get('x-actual-file-id');
    default:
      try {
        const value = JSON.parse(new TextDecoder().decode(body)) as { fileId?: unknown };
        return typeof value.fileId === 'string' ? value.fileId : null;
      } catch {
        return null;
      }
  }
}
