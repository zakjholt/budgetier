import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { initActual, shutdownActual } from './actual.js';
import { buildApp } from './app.js';
import { rematchAll } from './receipts/store.js';

const config = loadConfig();
const db = openDb(config.dataDir);
const here = path.dirname(fileURLToPath(import.meta.url));
const app = await buildApp(config, db, { webDist: process.env.WEB_DIST ?? path.resolve(here, '../../web/dist') });

app.log.info('Connecting to Actual…');
await initActual(config.actual, config.dataDir);
app.log.info('Budget loaded.');

await app.listen({ port: config.port, host: '0.0.0.0' });

// Charges often post a few days after the receipt arrives, so keep looking.
const timer = setInterval(() => {
  rematchAll(db).catch((err) => app.log.error({ err }, 'rematch failed'));
}, 15 * 60_000);

async function stop() {
  clearInterval(timer);
  await app.close();
  await shutdownActual();
  db.close();
  process.exit(0);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
