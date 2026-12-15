// Starts Budgetier's self-hosted helper. Settings come from the environment;
// see docs/self-hosting.md.
import { createServer } from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createHelper, missingSettings } from './helper.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;

const config = {
  staticDir: env.STATIC_DIR ?? path.join(here, '..', 'dist'),
  dataDir: env.DATA_DIR ?? '/data',
  publicUrl: env.PUBLIC_URL ?? '',
  actualServerUrl: env.ACTUAL_SERVER_URL ?? '',
  googleClientId: env.GOOGLE_CLIENT_ID ?? '',
  googleClientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
  secret: env.BUDGETIER_SECRET ?? '',
  checkMinutes: Number(env.CHECK_MINUTES ?? 30),
};

const helper = createHelper(config);
const port = Number(env.PORT ?? 8080);

createServer((req, res) => void helper.handle(req, res)).listen(port, () => {
  console.log(`[budgetier] serving ${config.staticDir} on port ${port}`);
  const missing = missingSettings(config);
  if (missing.length) {
    console.log(`[budgetier] Gmail stays off until these are set: ${missing.join(', ')}`);
  } else {
    console.log(`[budgetier] checking Gmail every ${config.checkMinutes} minutes once it's connected`);
  }
  helper.start();
});

const shutdown = async () => {
  helper.stop();
  await helper.flush().catch(() => undefined);
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
