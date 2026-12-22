// Installs the globals Actual's client code expects (window.Actual) and
// starts Actual's own backend (loot-core) in a Web Worker, exactly as the
// desktop web app does. Trimmed from desktop-client's browser-preload.js:
// no service worker, and always a direct worker (one tab per app).
import { startBrowserBackend } from '@actual-app/core/platform/client/browser-preload';
import actualWeb from '@actual-app/web/package.json';

import { appHomeDeps } from '../storage/appHome';
import { connectStorage } from '../storage/bridge';
import { startStorage } from '../storage/budgetHome';

import { saveFileNative, isNative } from './native';

const backendWorkerUrl = new URL(
  './backend-worker.js',
  import.meta.url,
);

const IS_DEV = import.meta.env.DEV;
// The Actual this app is built with, from its own package (see ACTUAL_COMMIT).
const ACTUAL_VERSION = actualWeb.version;
// Absolute URL of the app root, so the worker can find /kcab and /data.
const publicUrl = new URL('.', document.baseURI).href.replace(/\/$/, '');

const worker = startBrowserBackend({
  backendWorkerUrl,
  initPayload: {
    version: ACTUAL_VERSION,
    isDev: IS_DEV,
    publicUrl,
    hash: import.meta.env.REACT_APP_BACKEND_WORKER_HASH,
    storageBackend: 'legacy',
  },
  createSharedWorker: () => {
    throw new Error('Shared workers are not used in Signal');
  },
  forceDirectWorker: true,
});

// The storage layer's messages with the engine's worker (src/storage).
connectStorage(worker as unknown as Worker);
// A folder picked earlier: reach its budgets again before the engine syncs.
// The app's own folder and a picked folder on the phone apps; Google Drive anywhere it was connected.
void startStorage(appHomeDeps()).catch(() => undefined);

if (navigator.storage?.persist) {
  void navigator.storage.persist().catch(() => undefined);
}

function openFileDialog({
  filters = [],
}: {
  filters?: { name?: string; extensions?: string[] }[];
}): Promise<string[] | undefined> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    const filter = filters.find(f => f.extensions);
    if (filter?.extensions) {
      input.accept = filter.extensions
        .map(ext => (ext.startsWith('.') ? ext : `.${ext}`).toLowerCase())
        .join(',');
    }
    input.style.display = 'none';
    input.onchange = () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return resolve(undefined);
      const filename = file.name.replace(/.*(\.[^.]*)/, 'file$1');
      const reader = new FileReader();
      reader.onload = async ev => {
        await (window as unknown as { __actionsForMenu: { uploadFile: (name: string, data: ArrayBuffer) => Promise<void> } }).__actionsForMenu.uploadFile(
          filename,
          ev.target!.result as ArrayBuffer,
        );
        resolve([`/uploads/${filename}`]);
      };
      reader.onerror = () => resolve(undefined);
      reader.readAsArrayBuffer(file);
    };
    document.body.appendChild(input);
    input.click();
  });
}

function saveFile(contents: BlobPart, filename: string) {
  if (isNative()) return saveFileNative(contents, filename);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.download = filename;
  a.rel = 'noopener';
  a.href = URL.createObjectURL(new Blob([contents]));
  a.dispatchEvent(new MouseEvent('click'));
}

(globalThis as unknown as { Actual: unknown }).Actual = {
  IS_DEV,
  ACTUAL_VERSION,
  logToTerminal: (...args: unknown[]) => console.log(...args),
  relaunch: () => window.location.reload(),
  reload: () => window.location.reload(),
  startSyncServer: () => {},
  stopSyncServer: () => {},
  isSyncServerRunning: () => false,
  startOAuthServer: () => '',
  restartElectronServer: () => {},
  openFileDialog,
  saveFile,
  openURLInBrowser: (url: string) => window.open(url, '_blank'),
  openInFileManager: () => {},
  onEventFromMain: () => {},
  isUpdateReadyForDownload: () => false,
  waitForUpdateReadyForDownload: () => new Promise(() => {}),
  applyAppUpdate: async () => window.location.reload(),
  ipcConnect: () => {},
  getServerSocket: async () => worker,
  setTheme: () => {},
  moveBudgetDirectory: () => {},
  setDocumentDir: async () => {
    throw new Error('Changing the data folder is not available on mobile');
  },
};
