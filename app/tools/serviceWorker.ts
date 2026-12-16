// Fills in the web app's service worker (public/sw.js) after a build: the
// build's id and the list of every file the app needs, so the installed web
// app can keep all of them on the device and open without the network.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

/** Files the app never asks for: source maps, the engine's build stats and the worker itself. */
export function skipped(file: string) {
  return file === 'sw.js' || file.endsWith('.map') || file.endsWith('stats.json') || file.split('/').some(p => p.startsWith('.'));
}

export async function writeServiceWorker(outDir: string) {
  const target = path.join(outDir, 'sw.js');
  const entries = await readdir(outDir, { recursive: true, withFileTypes: true });
  const files = entries
    .filter(e => e.isFile())
    .map(e => path.relative(outDir, path.join(e.parentPath, e.name)).replaceAll(path.sep, '/'))
    .filter(f => !skipped(f))
    .sort();
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file);
    hash.update(await readFile(path.join(outDir, file)));
  }
  const build = hash.digest('hex').slice(0, 16);
  const source = await readFile(target, 'utf8');
  if (!source.includes('// @build') || !source.includes('// @files')) {
    throw new Error('sw.js is missing its @build or @files line');
  }
  const filled = source
    .replace(/^const BUILD = .*\/\/ @build$/m, `const BUILD = ${JSON.stringify(build)}; // @build`)
    .replace(/^const FILES = .*\/\/ @files$/m, `const FILES = ${JSON.stringify(files)}; // @files`);
  await writeFile(target, filled);
  return { build, files };
}
