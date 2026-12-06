import { describe, expect, it } from 'vitest';
import { mailtoHref, regionAbbr, roundMailBody, roundMailSubject, teamEmails } from '../mail';

describe('teamEmails', () => {
  const teams = [
    { id: 'a', contacts: [{ role: 'kapitan', name: 'A', email: ' a@x.cz ' }, { role: 'rozhodci', name: 'R', email: 'r@x.cz' }] },
    { id: 'b', contacts: [{ role: 'kapitan', name: 'B', email: 'A@X.cz' }, { role: 'zastupce', name: 'Z', email: 'neni-mail' }, { role: 'komunikace', name: 'K', email: '' }] },
  ];
  it('dedupes case-insensitively, trims, skips invalid', () => {
    expect(teamEmails(teams)).toEqual(['a@x.cz', 'r@x.cz']);
  });
  it('filters roles', () => {
    expect(teamEmails(teams, new Set(['rozhodci']))).toEqual(['r@x.cz']);
  });
});

describe('round mail', () => {
  it('region abbreviation', () => {
    expect(regionAbbr('Středočeský šachový svaz (SŠS)')).toBe('SSS');
    expect(regionAbbr('Středočeský šachový svaz')).toBe('SSS');
    expect(regionAbbr('SŠS')).toBe('SSS');
    expect(regionAbbr('')).toBe('');
  });
  it('subject and body', () => {
    expect(roundMailSubject('Středočeský šachový svaz (SŠS)', 'RPB', 3, '18. 10. 2026')).toBe('SSS RPB - 3. kolo - 18. 10. 2026');
    expect(roundMailSubject('', 'RPB', 3, '')).toBe('RPB - 3. kolo');
    expect(roundMailBody(3, 'Karel Jukl')).toBe('Ahoj,\n\nposílám zpravodaj z 3. kola a prosím o kontrolu výsledků a upozornění na případné nesrovnalosti.\n\nKarel Jukl');
  });
  it('mailto', () => {
    expect(mailtoHref(['a@x.cz', 'b+c@y.cz'], 'A & B', 'x\ny')).toBe('mailto:a@x.cz,b%2Bc@y.cz?subject=A%20%26%20B&body=x%0Ay');
  });
});
