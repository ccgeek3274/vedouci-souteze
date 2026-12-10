import { createMiddleware } from 'hono/factory';
import { getCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { verifyJwt } from '../lib/jwt';
import { API_TOKEN_PREFIX, hashApiToken } from '../lib/apiToken';
import { scopeAllows } from '../lib/tokenScope';
import type { AppEnv, User } from '../types';

export const USER_COLUMNS = 'id, email, name, avatar_url, role, status, created_at';

// Browser sessions use the httpOnly `token` cookie (SPA and API share one origin).
// Authorization: Bearer accepts a personal API token (vs_…, scripts and Claude Code skills) or a JWT.
async function resolveUser(c: Context<AppEnv>): Promise<{ user: User | null; scope?: string; error?: { msg: string; code: 401 | 403 } }> {
  const authHeader = c.req.header('Authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : getCookie(c, 'token');

  if (!token) {
    return { user: null, error: { msg: 'Nepřihlášen', code: 401 } };
  }

  let userId: string;
  let scope: string | undefined;
  if (token.startsWith(API_TOKEN_PREFIX)) {
    const hash = await hashApiToken(token);
    const row = await c.env.DB.prepare('SELECT id, user_id, competition_id FROM api_tokens WHERE token_hash = ?').bind(hash)
      .first<{ id: string; user_id: string; competition_id: string | null }>();
    if (!row) {
      return { user: null, error: { msg: 'Neplatný API token', code: 401 } };
    }
    c.executionCtx.waitUntil(
      c.env.DB.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').bind(Math.floor(Date.now() / 1000), row.id).run()
    );
    userId = row.user_id;
    scope = row.competition_id ?? undefined;
  } else {
    const payload = await verifyJwt(token, c.env.JWT_SECRET);
    if (!payload) {
      return { user: null, error: { msg: 'Neplatný nebo expirovaný token', code: 401 } };
    }
    c.set('jwtPayload', payload);
    userId = payload.sub;
  }

  const user = await c.env.DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`)
    .bind(userId).first<User>();

  if (!user) {
    return { user: null, error: { msg: 'Uživatel nenalezen', code: 401 } };
  }
  if (user.status === 'blocked') {
    return { user: null, error: { msg: 'Účet byl zablokován', code: 403 } };
  }
  if (user.status !== 'active') {
    return { user: null, error: { msg: 'Účet čeká na schválení správcem', code: 403 } };
  }
  return { user, scope };
}

export const authRequired = createMiddleware<AppEnv>(async (c, next) => {
  const { user, scope, error } = await resolveUser(c);
  if (!user) {
    return c.json({ error: error!.msg }, error!.code);
  }
  c.set('user', user);
  if (scope) {
    // Token for one competition (AI agent): only its routes; lib/db.ts lookups are scoped as well.
    if (!scopeAllows(c.req.method, c.req.path.replace(/^\/api\/v1/, ''), scope)) {
      return c.json({ error: 'Token je omezen na jednu soutěž — tato operace není povolena' }, 403);
    }
    c.set('tokenScope', scope);
  }
  await next();
});

// Must run after authRequired (relies on c.get('user')).
export const adminRequired = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('user')?.role !== 'admin') {
    return c.json({ error: 'Vyžaduje oprávnění správce' }, 403);
  }
  await next();
});
