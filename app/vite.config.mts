import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { peggyLoader } from '@actual-app/vite-plugin-peggy';
import inject from '@rollup/plugin-inject';
import react from '@vitejs/plugin-react';
import { build, defineConfig } from 'vite';
import type { Plugin } from 'vite';

import { forceNarrowLayout, sharedAliases } from './config/shared.mts';
import { writeServiceWorker } from './tools/serviceWorker.ts';

// The app lives in this repo's app/ folder and is linked into a pinned
// checkout of Actual (vendor/actual/packages/signal), so it can use Actual's
// own engine (loot-core) and data layer, built the same way as desktop Actual.
const appDir = path.dirname(fileURLToPath(import.meta.url));
const vendorDir = path.resolve(appDir, '../vendor/actual');
const packagesDir = path.join(vendorDir, 'packages');
const lootCoreRoot = path.join(packagesDir, 'loot-core');
const lootCoreOutDir = path.join(lootCoreRoot, 'lib-dist/browser');
const lootCoreConfig = path.join(lootCoreRoot, 'vite.config.mts');
const desktopClientDir = path.join(packagesDir, 'desktop-client');
const publicDir = path.join(appDir, 'public');

const WORKER_FILENAME_RE = /^kcab\.worker\.(.+)\.js$/;

async function stagePublicData() {
  const { defaultDbPath, migrationsDir, sqlWasmPath } = await import(
    path.join(lootCoreRoot, 'default-filesystem.mjs')
  );
  const dataDir = path.join(publicDir, 'data');
  await mkdir(dataDir, { recursive: true });
  await rm(path.join(dataDir, 'migrations'), { recursive: true, force: true });
  await Promise.all([
    cp(migrationsDir, path.join(dataDir, 'migrations'), { recursive: true }),
    cp(defaultDbPath, path.join(dataDir, 'default-db.sqlite')),
    cp(sqlWasmPath, path.join(publicDir, 'sql-wasm.wasm')),
  ]);
  const entries = await readdir(dataDir, { recursive: true, withFileTypes: true });
  const files = entries
    .filter(e => e.isFile())
    .map(e => path.relative(dataDir, path.join(e.parentPath, e.name)).replaceAll(path.sep, '/'))
    .filter(f => !f.split('/').some(p => p.startsWith('.')))
    .filter(f => ['.sql', '.js', '.sqlite'].includes(path.extname(f)))
    .sort();
  await writeFile(path.join(publicDir, 'data-file-index.txt'), files.join('\n') + '\n');
}

async function stageBackend(mode: 'production' | 'development') {
  await build({ configFile: lootCoreConfig, mode, root: lootCoreRoot, logLevel: 'warn' });
  const files = await readdir(lootCoreOutDir);
  const match = files.map(f => f.match(WORKER_FILENAME_RE)).find(Boolean);
  if (!match) throw new Error('loot-core worker build produced no output');
  await rm(path.join(publicDir, 'kcab'), { recursive: true, force: true });
  await cp(lootCoreOutDir, path.join(publicDir, 'kcab'), { recursive: true });
  return match[1];
}

// The storage router (src/storage) runs inside the engine's worker, which
// loads plain scripts, so it is built on its own as one script.
async function stageStorage(mode: 'production' | 'development') {
  await build({
    configFile: false,
    root: appDir,
    mode,
    logLevel: 'warn',
    publicDir: false,
    resolve: { alias: sharedAliases },
    build: {
      target: 'es2022',
      outDir: path.join(publicDir, 'storage'),
      emptyOutDir: true,
      sourcemap: true,
      minify: mode === 'production',
      lib: {
        entry: path.join(appDir, 'src/storage/worker.ts'),
        formats: ['iife'],
        name: 'BudgetierStorage',
        fileName: () => 'storage.worker.js',
      },
    },
  });
}

// The web build fills in its service worker with every file it needs.
const serviceWorker = (outDir: string): Plugin => ({
  name: 'budgetier-service-worker',
  apply: 'build',
  async closeBundle() {
    await writeServiceWorker(path.resolve(appDir, outDir));
  },
});

const injectShims = (): Plugin[] => {
  const buildShims = path.join(desktopClientDir, 'src/build-shims.js');
  return [
    {
      enforce: 'post',
      apply: 'serve',
      ...(inject({ global: [buildShims, 'global'] }) as unknown as Plugin),
    },
    {
      name: 'inject-build-global',
      enforce: 'post',
      apply: 'build',
      config: () => ({
        build: { rolldownOptions: { transform: { inject: { global: [buildShims, 'global'] } } } },
      }),
    },
  ];
};

export default defineConfig(async ({ command, mode }) => {
  if (!process.env.VITEST) {
    const [hash] = await Promise.all([
      process.env.SKIP_BACKEND_BUILD
        ? Promise.resolve(
            (await readdir(path.join(publicDir, 'kcab')))
              .map(f => f.match(WORKER_FILENAME_RE))
              .find(Boolean)?.[1] ?? 'dev',
          )
        : stageBackend(command === 'build' ? 'production' : 'development'),
      stagePublicData(),
      stageStorage(command === 'build' ? 'production' : 'development'),
    ]);
    process.env.REACT_APP_BACKEND_WORKER_HASH = hash;
  }
  // The release workflow sets VERSION (0.1.<run>); Settings › About and repair shows it.
  process.env.REACT_APP_BUDGETIER_VERSION = process.env.VERSION ?? '';

  return {
    base: './',
    envPrefix: 'REACT_APP_',
    publicDir,
    build: {
      target: 'es2022',
      sourcemap: true,
      outDir: mode === 'mobile' ? 'dist-mobile' : 'dist',
      assetsDir: 'static',
      assetsInlineLimit: 0,
      chunkSizeWarningLimit: 4000,
    },
    server: {
      host: true,
      port: Number(process.env.PORT) || 5180,
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      },
    },
    preview: {
      port: Number(process.env.PORT) || 5180,
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      },
    },
    resolve: {
      conditions:
        mode === 'mobile'
          ? ['mobile', 'module', 'browser', 'default']
          : ['module', 'browser', 'default'],
      tsconfigPaths: true,
      alias: sharedAliases,
    },
    plugins: [
      forceNarrowLayout(),
      injectShims(),
      peggyLoader(),
      react(),
      ...(mode === 'mobile' ? [] : [serviceWorker('dist')]),
    ],
    test: {
      include: ['src/**/*.test.{ts,tsx}'],
      environment: 'node',
    },
  };
});
