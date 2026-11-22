import { describe, expect, it } from 'vitest';
import {
  applyElo, detectEloMode, eloPick, eloTeams, missingIds, nameKey, parseSmXml, rosterElo, roundElo, xmlEloMap, type EloMap,
} from '../bulletin/elo';
import { buildRoundModel, normalizeRoundConfig, parseRoundSnapshot, type CzGame, type CzMatch, type RoundInput } from '../bulletin/round';

// Ported from sscr-zpravodaj test/pure.test.js (eloPick, detectEloMode, applyElo, parseSmXml, xmlEloMap, nameKey).

const g = (hid: number, hr: number | null, aid: number, ar: number | null): CzGame => ({
  homePlayerId: hid, homePlayerName: `H${hid}`, homePlayerRating: hr, awayPlayerId: aid, awayPlayerName: `A${aid}`, awayPlayerRating: ar,
});

describe('elo', () => {
  it('eloPick — FIDE/národní with fallback, FIDE only, national only', () => {
    expect(eloPick({ c: 1500, f: 1600 }, 'fc')).toBe(1600);
    expect(eloPick({ c: 1500, f: 1600 }, 'f')).toBe(1600);
    expect(eloPick({ c: 1500, f: 1600 }, 'c')).toBe(1500);
    expect(eloPick({ c: 1454, f: 0 }, 'fc')).toBe(1454);
    expect(eloPick({ c: 1454, f: 0 }, 'f')).toBe(0);
    expect(eloPick({ c: 0, f: 2637 }, 'c')).toBe(0); // a foreigner, national only
    expect(eloPick({ c: 0, f: 0 }, 'fc')).toBe(0);
    expect(eloPick(undefined, 'fc')).toBeNull();
  });

  it('detectEloMode + applyElo — detection by the closer rating, replaced ratings', () => {
    const ms: CzMatch[] = [{ matchGames: [g(1, 1518, 2, 1891), g(3, 1684, 4, 1654)] }];
    const now: EloMap = { 1: { c: 1354, f: 1520 }, 2: { c: 1804, f: 1890 }, 3: { c: 1535, f: 1680 }, 4: { c: 1654, f: 0 } };
    expect(detectEloMode(ms, now)).toEqual({ mode: 'fc', fide: 3, cze: 0 });
    expect(detectEloMode([{ matchGames: [g(1, 1518, 4, 1654)] }], now).mode).toBeNull(); // too few votes
    const mixed: EloMap = { 1: { c: 1518, f: 1300 }, 2: { c: 1804, f: 1890 }, 3: { c: 1684, f: 1500 }, 4: { c: 1600, f: 1660 } };
    expect(detectEloMode(ms, mixed).mode).toBeNull();
    const out = applyElo(ms, now, 'c') as any;
    expect(out[0].matchGames[0].homePlayerRating).toBe(1354);
    expect(out[0].matchGames[1].awayPlayerRating).toBe(1654);
    expect((applyElo(ms, now, 'f') as any)[0].matchGames[1].awayPlayerRating).toBe(0);
    expect((ms[0].matchGames as CzGame[])[0].homePlayerRating).toBe(1518); // the original is not changed
    const out2 = applyElo([{ matchGames: [{ homePlayerId: 9, homePlayerName: 'X', homePlayerRating: 1000, awayPlayerName: '-', awayPlayerRating: null }] }], now, 'fc') as any;
    expect(out2[0].matchGames[0]).toMatchObject({ homePlayerRating: 1000, awayPlayerRating: null });
  });

  it('detectEloMode — players without FIDE tell FIDE/národní (fc) from FIDE only (f)', () => {
    const now: EloMap = { 1: { c: 1354, f: 1520 }, 2: { c: 1804, f: 1890 }, 3: { c: 1535, f: 1680 }, 4: { c: 1300, f: 0 } };
    expect(detectEloMode([{ matchGames: [g(1, 1520, 2, 1890), g(3, 1680, 4, 1300)] }], now).mode).toBe('fc');
    expect(detectEloMode([{ matchGames: [g(1, 1520, 2, 1890), g(3, 1680, 4, 0)] }], now).mode).toBe('f');
  });

  it('xmlEloMap — by name without ID (ml./st., diacritics), not ambiguous ones', () => {
    const players = [{ code: '', name: 'Skalický Petr', team: '1', c: 1500, f: 1600 },
      { code: '', name: 'Novák Jan', team: '1', c: 1400, f: 0 }, { code: '', name: 'Novák Jan', team: '2', c: 1300, f: 0 },
      { code: '1323', name: 'Pšenička Oldřich', team: '2', c: 1790, f: 1868 }];
    const ms: CzMatch[] = [{ matchGames: [
      { homePlayerId: 5, homePlayerName: 'Skalický Petr ml.', awayPlayerId: 6, awayPlayerName: 'Novák Jan' },
      { homePlayerId: 1323, homePlayerName: 'Pšenička O.', awayPlayerId: 7, awayPlayerName: '-' },
      { homePlayerId: null, homePlayerName: null, awayPlayerId: null, awayPlayerName: null },
    ] }];
    const r = xmlEloMap(players, ms);
    expect(r.now).toEqual({ 5: { c: 1500, f: 1600 }, 1323: { c: 1790, f: 1868 } });
    expect(r.total).toBe(3);
    expect(r.missing).toEqual(['Novák Jan']);
    expect(nameKey('Meca Viktor st.')).toBe(nameKey('MECA Viktor'));
  });

  it('parseSmXml — rejects a foreign file, decodes entities', () => {
    expect(() => parseSmXml('<html></html>')).toThrow(/Swiss-Manager/);
    const sm = parseSmXml('<chess><tournament><info><name>RP B</name></info><list><tno>1</tno><code /><name>O&apos;Neil &amp; Co</name><cr>0</cr><fide>2100</fide></list></tournament></chess>');
    expect(sm).toEqual({ name: 'RP B', players: [{ code: '', name: "O'Neil & Co", team: '1', c: 0, f: 2100 }] });
  });

  it('eloTeams, missingIds, rosterElo, roundElo', () => {
    const ms: CzMatch[] = [
      { homeTeamId: 10, homeTeamName: 'A', awayTeamId: 11, awayTeamName: 'B', matchGames: [g(1, 1500, 2, 1600)] },
      { homeTeamId: 12, homeTeamName: 'C', awayTeamId: 13, awayTeamName: 'D', matchGames: [] }, // no line-ups yet
    ];
    expect(eloTeams(ms)).toEqual([{ id: 10, name: 'A' }, { id: 11, name: 'B' }]);
    const now = rosterElo([{ playerId: 1, playerCzeElo: 1450, playerFideElo: 1510 }, { playerId: 99, playerCzeElo: 1200, playerFideElo: null }]);
    expect(now).toEqual({ 1: { c: 1450, f: 1510 }, 99: { c: 1200, f: 0 } });
    expect(missingIds(ms, now)).toEqual([2]);
    expect(roundElo(ms, now)).toEqual({ 1: { c: 1450, f: 1510 } });
  });

  it('model with replaced ratings, elo in the save point snapshot', () => {
    const inp: RoundInput = {
      kolo: 1, compName: 'RP', regionName: 'Stč', season: '2026/27', short: 'RPB', manager: '',
      results: [{ homeTeamId: 10, awayTeamId: 11, homeTeamName: 'A', awayTeamName: 'B', homeTeamScore: 1, awayTeamScore: 0,
        matchGames: [{ ...g(1, 1500, 2, 1600), homePlayerResult: 1, awayPlayerResult: 0 }] }],
      planned: null, rosters: {}, table: [], keyOfCz: new Map(), assigned: {}, standingsLater: false,
    };
    const cfg = normalizeRoundConfig({});
    expect(buildRoundModel(inp, cfg).matches[0].games[0]).toMatchObject({ homeElo: '1500', awayElo: '1600' });
    const elo = { now: { 1: { c: 1450, f: 0 } }, mode: 'fc' as const };
    expect(buildRoundModel(inp, cfg, { elo }).matches[0].games[0]).toMatchObject({ homeElo: '1450', awayElo: '1600' });
    const snap = parseRoundSnapshot({ snapshot: { standings: [], refs: {}, elo: { src: 'xml', label: 'XML x.xml', mode: 'c', now: elo.now } } });
    expect(snap?.elo).toEqual({ src: 'xml', label: 'XML x.xml', mode: 'c', now: elo.now });
    expect(parseRoundSnapshot({ snapshot: { standings: [], refs: {}, elo: { src: 'kolo', mode: 'c', now: {} } } })?.elo).toBeUndefined();
  });
});
