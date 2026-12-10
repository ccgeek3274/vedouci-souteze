import { describe, expect, it } from 'vitest';
import { scopeAllows } from '../tokenScope';

const C = 'comp-1';
const ok = (m: string, p: string) => scopeAllows(m, p, C);

describe('scopeAllows', () => {
  it('allows the own competition and its sub-resources', () => {
    expect(ok('GET', '/competitions')).toBe(true);
    expect(ok('GET', `/competitions/${C}`)).toBe(true);
    expect(ok('PATCH', `/competitions/${C}`)).toBe(true);
    expect(ok('POST', `/competitions/${C}/rosters/import`)).toBe(true);
    expect(ok('GET', `/competitions/${C}/roster-check`)).toBe(true);
    expect(ok('PUT', `/competitions/${C}/bulletins/initial`)).toBe(true);
  });
  it('allows object routes (checked by scoped ownership lookups)', () => {
    expect(ok('GET', '/teams/t1')).toBe(true);
    expect(ok('POST', '/teams/t1/roster-check/run')).toBe(true);
    expect(ok('PATCH', '/roster-players/p1')).toBe(true);
    expect(ok('PATCH', '/requests/r1')).toBe(true);
  });
  it('allows agent helpers', () => {
    expect(ok('GET', '/auth/me')).toBe(true);
    expect(ok('POST', '/mcp')).toBe(true);
    expect(ok('POST', '/import/competitions')).toBe(true);
    expect(ok('GET', '/chesscz/members/name')).toBe(true);
    expect(ok('GET', '/registry')).toBe(true);
    expect(ok('GET', '/registry/roster-check')).toBe(true);
  });
  it('denies other competitions, deletes, tokens, admin and creating competitions', () => {
    expect(ok('GET', '/competitions/comp-2')).toBe(false);
    expect(ok('PUT', '/competitions/comp-2/draw-numbers')).toBe(false);
    expect(ok('DELETE', `/competitions/${C}`)).toBe(false);
    expect(ok('DELETE', '/teams/t1')).toBe(false);
    expect(ok('DELETE', '/requests/r1')).toBe(false);
    expect(ok('POST', '/competitions')).toBe(false);
    expect(ok('GET', '/tokens')).toBe(false);
    expect(ok('POST', '/tokens')).toBe(false);
    expect(ok('GET', '/admin/users')).toBe(false);
    expect(ok('POST', '/auth/logout')).toBe(false);
    expect(ok('POST', '/chesscz/members')).toBe(false);
    expect(ok('GET', '/teams')).toBe(false);
  });
});
