import '@testing-library/jest-dom/vitest';

(globalThis as any).IS_TESTING = false;
(globalThis as any).Actual = {
  IS_DEV: true,
  ACTUAL_VERSION: '26.12.0',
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
const nodeFetch = globalThis.fetch;
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const body = init?.body as unknown;
  if (body && typeof body === 'object' && 'byteLength' in (body as object) && !(body instanceof Buffer)) {
    const view = body as ArrayBufferView | ArrayBuffer;
    const buf = ArrayBuffer.isView(view)
      ? Buffer.from(view.buffer, view.byteOffset, view.byteLength)
      : Buffer.from(new Uint8Array(view as ArrayBuffer));
    init = { ...init, body: buf };
  }
  if (init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
    // Node's fetch computes Content-Length itself and rejects a wrong one.
    const { 'Content-Length': _a, 'content-length': _b, ...rest } = init.headers as Record<string, string>;
    init = { ...init, headers: rest };
  }
  return nodeFetch(input as never, init);
}) as typeof fetch;
