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
    server: { deps: { inline: [/@actual-app/, /packages\/(loot-core|desktop-client|component-library|crdt)/] } },
  },
});
