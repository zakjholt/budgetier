// @vitest-environment node
// The web app's service worker: each build lists every file it needs, keeps
// them on the device, opens from them without the network, reuses files that
// didn't change, and keeps only the current and previous builds.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, expect, test } from 'vitest';

import { writeServiceWorker } from '../tools/serviceWorker';

const ORIGIN = 'https://budget.example.test/';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'budgetier-sw-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function build(files: Record<string, string>) {
  await rm(dir, { recursive: true, force: true });
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), body);
  }
  await writeFile(path.join(dir, 'sw.js'), await readFile(path.join(__dirname, '../public/sw.js'), 'utf8'));
  const result = await writeServiceWorker(dir);
  return { ...result, source: await readFile(path.join(dir, 'sw.js'), 'utf8') };
}

// Just enough of a browser's caches for the worker.
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: string | Request) => (typeof r === 'string' ? r : r.url);
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      match: async (r: string | Request) => store.get(key(r))?.clone(),
      put: async (r: string | Request, res: Response) => {
        store.set(key(r), res);
      },
    };
  };
  return {
    stores,
    api: {
      open,
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
      match: async (r: string | Request) => {
        for (const store of stores.values()) {
          const hit = store.get(key(r));
          if (hit) return hit.clone();
        }
        return undefined;
      },
    },
  };
}

function worker(source: string, caches: ReturnType<typeof fakeCaches>, served: () => Record<string, string>) {
  const fetched: string[] = [];
  const state = { online: true };
  const fetch = async (input: string | Request) => {
    const url = typeof input === 'string' ? input : input.url;
    fetched.push(url);
    if (!state.online) throw new TypeError('offline');
    const name = new URL(url).pathname.slice(1) || 'index.html';
    const body = served()[name];
    return body === undefined ? new Response('missing', { status: 404 }) : new Response(body, { status: 200 });
  };
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = {
    registration: { scope: ORIGIN },
    location: new URL(`${ORIGIN}sw.js`),
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      handlers[type] = fn;
    },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  new Function('self', 'caches', 'fetch', source)(self, caches.api, fetch);
  const lifecycle = async (type: 'install' | 'activate') => {
    let wait: Promise<unknown> = Promise.resolve();
    handlers[type]({ waitUntil: (p: Promise<unknown>) => (wait = p) });
    await wait;
  };
  const request = async (url: string, mode: RequestMode = 'same-origin') => {
    let answer: Promise<Response> | undefined;
    const request = { url, method: 'GET', mode };
    handlers.fetch({ request, respondWith: (p: Promise<Response>) => (answer = p) });
    return answer ? await answer : null;
  };
  return { fetched, state, lifecycle, request };
}

const one = {
  'index.html': '<!doctype html><script src="static/index-Aa11Bb22.js"></script>',
  'static/index-Aa11Bb22.js': 'app one',
  'static/index-Aa11Bb22.js.map': '{}',
  'kcab/kcab.worker.Zz99Yy88.js': 'engine',
  'kcab/stats.json': '{}',
  'sql-wasm.wasm': 'wasm',
  'data/migrations/1.sql': 'create table x;',
  'manifest.webmanifest': '{}',
};

test('the build lists every file the app needs, and nothing it never asks for', async () => {
  const { build: id, files, source } = await build(one);
  expect(files).toEqual([
    'data/migrations/1.sql',
    'index.html',
    'kcab/kcab.worker.Zz99Yy88.js',
    'manifest.webmanifest',
    'sql-wasm.wasm',
    'static/index-Aa11Bb22.js',
  ]);
  expect(id).toMatch(/^[0-9a-f]{16}$/);
  expect(source).toContain(`const BUILD = "${id}"; // @build`);
  // The same files make the same build; a changed file makes a new one.
  expect((await build(one)).build).toBe(id);
  expect((await build({ ...one, 'sql-wasm.wasm': 'wasm 2' })).build).not.toBe(id);
});

test('the app opens from the copy on the device, even with no connection', async () => {
  const first = await build(one);
  const caches = fakeCaches();
  const sw = worker(first.source, caches, () => one);
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  expect(sw.fetched).toHaveLength(first.files.length);

  sw.state.online = false;
  sw.fetched.length = 0;
  const page = await sw.request(`${ORIGIN}budget`, 'navigate');
  expect(await page!.text()).toBe(one['index.html']);
  expect(await (await sw.request(`${ORIGIN}kcab/kcab.worker.Zz99Yy88.js`))!.text()).toBe('engine');
  expect(await (await sw.request(`${ORIGIN}sql-wasm.wasm`))!.text()).toBe('wasm');
  expect(sw.fetched).toEqual([]);

  // The Gmail helper and the worker itself always go to the network.
  expect(await sw.request(`${ORIGIN}api/gmail/status`)).toBeNull();
  expect(await sw.request(`${ORIGIN}sw.js`)).toBeNull();
  expect(await sw.request('https://elsewhere.example.test/x.js')).toBeNull();
});

test('a new build downloads only what changed, and keeps the build before it', async () => {
  const caches = fakeCaches();
  const first = await build(one);
  const a = worker(first.source, caches, () => one);
  await a.lifecycle('install');
  await a.lifecycle('activate');

  const two = { ...one, 'index.html': '<!doctype html>two', 'static/index-Cc33Dd44.js': 'app two' };
  delete (two as Record<string, string>)['static/index-Aa11Bb22.js'];
  const second = await build(two);
  const b = worker(second.source, caches, () => two);
  await b.lifecycle('install');
  // The engine, the database files and the manifest didn't change names or
  // were hashed; only the page, the new app file and unhashed files are fetched.
  expect(b.fetched.map(u => u.replace(ORIGIN, '')).sort()).toEqual([
    'data/migrations/1.sql',
    'index.html',
    'manifest.webmanifest',
    'sql-wasm.wasm',
    'static/index-Cc33Dd44.js',
  ]);
  await b.lifecycle('activate');
  expect(await (await b.request(`${ORIGIN}`, 'navigate'))!.text()).toBe('<!doctype html>two');
  // A page still open on the first build can load its own files.
  b.state.online = false;
  expect(await (await b.request(`${ORIGIN}static/index-Aa11Bb22.js`))!.text()).toBe('app one');

  const three = { ...two, 'index.html': '<!doctype html>three' };
  const c = worker((await build(three)).source, caches, () => three);
  await c.lifecycle('install');
  await c.lifecycle('activate');
  const builds = [...caches.stores.keys()].filter(k => k !== 'budgetier-meta');
  expect(builds).toHaveLength(2);
  expect(builds).not.toContain(`budgetier-${first.build}`);
});

test('a build that fails to download keeps the one already working', async () => {
  const caches = fakeCaches();
  const first = await build(one);
  const a = worker(first.source, caches, () => one);
  await a.lifecycle('install');
  await a.lifecycle('activate');

  const broken = { ...one, 'index.html': 'new' };
  const b = worker((await build(broken)).source, caches, () => ({ ...broken, 'sql-wasm.wasm': undefined as unknown as string }));
  await expect(b.lifecycle('install')).rejects.toThrow(/sql-wasm/);
  expect(await (await a.request(`${ORIGIN}`, 'navigate'))!.text()).toBe(one['index.html']);
});
