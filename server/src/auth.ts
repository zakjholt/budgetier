import type { FastifyInstance } from 'fastify';
import { OAuth2Client } from 'google-auth-library';
import type { Config } from './config.js';
import type { DB } from './db.js';
import { randomId, sign, verify } from './crypto.js';

const SCOPES = ['openid', 'email', 'profile'];
const SESSION_COOKIE = 'bg_session';
const STATE_COOKIE = 'bg_oauth_state';
const SESSION_DAYS = 30;

export type SessionUser = { email: string; name: string };

declare module 'fastify' {
  interface FastifyRequest {
    user?: SessionUser;
  }
}

/** Google sign-in is only used to know who is using the app. It asks for name and email, nothing else. */
export function registerAuth(app: FastifyInstance, config: Config, db: DB) {
  const client = () => new OAuth2Client(config.google.clientId, config.google.clientSecret, config.google.redirectUri);
  const cookieOpts = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: config.secureCookies };

  // Every /api route except sign-in needs a signed-in, allowed person.
  app.addHook('preHandler', async (req, reply) => {
    if (!req.url.startsWith('/api/') || req.url.startsWith('/api/auth/') || req.url === '/api/health') return;
    const session = verify<SessionUser & { exp: number }>(req.cookies[SESSION_COOKIE], config.sessionSecret);
    if (!session || !config.allowedEmails.includes(session.email)) {
      return reply.code(401).send({ error: 'signed_out' });
    }
    req.user = { email: session.email, name: session.name };
  });

  app.get('/api/auth/google/start', async (_req, reply) => {
    const nonce = randomId();
    reply.setCookie(STATE_COOKIE, sign({ nonce, exp: Date.now() + 10 * 60_000 }, config.sessionSecret), {
      ...cookieOpts,
      maxAge: 600,
    });
    return reply.redirect(
      client().generateAuthUrl({ access_type: 'online', prompt: 'select_account', scope: SCOPES, state: nonce }),
    );
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    '/api/auth/google/callback',
    async (req, reply) => {
      const saved = verify<{ nonce: string }>(req.cookies[STATE_COOKIE], config.sessionSecret);
      reply.clearCookie(STATE_COOKIE, { path: '/' });
      if (req.query.error) return reply.redirect(`/signin?error=${encodeURIComponent(req.query.error)}`);
      if (!saved || !req.query.code || req.query.state !== saved.nonce) return reply.redirect('/signin?error=expired');

      const c = client();
      const { tokens } = await c.getToken(req.query.code);
      if (!tokens.id_token) return reply.redirect('/signin?error=no_identity');
      const claims = (await c.verifyIdToken({ idToken: tokens.id_token, audience: config.google.clientId })).getPayload();
      const email = claims?.email?.toLowerCase();
      if (!email || !claims?.email_verified) return reply.redirect('/signin?error=no_identity');
      if (!config.allowedEmails.includes(email)) return reply.redirect('/signin?error=not_allowed');

      const name = claims.given_name ?? claims.name ?? email;
      db.prepare(
        `INSERT INTO users (email, name, picture) VALUES (?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET name = excluded.name, picture = excluded.picture`,
      ).run(email, name, claims.picture ?? null);

      reply.setCookie(
        SESSION_COOKIE,
        sign({ email, name, exp: Date.now() + SESSION_DAYS * 86_400_000 }, config.sessionSecret),
        { ...cookieOpts, maxAge: SESSION_DAYS * 86_400 },
      );
      return reply.redirect('/');
    },
  );

  app.post('/api/auth/signout', async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (req) => req.user);
}
