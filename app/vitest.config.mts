// Integration tests: the Signal UI renders in jsdom while Actual's real
// backend (loot-core) runs in the same process and syncs with a local Actual
// sync server. See test/harness.
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { peggyLoader } from '@actual-app/vite-plugin-peggy';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

import { forceNarrowLayout, sharedAliases, vendorDir } from './config/shared.mts';

const appDir = path.dirname(fileURLToPath(import.meta.url));
const harness = path.join(appDir, 'test/harness');

export default defineConfig({
  plugins: [forceNarrowLayout(), peggyLoader(), react()],
  resolve: {
    conditions: ['electron', 'module', 'node', 'development'],
    alias: [
      ...sharedAliases,
      { find: /^#platform\/server\/connection$/, replacement: path.join(harness, 'server-connection.ts') },
      { find: /^#platform\/client\/connection$/, replacement: path.join(harness, 'client-connection.ts') },
      {
        find: /^@actual-app\/core\/platform\/client\/connection$/,
        replacement: path.join(harness, 'client-connection.ts'),
      },
    ],
  },
  server: { fs: { strict: false, allow: [appDir, vendorDir] } },
  ssr: {
    resolve: { conditions: ['electron', 'module', 'node', 'development'] },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: [path.join(harness, 'setup.ts')],
    include: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
    testTimeout: 60000,
    hookTimeout: 120000,
    fileParallelism: false,
    // Known issue in Actual 26.12's engine, not in Signal: switching budget
    // type from a synced pref starts the switch while the sync's
    // spreadsheet transaction is still open (sync/index.ts calls
    // setBudgetType without awaiting), and the engine rejects one internal
    // wait. Desktop Actual hits the same path; the switch itself completes.
    // Recorded in PARITY.md. Every other unhandled error still fails the run.
    onUnhandledError(error) {
      if (/onFinish called while inside a spreadsheet transaction/.test(String(error?.message))) return false;
      return undefined;
    },
    server: { deps: { inline: [/@actual-app/, /packages\/(loot-core|desktop-client|component-library|crdt)/] } },
  },
});
