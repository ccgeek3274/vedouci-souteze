// API token restricted to one competition (doc/feat-agent-api.md, "Token pro jednu soutěž").
// First line of defence: an allowlist of routes; the second is the scoped ownership lookups in lib/db.ts.

const ID = '[^/]+';
// Routes whose object (team, roster player, request) is checked by ownedTeam / ownedRequest… with the scope.
const OBJECT_ROUTES = [new RegExp(`^/teams/${ID}(/.*)?$`), new RegExp(`^/roster-players/${ID}$`), new RegExp(`^/requests/${ID}$`)];

/**
 * May a token scoped to `competitionId` call `method path`? `path` is relative to /api/v1.
 * Never: deleting anything, tokens, admin, creating competitions, other competitions.
 */
export function scopeAllows(method: string, path: string, competitionId: string): boolean {
  const m = method.toUpperCase();
  const p = path.replace(/\/+$/, '') || '/';
  if (m === 'DELETE') return false;
  if (m === 'GET' && (p === '/auth/me' || p === '/competitions' || p === '/registry' || p.startsWith('/registry/') || p.startsWith('/chesscz/'))) return true;
  if (m === 'POST' && (p === '/mcp' || p === '/import/competitions')) return true;
  const comp = p.match(new RegExp(`^/competitions/(${ID})(/.*)?$`));
  if (comp) return decodeURIComponent(comp[1]) === competitionId;
  return OBJECT_ROUTES.some((re) => re.test(p));
}
