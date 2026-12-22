import '@testing-library/jest-dom/vitest';

// Tests share one rendered app per file and clean up themselves.
process.env.RTL_SKIP_AUTO_CLEANUP = 'true';
import type { ReactNode } from 'react';

import actualWeb from '@actual-app/web/package.json';

import { StorageRouter } from '../../src/storage/router';

type Size = { height: number; width: number };
vi.mock('react-virtualized-auto-sizer', () => {
  const AutoSizer = (props: { renderProp?: (s: Size) => ReactNode; children?: (s: Size) => ReactNode }) => {
    const render = props.renderProp ?? props.children;
    return render ? render({ height: 1000, width: 400 }) : null;
  };
  return { AutoSizer, default: AutoSizer };
});
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
}

(globalThis as any).IS_TESTING = false;
(globalThis as any).Actual = {
  IS_DEV: true,
  ACTUAL_VERSION: actualWeb.version,
  logToTerminal: () => {},
  relaunch: () => {},
  reload: () => {},
  openFileDialog: async () => undefined,
  saveFile: () => {},
  openURLInBrowser: () => {},
  isUpdateReadyForDownload: () => false,
  waitForUpdateReadyForDownload: () => new Promise(() => {}),
  applyAppUpdate: async () => {},
  getServerSocket: async () => null,
  setTheme: () => {},
};
// jsdom lacks these, Actual's UI code expects them.
if (!globalThis.ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (typeof window !== 'undefined' && !window.matchMedia) {
  (window as any).matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
}

// Under jsdom, typed arrays made by the backend can come from another realm,
// and Node's fetch then sends them as text. Normalise request bodies.
// Then, as in the app's engine worker, the storage router: with no stores
// added it sends every request on untouched, so every test also checks that
// the router changes nothing for a budget on an Actual server.
const nodeFetch = globalThis.fetch;
const storageRouter = new StorageRouter(nodeFetch);
(globalThis as any).__budgetierStorage = storageRouter;
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const body = init?.body as unknown;
  if (body && typeof body === 'object' && 'byteLength' in (body as object) && !(body instanceof Buffer)) {
    const view = body as ArrayBufferView | ArrayBuffer;
    const buf = ArrayBuffer.isView(view)
      ? Buffer.from(view.buffer, view.byteOffset, view.byteLength)
      : Buffer.from(new Uint8Array(view as ArrayBuffer));
    init = { ...init, body: buf as unknown as BodyInit };
  }
  if (init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
    // Node's fetch computes Content-Length itself and rejects a wrong one.
    const { 'Content-Length': _a, 'content-length': _b, ...rest } = init.headers as Record<string, string>;
    init = { ...init, headers: rest };
  }
  return storageRouter.fetch(input as never, init);
}) as typeof fetch;
