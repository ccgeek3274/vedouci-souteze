// Ratings in the zpravodaj z kola (port of sscr-zpravodaj, docs/elo-zdroje-handoff.md). Sources: the round's results
// (rating as of the game, the original data), today's ratings from chess.cz rosters (/members/{id}/cze for players
// missing there) or a Swiss-Manager XML export. Types: 'fc' = FIDE, else national · 'f' = FIDE only · 'c' = national only.
// chess.cz games use "FIDE, else national" at every level seen (2025–27), but that is not guaranteed → detect + manual pick.
import { asArray } from '../roster/verify';
import type { CzGame, CzMatch } from './round';

export const ELO_MODES = { fc: 'FIDE/Národní', f: 'FIDE', c: 'Národní' } as const;
export type EloMode = keyof typeof ELO_MODES;
export const ELO_MODE_KEYS = Object.keys(ELO_MODES) as EloMode[];
export const isEloMode = (v: unknown): v is EloMode => typeof v === 'string' && v in ELO_MODES;

/** Current ratings by chess.cz player id: c = national, f = FIDE (0 = none). */
export type EloMap = Record<string, { c: number; f: number }>;
export type EloSource = 'kolo' | 'cz' | 'xml';

const SIDES = ['home', 'away'] as const;
type Side = (typeof SIDES)[number];
const pid = (g: CzGame, s: Side) => g[`${s}PlayerId`];
const pname = (g: CzGame, s: Side) => g[`${s}PlayerName`];
const isPlayer = (name: unknown) => !!name && name !== '-';
const gamesOf = (m: CzMatch) => asArray(m?.matchGames as any) as CzGame[];

/** Rating by type; with 'fc' a player without FIDE gets the national one, otherwise without the rating 0. */
export function eloPick(cur: { c: unknown; f: unknown } | undefined | null, mode: EloMode): number | null {
  if (!cur) return null;
  const c = Number(cur.c) || 0, f = Number(cur.f) || 0;
  return mode === 'c' ? c : mode === 'f' ? f : f || c;
}

/**
 * Type of rating guessed from the ratings in the games: FIDE vs. national by which one is closer (≥ 80 % of ≥ 3
 * votes; ratings change little between rounds), then players without FIDE decide 'fc' (they get national) vs. 'f' (0).
 */
export function detectEloMode(matches: CzMatch[], now: EloMap): { mode: EloMode | null; fide: number; cze: number } {
  let F = 0, N = 0, FB = 0, ST = 0;
  for (const m of asArray(matches as any) as CzMatch[]) {
    for (const g of gamesOf(m)) {
      for (const s of SIDES) {
        const cur = now[String(pid(g, s))];
        const rt = Number(g[`${s}PlayerRating`]) || 0;
        if (!cur || !isPlayer(pname(g, s))) continue;
        const c = Number(cur.c) || 0, f = Number(cur.f) || 0;
        if (!rt) { if (!f && c) ST++; continue; } // no FIDE and 0 in the game → FIDE only
        if (!f && c) { FB++; continue; } // no FIDE, a rating in the game → national as the fallback
        if (!c || !f || c === f) continue;
        const dc = Math.abs(rt - c), df = Math.abs(rt - f);
        if (df < dc) F++; else if (dc < df) N++;
      }
    }
  }
  const tot = F + N;
  let mode: EloMode | null = tot >= 3 && F >= 0.8 * tot ? 'fc' : tot >= 3 && N >= 0.8 * tot ? 'c' : null;
  if (mode === 'fc' && ST > FB) mode = 'f';
  return { mode, fide: F, cze: N };
}

/** Copy of the matches with ratings by now/mode; a player without current data (or "-") keeps the original rating. */
export function applyElo(matches: CzMatch[], now: EloMap, mode: EloMode): CzMatch[] {
  return (asArray(matches as any) as CzMatch[]).map((m) => ({
    ...m,
    matchGames: gamesOf(m).map((g) => {
      const o: CzGame = { ...g };
      for (const s of SIDES) {
        const v = eloPick(now[String(pid(g, s))], mode);
        if (v != null && isPlayer(pname(g, s))) o[`${s}PlayerRating`] = v;
      }
      return o;
    }),
  }));
}

/** chess.cz teams with line-ups in the round (their rosters carry today's ratings). */
export function eloTeams(matches: CzMatch[]): { id: number; name: string }[] {
  const out: { id: number; name: string }[] = [];
  for (const m of asArray(matches as any) as CzMatch[]) {
    if (!gamesOf(m).length) continue;
    for (const [id, name] of [[m.homeTeamId, m.homeTeamName], [m.awayTeamId, m.awayTeamName]] as const) {
      if (id != null && !out.some((x) => x.id === Number(id))) out.push({ id: Number(id), name: name || String(id) });
    }
  }
  return out;
}

/** Players of the round (chess.cz ids) missing in `now` → to be looked up one by one. */
export function missingIds(matches: CzMatch[], now: EloMap): number[] {
  const out: number[] = [];
  for (const m of asArray(matches as any) as CzMatch[]) {
    for (const g of gamesOf(m)) {
      for (const s of SIDES) {
        const id = Number(pid(g, s));
        if (id > 0 && !now[String(id)] && !out.includes(id)) out.push(id);
      }
    }
  }
  return out;
}

/** Roster rows (/team/{id}/roster) → now (adds to `into`). */
export function rosterElo(roster: unknown, into: EloMap = {}): EloMap {
  for (const r of asArray(roster as any[])) {
    if (r && r.playerId != null) into[String(r.playerId)] = { c: Number(r.playerCzeElo) || 0, f: Number(r.playerFideElo) || 0 };
  }
  return into;
}

/** Only the players of the round (a save point keeps no more). */
export function roundElo(matches: CzMatch[], now: EloMap): EloMap {
  const out: EloMap = {};
  for (const m of asArray(matches as any) as CzMatch[]) {
    for (const g of gamesOf(m)) for (const s of SIDES) { const k = String(pid(g, s)); if (now[k]) out[k] = now[k]; }
  }
  return out;
}

// ── Swiss-Manager XML: rosters as <list> ─────────────────────────────────────────────────────────
// <list><tno>team</tno><desk>…</desk><code>ID ČR</code><name>Příjmení Jméno</name><memo>Z,K</memo><cr>national</cr>
// <fide>FIDE</fide>…</list>. Ratings are as of uploading the rosters into SM. A flat format → regex (no DOMParser).

function xmlText(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .trim();
}
function xmlField(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*[^/])?>([\\s\\S]*?)</${tag}>`));
  return m ? xmlText(m[1]) : '';
}

export type SmPlayer = { code: string; name: string; team: string; c: number; f: number };

export function parseSmXml(text: string): { name: string; players: SmPlayer[] } {
  const s = String(text || '');
  if (!/<chess[\s>]/.test(s) || !/<list[\s>]/.test(s)) throw new Error('Soubor není XML export ze Swiss-Manageru (chybí soupisky).');
  const info = (s.match(/<info>([\s\S]*?)<\/info>/) || [])[1] || '';
  const players: SmPlayer[] = [];
  for (const b of s.match(/<list>[\s\S]*?<\/list>/g) || []) {
    const name = xmlField(b, 'name');
    if (name) players.push({ code: xmlField(b, 'code'), name, team: xmlField(b, 'tno'), c: Number(xmlField(b, 'cr')) || 0, f: Number(xmlField(b, 'fide')) || 0 });
  }
  return { name: xmlField(info, 'name'), players };
}

/** Name for pairing: no diacritics, case or suffixes ml./st./jr./sr. */
export const nameKey = (n: unknown) => String(n || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[.,]/g, ' ').replace(/\b(ml|st|jr|sr|nejml)\b/g, ' ').replace(/\s+/g, ' ').trim();

/** Ratings from the XML for the round's players: by ID ČR (`<code>` = playerId), else by an unambiguous name. */
export function xmlEloMap(players: SmPlayer[], matches: CzMatch[]): { now: EloMap; matched: number; total: number; missing: string[] } {
  const byCode = new Map<string, SmPlayer>();
  const byName = new Map<string, SmPlayer | null>(); // null = ambiguous
  for (const p of players) {
    if (p.code && Number(p.code) > 0) byCode.set(String(Number(p.code)), p);
    const k = nameKey(p.name);
    byName.set(k, byName.has(k) ? null : p);
  }
  const now: EloMap = {};
  const seen = new Set<string>();
  const missing: string[] = [];
  let total = 0, matched = 0;
  for (const m of asArray(matches as any) as CzMatch[]) {
    for (const g of gamesOf(m)) {
      for (const s of SIDES) {
        const id = pid(g, s), nm = pname(g, s);
        if (id == null || !isPlayer(nm) || seen.has(String(id))) continue;
        seen.add(String(id));
        total++;
        const p = (Number(id) > 0 ? byCode.get(String(Number(id))) : undefined) ?? byName.get(nameKey(nm));
        if (p) { now[String(id)] = { c: p.c, f: p.f }; matched++; } else missing.push(String(nm));
      }
    }
  }
  return { now, matched, total, missing };
}
