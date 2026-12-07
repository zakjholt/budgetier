import type { FastifyInstance, FastifyReply } from 'fastify';
import { read, write } from '../actual.js';
import type { DB } from '../db.js';
import { AdminError, createGroup, createJar, deleteGroup, deleteJar, jarUsage, overview, spending, updateGroup, updateJar } from '../jarsAdmin.js';
import { acceptMany, acceptSuggestion, dismissSuggestion, listSuggestions, type Suggestion } from '../suggestions.js';

const MONTH = /^\d{4}-\d{2}$/;
const thisMonth = () => new Date().toISOString().slice(0, 7);

const STATUS: Record<string, number> = { not_found: 404, name_taken: 409, already_decided: 409, custom_template: 409, target_in_actual: 409, stale: 409, no_change: 409 };

async function handle<T>(reply: FastifyReply, fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AdminError) return reply.code(STATUS[e.code] ?? 400).send({ error: e.code, message: e.message });
    throw e;
  }
}

export function registerManageRoutes(app: FastifyInstance, db: DB) {
  app.get<{ Querystring: { month?: string } }>('/api/manage', async (req) => {
    const month = MONTH.test(req.query.month ?? '') ? req.query.month! : thisMonth();
    return read(() => overview(month));
  });

  // ----- groups -----
  app.post<{ Body: { name: string } }>('/api/groups', async (req, reply) =>
    handle(reply, async () => ({ id: await write(() => createGroup(req.body?.name)) })),
  );
  app.patch<{ Params: { id: string }; Body: { name?: string; hidden?: boolean } }>('/api/groups/:id', async (req, reply) =>
    handle(reply, async () => {
      await write(() => updateGroup(req.params.id, req.body ?? {}));
      return { ok: true };
    }),
  );
  app.delete<{ Params: { id: string }; Body: { moveTo?: string } }>('/api/groups/:id', async (req, reply) =>
    handle(reply, async () => {
      await write(() => deleteGroup(req.params.id, req.body?.moveTo));
      return { ok: true };
    }),
  );

  // ----- jars -----
  app.post<{ Body: { name: string; groupId: string; target?: unknown } }>('/api/jars', async (req, reply) =>
    handle(reply, async () => ({ id: await write(() => createJar(req.body ?? ({} as never))) })),
  );
  app.patch<{ Params: { id: string }; Body: { name?: string; groupId?: string; hidden?: boolean; target?: unknown } }>(
    '/api/jars/:id',
    async (req, reply) =>
      handle(reply, async () => {
        await write(() => updateJar(req.params.id, req.body ?? {}));
        return { ok: true };
      }),
  );
  app.delete<{ Params: { id: string }; Body: { moveTo?: string } }>('/api/jars/:id', async (req, reply) =>
    handle(reply, async () => {
      await write(() => deleteJar(req.params.id, req.body?.moveTo));
      return { ok: true };
    }),
  );
  app.get<{ Params: { id: string }; Querystring: { month?: string } }>('/api/jars/:id/usage', async (req, reply) =>
    handle(reply, () => read(() => jarUsage(req.params.id, MONTH.test(req.query.month ?? '') ? req.query.month! : thisMonth()))),
  );

  app.get<{ Querystring: { months?: string; categoryId?: string; endMonth?: string } }>('/api/spending', async (req) => {
    const months = Math.min(Math.max(Number(req.query.months ?? 3) || 3, 1), 24);
    const endMonth = MONTH.test(req.query.endMonth ?? '') ? req.query.endMonth! : thisMonth();
    return read(() => spending({ endMonth, months, categoryId: req.query.categoryId }));
  });

  // ----- suggestions -----
  app.get<{ Querystring: { status?: string } }>('/api/suggestions', async (req) => listSuggestions(db, req.query.status));
  app.post<{ Params: { id: string }; Body: { override?: Partial<Suggestion> } }>('/api/suggestions/:id/accept', async (req, reply) =>
    handle(reply, async () => ({ ok: true, result: await acceptSuggestion(db, req.params.id, req.user!.email, req.body?.override) })),
  );
  app.post<{ Body: { ids: string[] } }>('/api/suggestions/accept-many', async (req, reply) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || ids.some((x) => typeof x !== 'string')) {
      return reply.code(400).send({ error: 'bad_ids' });
    }
    return { results: await acceptMany(db, ids, req.user!.email) };
  });
  app.post<{ Body: { ids: string[] } }>('/api/suggestions/dismiss-many', async (req, reply) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200) return reply.code(400).send({ error: 'bad_ids' });
    for (const id of ids) {
      try {
        dismissSuggestion(db, id, req.user!.email);
      } catch {
        /* already decided */
      }
    }
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/suggestions/:id/dismiss', async (req, reply) =>
    handle(reply, async () => {
      dismissSuggestion(db, req.params.id, req.user!.email);
      return { ok: true };
    }),
  );
}
