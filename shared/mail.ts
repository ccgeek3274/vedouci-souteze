// E-mail helpers for sending bulletins: recipients from team contacts, subject and body of the round bulletin mail.
import { stripDiacritics } from './text';

export type MailContact = { role: string; name: string; email: string };
export type MailTeam = { id: string; contacts: MailContact[] };

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/**
 * E-mail addresses of the contacts of `teams` (in their order), only `roles` when given; trimmed, invalid ones
 * skipped, each address once (case-insensitive, the first spelling wins).
 */
export function teamEmails(teams: MailTeam[], roles?: ReadonlySet<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of teams) {
    for (const c of t.contacts) {
      if (roles && !roles.has(c.role)) continue;
      const e = c.email.trim();
      if (!EMAIL.test(e) || seen.has(e.toLowerCase())) continue;
      seen.add(e.toLowerCase());
      out.push(e);
    }
  }
  return out;
}

/** "Středočeský šachový svaz (SŠS)" → "SSS": the abbreviation in parentheses, else initials; without diacritics. */
export function regionAbbr(region: string): string {
  const r = region.trim();
  const par = r.match(/\(([^()]+)\)\s*$/)?.[1]?.trim();
  const words = r.split(/\s+/).filter((w) => w.length > 2);
  const abbr = par || (words.length > 1 ? words.map((w) => w[0].toUpperCase()).join('') : r);
  return stripDiacritics(abbr);
}

/** "SSS RPB - 3. kolo - 18. 10. 2026" (parts that are missing are left out). */
export function roundMailSubject(region: string, short: string, nr: number, date: string): string {
  return [[regionAbbr(region), short.trim()].filter(Boolean).join(' '), `${nr}. kolo`, date].filter(Boolean).join(' - ');
}

export function roundMailBody(nr: number, signature: string): string {
  return `Ahoj,\n\nposílám zpravodaj z ${nr}. kola a prosím o kontrolu výsledků a upozornění na případné nesrovnalosti.\n\n${signature}`.trimEnd();
}

/** mailto: link; recipients comma-separated (RFC 6068), subject and body percent-encoded. */
export function mailtoHref(to: string[], subject = '', body = ''): string {
  const q = [subject && `subject=${encodeURIComponent(subject)}`, body && `body=${encodeURIComponent(body)}`].filter(Boolean).join('&');
  return `mailto:${to.map((e) => encodeURIComponent(e).replace(/%40/g, '@')).join(',')}${q ? `?${q}` : ''}`;
}
