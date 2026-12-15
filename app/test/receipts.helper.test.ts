// On the web with the self-hosted helper, the app reads Gmail through the
// server, signed with its Actual sign-in, and a server without Gmail
// connected asks for Gmail to be connected.
import { IDBFactory } from 'fake-indexeddb';

import { Gmail, NeedsSignIn, setHelperForTests, setTokenProvider, usingHelper } from '../src/receipts/gmail';

async function seedActualToken(token: string | null) {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  await new Promise<void>((resolve, reject) => {
    const open = factory.open('actual', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('asyncStorage');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['asyncStorage'], 'readwrite');
      if (token) tx.objectStore('asyncStorage').put(token, 'user-token');
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
    };
  });
}

const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  setTokenProvider(null);
  setHelperForTests(true);
});

afterEach(() => {
  setHelperForTests(false);
  vi.unstubAllGlobals();
});

test('reads Gmail through the server with the Actual sign-in', async () => {
  await seedActualToken('actual-token-1');
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.startsWith('/api/gmail/v1/messages?')) return respond(200, { messages: [{ id: 'a' }, { id: 'b' }] });
    if (url === '/api/gmail/v1/profile') return respond(200, { emailAddress: 'zak@example.com' });
    return respond(404, {});
  });
  expect(usingHelper()).toBe(true);
  const gmail = new Gmail(false);
  expect(await gmail.search('receipt')).toEqual(['a', 'b']);
  expect((await gmail.profile()).emailAddress).toBe('zak@example.com');
  expect(calls.every(c => c.url.startsWith('/api/gmail/v1/'))).toBe(true);
  expect(calls.every(c => c.headers['x-actual-token'] === 'actual-token-1' && !c.headers.Authorization)).toBe(true);
});

test('a server without Gmail connected asks for Gmail to be connected', async () => {
  await seedActualToken('actual-token-1');
  vi.stubGlobal('fetch', async () =>
    respond(409, { error: { code: 409, status: 'HELPER_NOT_CONNECTED', message: "Gmail isn't connected on your server yet." } }),
  );
  await expect(new Gmail(false).search('receipt')).rejects.toBeInstanceOf(NeedsSignIn);
});

test('without an Actual sign-in nothing is sent', async () => {
  await seedActualToken(null);
  const fetchSpy = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchSpy);
  await expect(new Gmail(false).search('receipt')).rejects.toBeInstanceOf(NeedsSignIn);
  expect(fetchSpy).not.toHaveBeenCalled();
});
