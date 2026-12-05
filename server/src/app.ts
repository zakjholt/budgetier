import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import type { Config } from './config.js';
import type { DB } from './db.js';
import { registerAuth } from './auth.js';
import { registerBudgetRoutes } from './routes/budget.js';
import { registerReceiptRoutes } from './routes/receipts.js';
import { registerJarRoutes } from './routes/jars.js';
import { registerManageRoutes } from './routes/manage.js';
import { registerMcp } from './mcp.js';

export async function buildApp(config: Config, db: DB, opts: { webDist?: string; logger?: boolean } = {}) {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: process.env.LOG_LEVEL ?? 'info' },
    trustProxy: true,
    bodyLimit: 1_048_576,
  });

  await app.register(cookie);
  registerAuth(app, config, db);
  registerBudgetRoutes(app, db);
  registerReceiptRoutes(app, db);
  registerJarRoutes(app);
  registerManageRoutes(app, db);
  registerMcp(app, config, db);
  app.get('/api/health', async () => ({ ok: true }));

  // The built web app, served from the same address so sign-in cookies just work.
  if (opts.webDist && fs.existsSync(opts.webDist)) {
    await app.register(fastifyStatic, { root: opts.webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/mcp')) return reply.code(404).send({ error: 'not_found' });
      return reply.sendFile('index.html');
    });
  }
  return app;
}
