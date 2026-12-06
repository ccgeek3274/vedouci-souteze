import { useState } from 'react';
import { useCompetition } from './CompetitionLayout';
import { TeamName } from '../../components/TeamName';
import { CopyField } from '../../components/CopyField';
import { ROLE_LABEL } from '../../lib/format';
import type { Contact } from '../../lib/types';
import { mailtoHref, teamEmails } from '../../../../shared/mail';

const ROLES: Contact['role'][] = ['kapitan', 'zastupce', 'komunikace', 'rozhodci'];

// Kontakty: e-mails of the teams' contacts to copy into a mail (all of them for a bulletin, or only some teams /
// roles for a specific mail). Contacts are edited on the team's page.
export function Contacts() {
  const { data } = useCompetition();
  const teams = [...data.teams.filter((t) => t.status === 'active'), ...data.teams.filter((t) => t.status === 'reserve')];
  const [picked, setPicked] = useState<Set<string>>(() => new Set(data.teams.filter((t) => t.status === 'active').map((t) => t.id)));
  const [roles, setRoles] = useState<Set<string>>(() => new Set(ROLES));

  const toggle = <T,>(set: Set<T>, v: T) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); return n; };
  const chosen = teams.filter((t) => picked.has(t.id));
  const emails = teamEmails(chosen, roles);
  const noEmail = chosen.filter((t) => !teamEmails([t], roles).length);
  const allActive = data.teams.filter((t) => t.status === 'active').map((t) => t.id);

  return (
    <>
      <div className="card">
        <div className="card-strip"><h2>E-maily</h2>
          <span className="helper">{emails.length} adres z {chosen.length} družstev</span>
        </div>
        <div className="card-body">
          <div className="contact-filter">
            <span className="eyebrow">Role</span>
            {ROLES.map((r) => (
              <label key={r} className="field-inline">
                <input type="checkbox" checked={roles.has(r)} onChange={() => setRoles((s) => toggle(s, r))} /> {ROLE_LABEL[r]}
              </label>
            ))}
            <span className="eyebrow" style={{ marginLeft: 12 }}>Družstva</span>
            <button className="btn btn-small" onClick={() => setPicked(new Set(allActive))}>Všechna</button>
            <button className="btn btn-small" onClick={() => setPicked(new Set())}>Žádné</button>
          </div>
          <CopyField label="Adresy (oddělené čárkou)" value={emails.join(', ')} rows={3} placeholder="Vyberte družstva s e-mailem v kontaktech"
            extra={emails.length ? <a className="btn btn-small" href={mailtoHref(emails)}>Otevřít v poště</a> : null} />
          {noEmail.length > 0 && (
            <p className="helper-text" style={{ marginTop: 8 }}>Bez e-mailu ve vybraných rolích: {noEmail.map((t) => t.name).join(', ')}</p>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-strip"><h2>Kontakty družstev</h2>
          <span className="helper">Úpravy kontaktů na stránce družstva (ikona u názvu).</span>
        </div>
        <div className="card-body table-scroll">
          {!teams.length ? <p className="muted">Žádná družstva.</p> : (
            <table className="table contacts-table">
              <thead><tr><th /><th>Družstvo</th><th>Role</th><th>Jméno</th><th>E-mail</th><th>Telefon</th></tr></thead>
              <tbody>
                {teams.map((t) => {
                  const cs = [...t.contacts].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
                  const rows = cs.length ? cs : [null];
                  return rows.map((ct, i) => (
                    <tr key={`${t.id}-${i}`} className={t.status === 'reserve' ? 'reserve' : undefined}>
                      {i === 0 && (
                        <>
                          <td rowSpan={rows.length}><input type="checkbox" checked={picked.has(t.id)} onChange={() => setPicked((s) => toggle(s, t.id))} aria-label={`Vybrat ${t.name}`} /></td>
                          <td rowSpan={rows.length}><TeamName id={t.id} name={t.name} bold />{t.status === 'reserve' && <span className="muted"> (náhradní)</span>}</td>
                        </>
                      )}
                      {ct ? (
                        <>
                          <td className="muted contact-line">{ROLE_LABEL[ct.role] ?? ct.role}</td>
                          <td className="contact-line">{ct.name}</td>
                          <td className="contact-line">{ct.email ? <a href={mailtoHref([ct.email])}>{ct.email}</a> : <span className="muted">—</span>}</td>
                          <td className="contact-line mono">{ct.phone}</td>
                        </>
                      ) : <td colSpan={4} className="muted">bez kontaktů</td>}
                    </tr>
                  ));
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}
