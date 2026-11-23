# Napojení obecného AI agenta (návrh, neimplementováno)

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
| `verify_roster(team_id)` → nedostatky + kandidáti pro hráče bez ID | — | **nové** |
| `find_player(name)` | `GET /chesscz/members/name?search=` | proxy existuje |

Popisy formátů do nástrojů: `import_competitions` z `doc/import-format.md`, `import_roster` z typů `RosterDraft` /
`DraftExtra` (význam Z, K/ZK, H/V/C, `zakladCount`, pole `extra`). Instrukce serveru: pořadí kroků (soutěž → družstva →
soupisky → kontrola → nejasnosti s uživatelem), vždy náhled před `apply`, nejisté údaje do poznámky, nic si nedomýšlet
(chybějící LOK nechat prázdné).

### Autorizace
- Fáze 1: osobní API token (`vs_…`) v `Authorization: Bearer` — Claude Code, Claude Desktop a většina klientů.
- Fáze 2: OAuth pro custom connectory Claude.ai / ChatGPT (`@cloudflare/workers-oauth-provider`, přihlášení přes
  stávající Google login / účet s heslem).
- Volitelně rozsah tokenu (`scope` v `api_tokens`: čtení / import).

## Kontrola soupisky ve Workeru (předpoklad `verify_roster`)
Dnes kontrolu spouští frontend (`web/src/lib/rosterCheck.ts`) a výsledek ukládá `PUT /teams/:id/roster-check`.
Agent bez prohlížeče ji spustit nemůže. Návrh: endpoint `POST /teams/:id/roster-check/run`, který zavolá `verify.ts`
(čistý TS) s `chessczGet` (cache, rozestup ≥ 350 ms) a registry z `worker/lib/registry.ts`, uloží výsledek stejně
jako dnes a vrátí nedostatky + kandidáty. Využije ho i web (např. kontrola hned po importu). Ověření V v celé soutěži
zůstává samostatné.

## Ostatní
- Strojový popis API pro agenty s obecným HTTP nástrojem: `/api/v1/openapi.json` + krátký `/llms.txt`
  (nebo stránka „Pro AI agenty“ vedle Tokenů) — nízká priorita, MCP pokryje většinu.
- Skill `import-soupiska`: upravit — cizí formát agent přepíše do draftu (JSON) a importuje přes CLI/API s náhledem.

## Pořadí implementace
1. Kontrola soupisky ve Workeru (`verify_roster`).
2. MCP endpoint s nástroji z tabulky + instrukce, autorizace tokenem.
3. `source = 'agent'` + poznámka u verze soupisky (migrace `roster_versions.note`, zobrazení v detailu družstva).
4. Úprava skillu `import-soupiska` pro cizí formáty.
5. OAuth pro Claude.ai / ChatGPT.

## Otevřené otázky
- Má MCP vracet i stav pro „co ještě chybí“ (družstva bez soupisky, nevyřešené požadavky), aby agent sám navrhl další krok?
- Ukládat originál podkladu (příloha e-mailu) k verzi soupisky? Dnes jen název souboru; D1 na binárky není vhodné (R2).
