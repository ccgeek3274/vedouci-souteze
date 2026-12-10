// Roster check run by the Worker (agents without a browser, doc/feat-agent-api.md). Same logic as the browser
// run (web/src/lib/rosterCheck.ts): shared/roster/verify.ts over the chess.cz proxy core (cache + rate gate)
// and the cached registries; the result is stored exactly like PUT /teams/:id/roster-check.
import {
  describeMember, expectedBase, idsFromCheck, lookupRoster, openIssues, playerIssues, registryRows, withAccepted,
  type CzCheck, type Issue, type Registry, type VCheck,
} from '../../shared/roster/verify';
import type { ForeignerRow, HostingRow } from '../../shared/registry';
import { chessczGet } from './chesscz';
import { registryGet, SOURCES } from './registry';
import { now, updateStatement, type CompetitionRow, type TeamRow } from './db';

export const CURRENT_VERSION_SQL = 'rv.version = (SELECT MAX(version) FROM roster_versions x WHERE x.team_id = rv.team_id)';

type StoredPlayer = {
  id: number; position: number; name: string; birth_year: number | null; lok: number | null; fide: number | null;
  flags: string; base: number; guest_permit: number; struck: number; struck_reason: string;
  cz_json: string | null; cz_checked_at: number | null; v_json: string | null; accepted_issues: string;
};

/** Accepted roster check findings (issue texts) — stored as a JSON array. */
export function parseAccepted(s: unknown): string[] {
  try {
    const a = JSON.parse(String(s ?? '[]'));
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

export async function currentRosterPlayers(db: D1Database, teamId: string): Promise<StoredPlayer[]> {
  const { results } = await db.prepare(
    `SELECT rp.* FROM roster_players rp JOIN roster_versions rv ON rv.id = rp.roster_version_id
     WHERE rv.team_id = ? AND ${CURRENT_VERSION_SQL} ORDER BY rp.position`
  ).bind(teamId).all<StoredPlayer>();
  return results;
}

/** Store a check result (current version only). Shared by PUT /teams/:id/roster-check and the server run. */
export async function saveRosterCheck(
  db: D1Database, team: TeamRow,
  body: { club_code?: string; club_name?: string; players: { id: number; cz: unknown }[] },
): Promise<number> {
  const current = new Map((await currentRosterPlayers(db, team.id)).map((p) => [p.id, p]));
  const t = now();
  const stmts: D1PreparedStatement[] = [];
  for (const p of body.players) {
    const json = JSON.stringify(p.cz ?? null);
    const stored = current.get(p.id);
    if (!stored || !p.cz || json.length > 16000) continue;
    // Empty birth year / FIDE id are filled from chess.cz (found by id, same name); existing values are kept
    // (a difference is reported as a finding instead).
    const ids = idsFromCheck(stored, p.cz as CzCheck);
    stmts.push(db.prepare('UPDATE roster_players SET cz_json = ?, cz_checked_at = ?, birth_year = COALESCE(birth_year, ?), fide = COALESCE(fide, ?) WHERE id = ?')
      .bind(json, t, ids.birth_year, ids.fide, p.id));
  }
  const club = String(body.club_code ?? '').trim();
  if (/^[\w-]{1,10}$/.test(club) && club !== team.club_code) {
    stmts.push(updateStatement(db, 'teams', team.id, team.club_name || !body.club_name
      ? { club_code: club } : { club_code: club, club_name: String(body.club_name).slice(0, 200) }));
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return stmts.length;
}

async function loadRegistry(db: D1Database, season: string): Promise<{ registry: Registry | null; errors: string[] }> {
  const errors: string[] = [];
  const out: Record<string, (HostingRow | ForeignerRow)[]> = {};
  for (const [key, src] of Object.entries(SOURCES)) {
    const r = await registryGet<(HostingRow | ForeignerRow)[]>(db, key, src);
    if ('error' in r) { errors.push(r.error); out[key] = []; continue; }
    out[key] = r.data.filter((x) => x.season === season);
  }
  const registry = {
    hosting: [...out['hosting:confirmed'], ...out['hosting:unconfirmed']] as HostingRow[],
    foreigners: [...out['foreigners:confirmed'], ...out['foreigners:unconfirmed']] as ForeignerRow[],
  };
  // All sources down → the hosting / foreigner checks are skipped (undefined rows), not reported as missing.
  return { registry: errors.length === Object.keys(SOURCES).length ? null : registry, errors };
}

export type PlayerReport = {
  id: number; position: number; name: string; birth_year: number | null; lok: number | null; fide: number | null;
  flags: string; z: boolean; struck: boolean;
  checked: boolean;
  status: CzCheck['status'] | null;
  /** chess.cz record (found) or candidates by name (no LOK) — to resolve with the user. */
  chesscz?: string;
  candidates?: {
    name: string; birthYear: number | null; lok: number | null; fide: number | null; club: string; registration: string;
    eloLok: number | null; eloFide: number | null;
  }[];
  /** no_id: candidates were narrowed by birth year / rating from the roster (exactly one left = strong match). */
  matchedBy?: string[];
  /** no_id: total number of same-named candidates when more than the 5 listed. */
  candidateCount?: number;
  issues: Issue[];
};

/** Deficiencies of the stored roster (like the web: accepted findings and struck players left out). */
export function rosterReport(players: StoredPlayer[], team: Pick<TeamRow, 'club_code'>, comp: Pick<CompetitionRow, 'name' | 'boards'>): PlayerReport[] {
  const z = expectedBase(players, comp.boards);
  return players.map((p, i) => {
    const cz = p.cz_json ? (JSON.parse(p.cz_json) as CzCheck) : null;
    const v = p.v_json ? (JSON.parse(p.v_json) as VCheck) : null;
    const issues = p.struck ? [] : openIssues(withAccepted(
      playerIssues(p, cz, { clubCode: team.club_code, compName: comp.name, expectedZ: z[i], base: comp.boards, v }),
      parseAccepted(p.accepted_issues),
    ));
    return {
      id: p.id, position: p.position, name: p.name, birth_year: p.birth_year, lok: p.lok, fide: p.fide,
      flags: p.flags, z: !!p.base, struck: !!p.struck,
      checked: !!cz, status: cz?.status ?? null,
      ...(cz?.member ? { chesscz: describeMember(cz.member) } : {}),
      ...(cz?.status === 'no_id' ? {
        candidates: (cz.candidates ?? []).map((m) => ({
          name: m.fullName, birthYear: m.birthYear, lok: m.czeId, fide: m.fideId, club: m.clubName, registration: m.registration,
          eloLok: m.czeStdElo, eloFide: m.fideStdElo,
        })),
        ...(cz.matchedBy?.length ? { matchedBy: cz.matchedBy } : {}),
        ...(cz.candidateCount ? { candidateCount: cz.candidateCount } : {}),
      } : {}),
      issues,
    };
  });
}

/** Look the current roster up on chess.cz + registries, store the result, return the deficiencies. */
export async function runRosterCheck(db: D1Database, team: TeamRow, comp: CompetitionRow) {
  const players = await currentRosterPlayers(db, team.id);
  if (!players.length) return { error: 'Družstvo nemá soupisku' as const };
  const { registry, errors } = await loadRegistry(db, comp.season);
  const get = async (path: string) => {
    const r = await chessczGet(db, path);
    if (r.status === 200) return r.body.data;
    if (r.status === 404) return null;
    throw new Error(r.body.error);
  };
  const r = await lookupRoster(players, team.club_code, get);
  await saveRosterCheck(db, team, {
    club_code: r.clubCode,
    club_name: r.clubName,
    players: players.map((p, i) => {
      const cz = r.checks[i];
      return { id: p.id, cz: cz ? { ...cz, ...(registry ? registryRows(p, registry) : {}) } : null };
    }),
  });
  const fresh = await currentRosterPlayers(db, team.id);
  const clubCode = team.club_code || r.clubCode || null;
  const report = rosterReport(fresh, { club_code: clubCode }, comp);
  if (r.error) errors.push(`${r.error} — ověřeno jen částečně`);
  return {
    team: { id: team.id, name: team.name, club_code: clubCode, club_name: team.club_name || r.clubName },
    warnings: errors,
    players: report,
    summary: {
      players: report.length,
      unchecked: report.filter((p) => !p.checked).length,
      withIssues: report.filter((p) => p.issues.length).length,
      noLok: report.filter((p) => p.status === 'no_id').length,
    },
  };
}
