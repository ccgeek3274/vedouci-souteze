import { describe, expect, it } from 'vitest';
import { diffRosters, inheritIds, type RosterPlayerLike } from '../roster/diff';

const p = (jmeno: string, over: Partial<RosterPlayerLike> = {}): RosterPlayerLike => ({ jmeno, rok: '', lok: '', fide: '', ozn: '', z: true, ...over });

describe('inheritIds', () => {
  const before = [
    p('Novák Jan', { lok: 100, rok: 1985, fide: 3301234 }),   // filled by the roster check
    p('Dvořák Petr', { lok: 101, rok: 1990 }),
    p('Svoboda Eva', { lok: 300, rok: 2001 }),                 // LOK confirmed by the vedoucí ("Doplnit LOK")
  ];
  it('keeps ids filled since the last version — a re-import of the same source is no change', () => {
    const after = inheritIds([p('Novák Jan', { lok: 100 }), p('Dvořák Petr', { lok: 101 }), p('Svoboda Eva')], before);
    expect(after[0]).toMatchObject({ lok: 100, rok: 1985, fide: 3301234 });
    expect(after[2]).toMatchObject({ lok: 300, rok: 2001 });
    const d = diffRosters(before, after);
    expect(d.changed).toEqual([]);
    expect(d.unchanged).toBe(3);
  });
  it('values from the new roster win', () => {
    expect(inheritIds([p('Novák Jan', { lok: 100, rok: 1986 })], before)[0]).toMatchObject({ rok: 1986, fide: 3301234 });
  });
  it('does not guess between same-named players', () => {
    const twins = [p('Černý Jan', { lok: 1, rok: 1960 }), p('Černý Jan', { lok: 2, rok: 1990 })];
    expect(inheritIds([p('Černý Jan'), p('Černý Jan')], twins).map((x) => x.lok)).toEqual(['', '']);
    expect(inheritIds([p('Černý Jan')], twins)[0].lok).toBe('');
  });
});
