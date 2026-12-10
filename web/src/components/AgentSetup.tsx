import { useState } from 'react';
import { CopyField } from './CopyField';

// How to connect an AI agent to the MCP server (doc/feat-agent-api.md, "Připojení") — per-client instructions
// with the server URL and the freshly created token filled in.

type Client = { key: string; label: string; render: (url: string, token: string) => React.ReactNode };

const json = (v: unknown) => JSON.stringify(v, null, 2);

const CLIENTS: Client[] = [
  {
    key: 'claude-code', label: 'Claude Code',
    render: (url, token) => (
      <>
        <p>Spusťte v terminálu jednou tento příkaz (platí pro všechny vaše projekty):</p>
        <CopyField label="Příkaz" rows={2} value={`claude mcp add --scope user --transport http vedouci-souteze ${url} --header "Authorization: Bearer ${token}"`} />
        <p className="helper-text">Kontrola: v Claude Code příkaz <span className="mono">/mcp</span> — server <span className="mono">vedouci-souteze</span> má být „connected“.</p>
      </>
    ),
  },
  {
    key: 'claude-desktop', label: 'Claude Desktop',
    render: (url, token) => (
      <>
        <p>
          Claude Desktop se k serveru připojí přes pomocný program <span className="mono">mcp-remote</span>, potřebuje proto
          nainstalovaný <a href="https://nodejs.org" target="_blank" rel="noreferrer">Node.js</a>. V aplikaci otevřete
          Nastavení → Developer → Edit Config (soubor <span className="mono">claude_desktop_config.json</span>) a vložte:
        </p>
        <CopyField label="claude_desktop_config.json" rows={17} value={json({
          mcpServers: {
            'vedouci-souteze': {
              command: 'npx',
              args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH}'],
              env: { AUTH: `Bearer ${token}` },
            },
          },
        })} />
        <p className="helper-text">
          Máte-li v souboru už jiné servery, přidejte jen položku <span className="mono">"vedouci-souteze"</span> do
          existujícího <span className="mono">mcpServers</span>. Token je schválně v <span className="mono">env</span>{' '}
          (mezera v argumentu se na Windows rozbije). Po uložení Claude Desktop úplně ukončete a spusťte znovu.
        </p>
      </>
    ),
  },
  {
    key: 'gemini', label: 'Gemini CLI',
    render: (url, token) => (
      <>
        <p>Spusťte v terminálu:</p>
        <CopyField label="Příkaz" rows={2} value={`gemini mcp add -s user --transport http --header "Authorization: Bearer ${token}" vedouci-souteze ${url}`} />
        <p className="helper-text">Kontrola: <span className="mono">gemini mcp list</span>. Nastavení se uloží do <span className="mono">~/.gemini/settings.json</span>.</p>
      </>
    ),
  },
  {
    key: 'codex', label: 'Codex CLI',
    render: (url, token) => (
      <>
        <p>Do souboru <span className="mono">~/.codex/config.toml</span> (Windows: <span className="mono">%USERPROFILE%\.codex\config.toml</span>) připište:</p>
        <CopyField label="config.toml" rows={4} value={`[mcp_servers.vedouci-souteze]\nurl = "${url}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }\n`} />
        <p className="helper-text">Pak spusťte <span className="mono">codex</span>; připojené servery ukáže příkaz <span className="mono">/mcp</span>.</p>
      </>
    ),
  },
  {
    key: 'cursor', label: 'Cursor',
    render: (url, token) => (
      <>
        <p>Nastavení Cursoru → MCP → přidat server otevře soubor <span className="mono">~/.cursor/mcp.json</span>; vložte do něj:</p>
        <CopyField label="mcp.json" rows={10} value={json({ mcpServers: { 'vedouci-souteze': { url, headers: { Authorization: `Bearer ${token}` } } } })} />
        <p className="helper-text">Máte-li v souboru už jiné servery, přidejte jen položku <span className="mono">"vedouci-souteze"</span>.</p>
      </>
    ),
  },
  {
    key: 'vscode', label: 'VS Code (Copilot)',
    render: (url) => (
      <>
        <p>
          V paletě příkazů (Ctrl+Shift+P) zvolte <span className="mono">MCP: Open User Configuration</span> (nebo vytvořte
          v projektu <span className="mono">.vscode/mcp.json</span>) a vložte:
        </p>
        <CopyField label="mcp.json" rows={18} value={json({
          inputs: [{ id: 'vedouci-token', type: 'promptString', description: 'API token Vedoucí soutěže (vs_…)', password: true }],
          servers: { 'vedouci-souteze': { type: 'http', url, headers: { Authorization: 'Bearer ${input:vedouci-token}' } } },
        })} />
        <p className="helper-text">Token se do souboru nepíše — VS Code se na něj zeptá při prvním spuštění serveru. Agent musí být v režimu Agent.</p>
      </>
    ),
  },
  {
    key: 'web', label: 'ChatGPT / Claude.ai (web)',
    render: () => (
      <p>
        Webové chaty zatím připojit nejde: vlastní server tam přidáte jako „konektor“, který vyžaduje přihlášení přes OAuth,
        a to aplikace zatím neumí (je v plánu). Použijte zatím desktopovou aplikaci nebo agenta v terminálu (záložky vlevo).
      </p>
    ),
  },
];

export function AgentSetup({ token }: { token: string | null }) {
  const url = `${window.location.origin}/api/v1/mcp`;
  const [client, setClient] = useState(CLIENTS[0].key);
  const current = CLIENTS.find((c) => c.key === client)!;
  return (
    <>
      <div className="card-strip"><h2>AI agent — jak ho připojit</h2>
        <span className="helper">Založení soutěže z rozpisu, soupisky v libovolném formátu, údaje z e-mailů kapitánů</span></div>
      <div className="card-body agent-setup">
        <p style={{ marginTop: 0 }}>
          AI agent (Claude, Gemini, Codex, Cursor…) může s aplikací pracovat za vás: z rozpisu doplní soutěž, soupisky
          v libovolném formátu (e-soupiska, tabulka, text e-mailu, PDF, fotka) nahraje k družstvům a z e-mailů kapitánů
          zapíše kontakty, hrací místnost a požadavky. <b>Ke zprovoznění je třeba ve vašem AI agentovi nakonfigurovat
          MCP server včetně autorizace pomocí tokenu.</b> MCP je standardní rozhraní, přes které agent volá aplikaci;
          nastavuje se jednou.
        </p>
        <ol>
          <li>
            <b>Vytvořte token</b> (formulář výše). Pro agenta doporučujeme <b>token jen pro jednu soutěž</b>: soutěž nejdřív
            založte (stačí zkratka, sezóna, název a úroveň), agent ji pak doplní z rozpisu a k jiným soutěžím se nedostane.
            Token se zobrazí jen jednou — návody níže ho hned po vytvoření obsahují.
          </li>
          <li><b>Vyberte svého agenta</b> a proveďte uvedený krok (příkaz v terminálu nebo zápis do konfiguračního souboru).</li>
          <li><b>Agenta restartujte</b> nebo otevřete novou konverzaci — nástroje se načítají při startu.</li>
          <li><b>Ověřte připojení</b> dotazem: <i>„Jaké máš nástroje od vedouci-souteze a k jaké soutěži mám přístup?“</i></li>
          <li>
            <b>Pracujte běžně</b>, např. <i>„Doplň soutěž z přiloženého rozpisu“</i> nebo <i>„Nahraj soupisku z tohoto e-mailu“</i>.
            Postup práce agent dostane od serveru sám. Každý zápis nejdřív ukáže jako náhled a uloží ho až po vašem
            potvrzení; nic nemaže. Soupisky od agenta jsou v detailu družstva označené „AI agent“ i s jeho poznámkou —
            zkontrolujte je.
          </li>
        </ol>

        <div className="segmented" style={{ flexWrap: 'wrap', maxWidth: '100%', margin: '6px 0 14px' }}>
          {CLIENTS.map((c) => (
            <button key={c.key} type="button" className={c.key === client ? 'active' : ''} onClick={() => setClient(c.key)}>{c.label}</button>
          ))}
        </div>
        {!token && current.key !== 'web' && (
          <div className="note warn">Token se do návodu doplní po vytvoření výše; jinak za <span className="mono">vs_…</span> dosaďte svůj token.</div>
        )}
        {current.render(url, token ?? 'vs_…')}
        <p className="helper-text" style={{ marginBottom: 0 }}>
          Adresa serveru: <span className="mono">{url}</span> (Streamable HTTP, hlavička <span className="mono">Authorization: Bearer vs_…</span>).
          Jiný agent s podporou MCP se nastaví obdobně (adresa + hlavička), agent, který umí jen lokální servery,
          jako Claude Desktop. Token chraňte jako heslo; zneplatnit ho můžete výše.
        </p>
      </div>
    </>
  );
}
