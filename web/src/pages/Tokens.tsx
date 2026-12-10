import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiErrorText } from '../lib/api';
import { czDateTime } from '../lib/format';
import type { CompetitionListItem } from '../lib/types';

type Token = {
  id: string; name: string; created_at: number; last_used_at: number | null;
  competition_id: string | null; competition_short: string | null; competition_season: string | null;
};


// Personal API tokens for Claude Code skills (import-rozpis, import-soupiska), scripts and AI agents (MCP).
export function Tokens() {
  const mcpUrl = `${window.location.origin}/api/v1/mcp`;
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['tokens'], queryFn: () => api.get<{ tokens: Token[] }>('/tokens') });
  const competitions = useQuery({ queryKey: ['competitions'], queryFn: () => api.get<{ competitions: CompetitionListItem[] }>('/competitions') });
  // /tokeny?soutez=<id> (link from the competition overview) preselects a token for that competition only.
  const [params] = useSearchParams();
  const [scope, setScope] = useState(params.get('soutez') ?? '');
  const scopeComp = competitions.data?.competitions.find((c) => c.id === scope);
  const [name, setName] = useState(params.get('soutez') ? 'AI agent' : 'Claude Code');
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); await queryClient.invalidateQueries({ queryKey: ['tokens'] }); } catch (e) { setError(apiErrorText(e)); }
  };

  return (
    <div className="card">
      <div className="card-strip"><h2>API tokeny</h2>
        <span className="helper">Pro Claude Code skills a skripty: hlavička <span className="mono">Authorization: Bearer vs_…</span></span></div>
      <div className="card-body">
        {error && <div className="alert">{error}</div>}
        {created && (
          <div className="note">
            Nový token (zobrazí se jen teď — uložte si ho, např. do <span className="mono">~/.config/vedouci-souteze/token</span>):
            <div className="mono" style={{ marginTop: 6, fontWeight: 700, wordBreak: 'break-all' }}>{created}</div>
          </div>
        )}
        {!!data?.tokens.length && (
          <table className="table" style={{ marginBottom: 16 }}>
            <thead><tr><th>Název</th><th>Přístup</th><th>Vytvořen</th><th>Naposledy použit</th><th /></tr></thead>
            <tbody>
              {data.tokens.map((t) => (
                <tr key={t.id}>
                  <td style={{ fontWeight: 600 }}>{t.name}</td>
                  <td>{t.competition_id ? <>jen <span className="mono">{t.competition_short}</span> {t.competition_season}</> : 'všechny soutěže'}</td>
                  <td>{czDateTime(t.created_at)}</td>
                  <td>{t.last_used_at ? czDateTime(t.last_used_at) : <span className="muted">nikdy</span>}</td>
                  <td className="actions"><button className="btn btn-small btn-danger" onClick={() => window.confirm('Zneplatnit token?') && run(() => api.delete(`/tokens/${t.id}`))}>Zneplatnit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <form className="row" onSubmit={(e) => { e.preventDefault(); run(async () => setCreated((await api.post<{ token: string }>('/tokens', { name, competition_id: scope || null })).token)); }}>
          <input className="input" style={{ flex: 1, minWidth: 220 }} value={name} onChange={(e) => setName(e.target.value)} />
          <select className="input" style={{ width: 'auto' }} value={scope} onChange={(e) => setScope(e.target.value)} title="Přístup tokenu">
            <option value="">Všechny soutěže</option>
            {competitions.data?.competitions.map((c) => <option key={c.id} value={c.id}>Jen {c.short} {c.season}</option>)}
          </select>
          <button className="btn btn-primary">Vytvořit token</button>
        </form>
        <p className="helper-text" style={{ marginBottom: 0 }}>
          Token pro jednu soutěž je vhodný pro AI agenta: vidí jen tuto soutěž, smí ji doplnit z rozpisu (stejná zkratka
          {scopeComp ? <> <span className="mono">{scopeComp.short}</span> a sezóna {scopeComp.season}</> : ' a sezóna'}), nahrávat soupisky,
          kontakty a požadavky. Nezaloží jinou soutěž, nic nesmaže a nedostane se k tokenům. Se smazáním soutěže zanikne i token.
        </p>
      </div>
      <div className="card-strip"><h2>AI agent (MCP)</h2>
        <span className="helper">Založení soutěže z rozpisu, soupisky v libovolném formátu, údaje z e-mailů kapitánů</span></div>
      <div className="card-body">
        <p className="helper-text" style={{ marginTop: 0 }}>
          Agent (Claude Code, Claude Desktop, Cursor…) se připojí jako MCP server s vaším tokenem a pracuje s vašimi
          soutěžemi. Zápisy vždy nejdřív ukáže jako náhled; nic nemaže. Soupisky od agenta jsou v detailu družstva označené
          „AI agent“ i s jeho poznámkou — zkontrolujte je.
        </p>
        <div className="helper-text">URL serveru:</div>
        <div className="mono" style={{ wordBreak: 'break-all', marginBottom: 10 }}>{mcpUrl}</div>
        <div className="helper-text">Claude Code:</div>
        <div className="mono" style={{ wordBreak: 'break-all', marginBottom: 10 }}>
          claude mcp add --transport http vedouci-souteze {mcpUrl} --header "Authorization: Bearer {created ?? 'vs_…'}"
        </div>
        <div className="helper-text">Ostatní klienti: HTTP (Streamable HTTP) server s hlavičkou <span className="mono">Authorization: Bearer vs_…</span>;
          klienti bez podpory hlaviček přes <span className="mono">npx mcp-remote {mcpUrl} --header "Authorization: Bearer vs_…"</span>.</div>
      </div>
    </div>
  );
}
