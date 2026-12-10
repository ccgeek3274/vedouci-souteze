import { Hono } from 'hono';
import { authRequired } from '../middleware/auth';
import { generateApiToken, hashApiToken } from '../lib/apiToken';
import { ownedCompetition } from '../lib/db';
import type { AppEnv } from '../types';

// Personal API tokens for Claude Code skills / scripts / AI agents. The plain token is shown exactly once.
// competition_id = token restricted to one competition (lib/tokenScope.ts); scoped tokens cannot reach these routes.
const tokens = new Hono<AppEnv>();
tokens.use('*', authRequired);

tokens.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.created_at, t.last_used_at, t.competition_id, c.short AS competition_short, c.season AS competition_season
     FROM api_tokens t LEFT JOIN competitions c ON c.id = t.competition_id WHERE t.user_id = ? ORDER BY t.created_at DESC`
  ).bind(c.get('user').id).all();
  return c.json({ tokens: results });
});

tokens.post('/', async (c) => {
  const body = await c.req.json<{ name?: string; competition_id?: string | null }>().catch(() => null);
  const name = body?.name?.trim().slice(0, 80) || 'Claude Code';
  const competitionId = body?.competition_id || null;
  if (competitionId && !(await ownedCompetition(c, competitionId))) return c.json({ error: 'Soutěž nenalezena' }, 404);
  const token = generateApiToken();
  const id = crypto.randomUUID();
  await c.env.DB.prepare('INSERT INTO api_tokens (id, user_id, name, token_hash, competition_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, c.get('user').id, name, await hashApiToken(token), competitionId, Math.floor(Date.now() / 1000)).run();
  return c.json({ id, name, token, competition_id: competitionId }, 201);
});

tokens.delete('/:id', async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').bind(c.req.param('id'), c.get('user').id).run();
  if (!r.meta.changes) return c.json({ error: 'Token nenalezen' }, 404);
  return c.json({ ok: true });
});

export { tokens };
