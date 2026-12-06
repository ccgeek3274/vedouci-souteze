# Napojení obecného AI agenta

Stav: fáze 1 implementována (kontrola soupisky ve Workeru, MCP s tokenem, `source = 'agent'` + poznámka,
skill `import-soupiska`). OAuth pro Claude.ai / ChatGPT (bod 5) zatím ne.

Cíl: vedoucí soutěže pracuje s **libovolným AI agentem** (Claude.ai, Claude Desktop, Claude Code, ChatGPT, Cursor…)
bez naklonovaného repa a bez node. Agent založí soutěž z rozpisu a plní ji daty ze soupisek a e-mailů kapitánů.
Dnešní skills `import-rozpis` / `import-soupiska` fungují jen v Claude Code nad tímto repem (CLI `scripts/cli.ts`).

## Scénáře
1. **Založení soutěže z rozpisu.** Uživatel předá PDF/text rozpisu (nebo rozdělení družstev) a řekne, kterou soutěž chce.
   Agent vyplní JSON podle `doc/import-format.md` jen pro ni (družstva v pořadí dokumentu), ukáže náhled, po potvrzení uloží.
   Typicky **dřív, než je soutěž na chess.cz** — `chesscz_comp_id` je volitelné, družstva se později spárují podle názvu
   (`teamNameScore`).
2. **Soupiska v jiném formátu + doplňující informace v e-mailu.** Agent přepíše cokoli (vlastní xlsx, tabulka v těle
   e-mailu, PDF, fotka) do `RosterDraft` (`shared/roster/draft.ts`), údaje z e-mailu do `extra` (kapitán, zástupce,
   místnost, přezůvky, preferovaný začátek, požadavky na losování, rozhodčí). Údaje, které přijdou samostatně / později,
   zapíše bez nové verze soupisky (kontakty, družstvo, požadavky).

## Rozhodnutí
- **Extrakci dělá agent, server validuje.** Pro agenta neděláme serverový parser cizích formátů; deterministický parser
  šablony (`shared/roster/xlsx.ts`) zůstává pro web a CLI. Pravidlo skillu „vlastní formáty nepodporujeme“ platí jen
  pro CLI cestu — v agentní cestě je přepis cizího formátu jeho přidaná hodnota.
- **LOK není povinné.** `normalizeDraft` vyžaduje jen seznam hráčů. Hráče bez ID dohledá kontrola soupisky podle jména
  (`verify.ts`, stav `no_id` + kandidáti); agent kandidáty vyřeší s uživatelem a soupisku naimportuje znovu s ID.
- **chess.cz volá jen Worker** (cache, ~3 req/s bez burstů, logika kontroly už existuje a výsledek se ukládá k soupisce).
  Agent api.chess.cz přímo nevolá; pro ad-hoc dotazy dostane `find_player` přes naši proxy.
- **Vše zapisující má výchozí režim náhled** (`apply: false`), agent má náhled ukázat uživateli. Import soupisky vytváří
  verzi → chyba agenta jde vrátit.
- **Žádné destruktivní nástroje** (mazání soutěží, družstev, uživatelů). Obsah soupisek a e-mailů je nedůvěryhodný
  (prompt injection v buňce soupisky) — agent jedná s právy uživatele, takže rozsah nástrojů je hlavní pojistka.
- **Původ dat:** import od agenta má `source = 'agent'` a krátkou poznámku agenta (z čeho četl, čím si není jistý);
  aplikace ji ukáže u verze soupisky, aby ji vedoucí zkontroloval.
- **Vlastnictví dat beze změny** — agent se autorizuje jako uživatel (`owner_id`).

## Rozhraní: MCP server ve stejném Workeru
Endpoint `/api/v1/mcp` (Streamable HTTP, bezstavový). MCP místo samostatného skillu: funguje ve všech běžných klientech,
uživatel jen přidá URL; postup práce je v `instructions` serveru a popisech nástrojů, takže ho agent dostane vždy.

| nástroj | backend | stav |
|---|---|---|
| `list_competitions` | `GET /competitions` | existuje |
| `get_competition(id)` — družstva, stav soupisek, požadavky | `GET /competitions/:id` (+ družstva) | existuje |
| `import_competitions(json, only, apply)` | `POST /import/competitions` | existuje |
| `import_roster(competition, draft, team_id?, note, apply)` | `POST /competitions/:id/rosters/import` | existuje, doplnit `source:'agent'` + poznámku |
| `update_team(team_id, venue?, prezuvky?, contacts?)` | `PATCH /teams/:id`, `PUT /teams/:id/contacts` | existuje |
| `add_request(competition, team_id, kind, text, …)` | `POST /competitions/:id/requests` | existuje |
| `verify_roster(team_id)` → nedostatky + kandidáti pro hráče bez ID | `POST /teams/:id/roster-check/run` | nové |
| `find_player(name)` | `GET /chesscz/members/name?search=` | proxy existuje |
| `get_team(team_id)` — kontakty, verze soupisky (zdroj, poznámka), hráči | `GET /teams/:id` | přidáno |

Popisy formátů do nástrojů: `import_competitions` z `doc/import-format.md`, `import_roster` z typů `RosterDraft` /
`DraftExtra` (význam Z, K/ZK, H/V/C, `zakladCount`, pole `extra`). Instrukce serveru: pořadí kroků (soutěž → družstva →
soupisky → kontrola → nejasnosti s uživatelem), vždy náhled před `apply`, nejisté údaje do poznámky, nic si nedomýšlet
(chybějící LOK nechat prázdné).

### Autorizace
- Fáze 1: osobní API token (`vs_…`) v `Authorization: Bearer` — Claude Code, Claude Desktop a většina klientů.
- Fáze 2: OAuth pro custom connectory Claude.ai / ChatGPT (`@cloudflare/workers-oauth-provider`, přihlášení přes
  stávající Google login / účet s heslem).
- Volitelně rozsah tokenu (`scope` v `api_tokens`: čtení / import).

## Implementace (fáze 1)
- `worker/routes/mcp.ts` — JSON-RPC nad `POST /api/v1/mcp`: `initialize` (vyjedná `protocolVersion`, vrací
  `instructions`), `ping`, `tools/list`, `tools/call`; notifikace → 202 bez těla; `GET`/`DELETE` → 405 (žádné SSE
  ani session). Odpovědi `application/json` (Streamable HTTP to dovoluje). Batch (pole) se zpracuje taky.
- `worker/routes/mcpTools.ts` — definice nástrojů (JSON Schema, popisy formátů pro agenta) a jejich backend.
  Nástroje volají REST API **znovu přes `app.request`** s hlavičkou `Authorization` volajícího → vlastnictví,
  validace a rate-limit chess.cz zůstávají na jednom místě; MCP nemá vlastní SQL.
- Autorizace: jen `Authorization: Bearer` (API token `vs_…` nebo JWT). Cookie session se pro MCP **nepřijímá**
  (POST z cizí stránky by jinak jel s právy přihlášeného uživatele). Špatný token → HTTP 401 už na transportu
  (klient ho ukáže jako problém přihlášení), ne jako chyba nástroje.
- Náhledy: zapisující nástroje bez `apply: true` nic neukládají a vrací `note` s pokynem ukázat náhled uživateli.
  `update_team` a `add_request` náhled skládají v MCP vrstvě (REST pro ně náhled nemá).
- `update_team.contacts` nahrazuje kontakty **jen v uvedených rolích** (REST `PUT /contacts` nahrazuje vše) —
  agent, který dostal jen rozhodčího, tím nesmaže kapitána.
- `add_request` u `draw_no` odhadne `draw_kind` z textu (`guessDrawKind`, jako import soupisky); požadavek má
  `source = 'agent'` (web: „od AI agenta“).
- `get_competition.todo`: družstva bez soupisky, soupisky s neověřenými hráči, počet nevyřízených požadavků
  (odpověď na otevřenou otázku — agent podle toho navrhne další krok).
- `verify_roster` vrací jen hráče s nedostatky / neověřené, OK hráče jako počet (krátká odpověď). Odsouhlasené
  nedostatky a vyškrtnutí hráči se nevracejí (stejně jako web).

### Kontrola soupisky na serveru
`worker/lib/rosterCheck.ts`: `runRosterCheck` = `lookupRoster` (`shared/roster/verify.ts`) nad `chessczGet`
(404 → `null`, jiná chyba → výjimka → částečný výsledek s varováním) + registry (`registryGet`, filtr sezóny).
Ukládá přes `saveRosterCheck`, který sdílí i `PUT /teams/:id/roster-check` (web). Když nejsou dostupné žádné
registry, kontrola hostování / cizinců se vynechá (ne „chybí potvrzení“). Trvá ~1 s na volání chess.cz
(rozestup 350 ms) + první načtení registrů; typicky do 15 s. Web dál kontroluje v prohlížeči (průběh po hráčích).
Kontrola V v celé soutěži zůstává jen ve webu.

### Původ dat
`roster_versions.source = 'agent'`, `note` (sloupec existoval od 0003, bez migrace). Web v detailu družstva
ukazuje „AI agent“ ve výběru verzí a upozornění s poznámkou agenta. CLI: `import-soupisky … --note "…"` nastaví
totéž (draft přepsaný agentem v Claude Code), `verify-soupiska <team_id>` = serverová kontrola.

### Připojení
Stránka API tokeny ukazuje URL a příkaz pro Claude Code
(`claude mcp add --transport http vedouci-souteze https://…/api/v1/mcp --header "Authorization: Bearer vs_…"`);
klienti bez vlastních hlaviček přes `npx mcp-remote … --header …`. Claude.ai / ChatGPT custom connector potřebuje
OAuth (fáze 2).

### Edge cases
- Klient, který po 401 zkouší OAuth discovery (`/.well-known/oauth-protected-resource`), dostane SPA (HTML) —
  bez OAuth je to očekávané; řeší fáze 2.
- Re-import se stejným obsahem verzi nevytvoří (`unchanged: true`), jen se nezmění poznámka.
- Hráč, kterému agent doplní LOK, se v nové verzi páruje podle LOK → stará kontrola (podle jména) se nepřenese,
  je potřeba znovu `verify_roster`.

## Ostatní
- Strojový popis API pro agenty s obecným HTTP nástrojem: `/api/v1/openapi.json` + krátký `/llms.txt`
  (nebo stránka „Pro AI agenty“ vedle Tokenů) — nízká priorita, MCP pokryje většinu.
- Skill `import-soupiska`: upravit — cizí formát agent přepíše do draftu (JSON) a importuje přes CLI/API s náhledem.

## Pořadí implementace
1. ✓ Kontrola soupisky ve Workeru (`verify_roster`).
2. ✓ MCP endpoint s nástroji z tabulky + instrukce, autorizace tokenem.
3. ✓ `source = 'agent'` + poznámka u verze soupisky (zobrazení v detailu družstva).
4. ✓ Úprava skillu `import-soupiska` pro cizí formáty.
5. OAuth pro Claude.ai / ChatGPT.

## Otevřené otázky
- ~~Stav „co ještě chybí“~~ → `get_competition.todo`.
- Ukládat originál podkladu (příloha e-mailu) k verzi soupisky? Dnes jen název souboru; D1 na binárky není vhodné (R2).
- Rozsah tokenu (čtení / import) — zatím ne, každý token má plná práva uživatele (nástroje nic nemažou).
