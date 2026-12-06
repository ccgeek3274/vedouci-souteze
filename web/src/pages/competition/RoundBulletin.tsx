import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, apiErrorText } from '../../lib/api';
import { czDate, czDateTime } from '../../lib/format';
import { CopyField } from '../../components/CopyField';
import { mailtoHref, roundMailBody, roundMailSubject, teamEmails } from '../../../../shared/mail';
import { signatureName } from '../../../../shared/bulletin/initial';
import { useCompetition } from './CompetitionLayout';
import { RichEditor } from '../../components/RichEditor';
import { RefPicker, refOptions } from '../../components/RefPicker';
import { downloadBlob, SAVE_TEXT, saveTagClass, SavepointsCard, useBulletinDraft } from '../../bulletin/draft';
import { loadCzElo, loadRoundCz, refreshRoundCz, roundInput } from '../../bulletin/roundLoad';
import { buildRoundDocxBlob } from '../../bulletin/roundDocx';
import { buildRoundPdfBlob, roundPdfPageMap } from '../../bulletin/roundPdf';
import { paginate, type PageMap } from '../../bulletin/paginate';
import { issueDate, todayIso } from '../../../../shared/bulletin/initial';
import {
  detectEloMode, ELO_MODE_KEYS, ELO_MODES, eloTeams, isEloMode, parseSmXml, roundElo, xmlEloMap,
  type EloMap, type EloMode, type EloSource,
} from '../../../../shared/bulletin/elo';
import {
  buildRoundModel, FONT_PTS, normalizeRoundConfig, parseRoundSnapshot, PROFILE_KEYS, PROFILES, REF_LABEL, scheduleRound, STAND_HDRS,
  type RoundConfig, type RoundSnapshot,
} from '../../../../shared/bulletin/round';
import { asArray } from '../../../../shared/roster/verify';
import {
  HDR_DIST, MARGIN_B, MARGIN_T, MARGIN_X, matchCols, matchLayout, standingsLayout, sum, type Measure,
} from '../../../../shared/bulletin/roundLayout';

// Look of a new round draft = the last one chosen (per browser, like sscr-zpravodaj); each draft stores its own.
const PREFS_KEY = 'vs_round_bulletin';
const readPrefs = (): Partial<RoundConfig> => {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') ?? {}; } catch { return {}; }
};
const writePrefs = (c: RoundConfig) => {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ profile: c.profile, fontPt: c.fontPt, withRef: c.withRef })); } catch { /* private mode */ }
};

// Referees edited in the preview but not yet in a save point, per browser: { "compId/nr": { refs, at } }. Filling
// them in takes an afternoon — a reload or a closed tab must not lose them. A save point (or a restore) clears them.
const REFS_KEY = 'vs_round_refs';
type RefStash = { refs: Record<string, string>; at: number };
const STASH_DAYS = 60; // older entries are pruned on write
const readStashes = (): Record<string, RefStash> => {
  try { return JSON.parse(localStorage.getItem(REFS_KEY) ?? '{}') ?? {}; } catch { return {}; }
};
const readStash = (compId: string, nr: number): RefStash | null => {
  const s = readStashes()[`${compId}/${nr}`];
  return s && typeof s.at === 'number' && s.refs && typeof s.refs === 'object' && Object.keys(s.refs).length ? s : null;
};
const writeStash = (compId: string, nr: number, refs: Record<string, string> | null) => {
  try {
    const all = readStashes();
    const min = Date.now() - STASH_DAYS * 86_400_000;
    for (const k of Object.keys(all)) if (!(all[k]?.at > min)) delete all[k];
    if (refs && Object.keys(refs).length) all[`${compId}/${nr}`] = { refs, at: Date.now() };
    else delete all[`${compId}/${nr}`];
    localStorage.setItem(REFS_KEY, JSON.stringify(all));
  } catch { /* private mode */ }
};

// Type of rating chosen by hand, per competition and browser (as sscr-zpravodaj): { competition id: 'fc' | 'f' | 'c' }.
const ELO_MODE_KEY = 'vs_elo_mode';
const eloModeMap = (): Record<string, unknown> => {
  try { return JSON.parse(localStorage.getItem(ELO_MODE_KEY) ?? '{}') ?? {}; } catch { return {}; }
};
const saveEloMode = (compId: string, mode: EloMode) => {
  try { localStorage.setItem(ELO_MODE_KEY, JSON.stringify({ ...eloModeMap(), [compId]: mode })); } catch { /* private mode */ }
};

// Ratings in the document: the source (loaded sources stay in memory, switching does not reload) and the type.
type EloState = {
  sel: EloSource;
  cz: { now: EloMap; label: string } | null;
  xml: { now: EloMap; label: string } | null;
  mode: EloMode | null; // null with a loaded source = not detected → the user picks
  info: string; // how the type was chosen
};
const ELO_NONE: EloState = { sel: 'kolo', cz: null, xml: null, mode: null, info: '' };
const ELO_SOURCES: { key: EloSource; label: string; title: string }[] = [
  { key: 'kolo', label: 'Z kola', title: 'Ratingy z výsledků kola (k datu partie)' },
  { key: 'cz', label: 'chess.cz (dnes)', title: 'Aktuální ela ze soupisek na chess.cz' },
  { key: 'xml', label: 'XML', title: 'Ela ze soupisek v XML exportu ze Swiss-Manageru' },
];
const ELO_TITLES: Record<EloMode, string> = { fc: 'FIDE, kdo ho nemá, dostane národní', f: 'Jen FIDE (bez FIDE ela 0)', c: 'Jen národní (bez národního ela 0)' };

// Column widths are measured in the document font (Calibri, else the metrically identical Carlito from /fonts).
let canvas: HTMLCanvasElement | null = null;
const measure: Measure = (text, bold, fpt) => {
  const ctx = (canvas ??= document.createElement('canvas')).getContext('2d')!;
  ctx.font = `${bold ? 'bold ' : ''}${fpt}pt DocFont, Calibri, Carlito, sans-serif`;
  return ctx.measureText(text).width;
};
function useDocFont() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all(['10pt DocFont', 'bold 10pt DocFont'].map((f) => document.fonts.load(f))).catch(() => null).then(() => alive && setReady(true));
    return () => { alive = false; };
  }, []);
  return ready;
}

const px = (dxa: number) => `${(dxa / 15).toFixed(2)}px`; // 1 px = 15 DXA (preview 1:1 with the DOCX)
const ptPx = (v: number) => `${(v * 4 / 3).toFixed(2)}px`;
const css = (c?: string) => (c ? `#${c}` : '#000');
const ruleCss = (c: string | undefined, w = 1): CSSProperties => (c ? { borderBottom: `${w}px solid ${css(c)}`, paddingBottom: 1 } : {});
const Cols = ({ ws }: { ws: number[] }) => <colgroup>{ws.map((w, i) => <col key={i} style={{ width: px(w) }} />)}</colgroup>;

// Zpravodaj z kola (M9): port of sscr-zpravodaj. Results, standings and the round's schedule from chess.cz,
// referees from Nominace rozhodčích. The draft stores only the options and Různé; the referees as edited in the
// preview and the standings (whole chess.cz rows) are frozen only in save points (RoundSnapshot).
export function RoundBulletin({ nr }: { nr: number }) {
  const { data: detail } = useCompetition();
  const c = detail.competition;
  const qc = useQueryClient();
  const [progress, setProgress] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [resetN, setResetN] = useState(0);
  const fontReady = useDocFont();

  // Referees edited in the preview (home team key → name): page state, mirrored to localStorage until a save point.
  const [stash0] = useState(() => readStash(c.id, nr));
  const [refEdits, setRefEdits] = useState<Record<string, string>>(() => stash0?.refs ?? {});
  const [refsDirty, setRefsDirty] = useState(!!stash0); // edits not in any save point yet
  const [stashedAt, setStashedAt] = useState<number | null>(stash0?.at ?? null); // edits restored from the browser
  useEffect(() => { writeStash(c.id, nr, refsDirty ? refEdits : null); }, [c.id, nr, refEdits, refsDirty]);
  // Standings of a restored save point: page state only.
  const [frozen, setFrozen] = useState<{ standings: unknown[]; label: string; at: number } | null>(null);
  // Replaced ratings: page state too, frozen only in save points.
  const [elo, setElo] = useState<EloState>(ELO_NONE);
  const [eloDirty, setEloDirty] = useState(false);
  const [eloMsg, setEloMsg] = useState<{ text: string; ask?: boolean } | null>(null);
  const [eloBusy, setEloBusy] = useState('');
  const xmlInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!eloDirty) return; // edited referees survive in localStorage, ratings would be lost
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [eloDirty]);
  const eloNow = elo.sel === 'cz' ? elo.cz : elo.sel === 'xml' ? elo.xml : null;

  const draft = useBulletinDraft(c.id, `round-${nr}`, (raw) => normalizeRoundConfig(raw, readPrefs()), {
    snapshot: (): RoundSnapshot | null => (model && cz.data
      ? {
        standings: frozen?.standings ?? asArray(cz.data.table as unknown[]), refs: Object.fromEntries(model.matches.map((m) => [m.key, m.ref])),
        ...(elo.sel !== 'kolo' && eloNow && elo.mode
          ? { elo: { src: elo.sel, label: eloNow.label, mode: elo.mode, now: roundElo(cz.data.results, eloNow.now) } } : {}),
      }
      : null),
    onSavepoint: () => { setRefsDirty(false); setStashedAt(null); setEloDirty(false); },
    onRestore: (raw, sp) => {
      const snap = parseRoundSnapshot(raw);
      setRefEdits(snap?.refs ?? {});
      setFrozen(snap ? { standings: snap.standings, label: sp.label, at: sp.created_at } : null);
      setRefsDirty(false);
      setStashedAt(null);
      const e = snap?.elo;
      setElo((x) => (e
        ? { ...x, sel: e.src, [e.src]: { now: e.now, label: e.label }, mode: e.mode, info: `ze save pointu „${sp.label || 'bez názvu'}“` }
        : { ...x, sel: 'kolo', mode: null, info: '' }));
      setEloMsg(null);
      setEloDirty(false);
    },
  });
  const { stored, cfg, error, setError } = draft;
  const update = (fn: (x: RoundConfig) => RoundConfig) => draft.update(fn);
  const refsQ = useQuery({ queryKey: ['referees', c.id], queryFn: () => api.get<{ assignments: Record<string, string> }>(`/competitions/${c.id}/referees`) });
  const cz = useQuery({
    queryKey: ['round-cz', c.id, c.chesscz_comp_id, nr],
    queryFn: () => loadRoundCz(c.chesscz_comp_id!, nr, setProgress),
    enabled: !!c.chesscz_comp_id,
    staleTime: 5 * 60_000,
  });

  const model = useMemo(
    () => (cfg && cz.data && refsQ.data
      ? buildRoundModel(roundInput(detail, cz.data, nr, refsQ.data.assignments, todayIso()), cfg, {
        refs: refEdits, standings: frozen?.standings, elo: eloNow && elo.mode ? { now: eloNow.now, mode: elo.mode } : null,
      })
      : null),
    [cfg, cz.data, refsQ.data, detail, nr, refEdits, frozen, eloNow, elo.mode],
  );
  const contactsOf = useMemo(() => new Map(detail.teams.map((t) => [t.id, refOptions(t.contacts)])), [detail.teams]);
  const lay = useMemo(() => (model ? matchLayout(model.matches, model.fontPt, measure) : null), [model, fontReady]);
  const sl = useMemo(() => (model ? standingsLayout(model.standings, model.fontPt, measure) : null), [model, fontReady]);
  // Page breaks of the preview: estimate at once, then the real ones from the PDF laid out in the background.
  const docRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const cssRef = useRef<HTMLStyleElement>(null);
  const [pageMap, setPageMap] = useState<PageMap | null>(null);
  const structure = model && cfg ? [model.matches.length, cfg.withRef, cfg.fontPt, cfg.profile, model.standings.length].join() : '';
  useEffect(() => setPageMap(null), [structure]); // other blocks → the old map does not apply
  useEffect(() => {
    if (!model || !lay || !sl) return;
    let alive = true;
    const t = window.setTimeout(() => {
      roundPdfPageMap(model, lay, sl.cols).then((m) => alive && setPageMap(m)).catch(() => { /* the estimate stays */ });
    }, 300);
    return () => { alive = false; window.clearTimeout(t); };
  }, [model, lay, sl]);
  useLayoutEffect(() => {
    if (docRef.current && layerRef.current && cssRef.current) paginate(docRef.current, layerRef.current, cssRef.current, pageMap, MARGIN_B);
  });


  if (stored.isLoading || !cfg) return <div className="muted">Načítám…</div>;
  if (stored.error) return <div className="alert">{apiErrorText(stored.error)}</div>;

  const setLook = (patch: Partial<RoundConfig>) => update((x) => { const next = { ...x, ...patch }; writePrefs(next); return next; });
  const setRef = (key: string, value: string | null) => {
    setRefEdits((x) => {
      const next = { ...x };
      if (value === null) delete next[key]; else next[key] = value;
      return next;
    });
    setRefsDirty(true);
  };
  const download = async (kind: 'docx' | 'pdf') => {
    if (!model || !lay || !sl) return;
    setBusy(kind);
    setError(null);
    try {
      // the first download of a round freezes what was sent out
      if (!stored.data?.savepoints.length) await draft.savepoint(`automaticky při stažení ${kind.toUpperCase()}`);
      const blob = kind === 'docx' ? await buildRoundDocxBlob(model, lay, sl.cols) : await buildRoundPdfBlob(model, lay, sl.cols);
      downloadBlob(blob, `${model.fileName}.${kind}`);
    } catch (e) {
      setError(`${kind.toUpperCase()} se nepodařilo vytvořit: ${apiErrorText(e) ?? e}`);
    } finally {
      setBusy(null);
    }
  };
  const reloadCz = async () => {
    if (!c.chesscz_comp_id) return;
    setProgress('obnovuji');
    await refreshRoundCz(c.chesscz_comp_id, nr, cz.data);
    await qc.invalidateQueries({ queryKey: ['round-cz', c.id] });
  };

  // ── Ratings: Z kola · chess.cz (dnes) · XML, type FIDE/Národní · FIDE · Národní ──
  /** A source was loaded: the type chosen before for the competition, else detected, else the user picks. */
  const finishElo = (src: 'cz' | 'xml', now: EloMap, label: string, note = '') => {
    const saved = eloModeMap()[c.id];
    const det = detectEloMode(cz.data?.results ?? [], now);
    const mode = isEloMode(saved) ? saved : det.mode;
    setElo((x) => ({
      ...x, sel: src, [src]: { now, label }, mode,
      info: isEloMode(saved) ? 'vaše volba pro tuto soutěž' : det.mode ? `rozpoznáno z ratingů v zápasech (${Math.max(det.fide, det.cze)} z ${det.fide + det.cze})` : '',
    }));
    const text = [note, mode ? '' : 'Z dat nelze poznat, které elo soutěž používá — vyberte typ.'].filter(Boolean).join(' ');
    setEloMsg(text ? { text, ask: true } : null);
    setEloDirty(true);
  };
  const loadCz = async () => {
    if (!c.chesscz_comp_id || !cz.data) return;
    if (!eloTeams(cz.data.results).length) { setEloMsg({ text: 'Kolo zatím nemá sestavy — není co aktualizovat.', ask: true }); return; }
    setEloMsg(null);
    try {
      const now = await loadCzElo(c.chesscz_comp_id, cz.data.results, setEloBusy);
      finishElo('cz', now, `chess.cz k ${issueDate(todayIso())}`);
    } catch (e) {
      setEloMsg({ text: `Ela z chess.cz se nepodařilo načíst: ${apiErrorText(e) ?? e}`, ask: true });
    } finally {
      setEloBusy('');
    }
  };
  const loadXml = async (file: File | undefined) => {
    if (!file || !cz.data) return;
    try {
      const sm = parseSmXml(await file.text());
      const r = xmlEloMap(sm.players, cz.data.results);
      if (!r.total) { setEloMsg({ text: 'Kolo zatím nemá sestavy — není co aktualizovat.', ask: true }); return; }
      if (!r.matched) { setEloMsg({ text: `V XML (${sm.name || file.name}) není žádný hráč z tohoto kola — jiná soutěž?`, ask: true }); return; }
      finishElo('xml', r.now, `XML ${file.name}${sm.name ? ` (${sm.name})` : ''}`,
        r.missing.length ? `Z XML spárováno ${r.matched} z ${r.total} hráčů; bez ela z XML (ponecháno z kola): ${r.missing.join(', ')}.` : '');
    } catch (e) {
      setEloMsg({ text: `Chyba XML: ${e instanceof Error ? e.message : e}`, ask: true });
    }
  };
  const setEloSource = (src: EloSource) => {
    if (src === 'kolo') { setElo((x) => ({ ...x, sel: 'kolo' })); setEloMsg(null); setEloDirty(true); }
    else if (src === 'cz') { if (elo.cz) finishElo('cz', elo.cz.now, elo.cz.label); else void loadCz(); }
    else if (elo.xml) finishElo('xml', elo.xml.now, elo.xml.label);
    else xmlInput.current?.click();
  };
  const setEloMode = (mode: EloMode) => {
    saveEloMode(c.id, mode);
    setElo((x) => ({ ...x, mode, info: 'vaše volba pro tuto soutěž' }));
    setEloMsg(null);
    setEloDirty(true);
  };
  const eloLoaded = !!(elo.cz || elo.xml);

  const roundDate = detail.rounds.find((r) => r.round === nr)?.date || (cz.data ? scheduleRound(cz.data.schedule, nr)?.date : '') || '';

  const entered = model ? model.matches.filter((m) => m.score).length : 0;
  const isEdited = (m: { key: string; ref: string; assigned: string }) => refEdits[m.key] !== undefined && m.ref.trim() !== m.assigned;
  const overridden = model ? model.matches.filter(isEdited).length : 0;

  return (
    <>
      <div className="card">
        <div className="card-strip">
          <h2>Zpravodaj z {nr}. kola</h2>
          <span className={saveTagClass(draft.saveState)}>{SAVE_TEXT[draft.saveState]}</span>
        </div>
        <div className="card-body">
          {/* two rows: content options + downloads, then the look (the segmented groups do not fit on one line) */}
          <div className="bulletin-bar">
            <label className="field-inline">Datum vydání
              <input className="input input-sm" type="date" value={cfg.date ?? todayIso()}
                onChange={(e) => update((x) => ({ ...x, date: e.target.value || null }))} />
            </label>
            <label className="field-inline"><input type="checkbox" checked={cfg.withRef} onChange={(e) => setLook({ withRef: e.target.checked })} /> rozhodčí</label>
            <span className="spacer" />
            <button className="btn btn-primary" disabled={!model || !!busy} onClick={() => download('docx')}>{busy === 'docx' ? 'Vytvářím…' : 'Stáhnout DOCX'}</button>
            <button className="btn" disabled={!model || !!busy} onClick={() => download('pdf')}>{busy === 'pdf' ? 'Vytvářím…' : 'Stáhnout PDF'}</button>
          </div>
          <div className="bulletin-bar bulletin-bar-2">
            <span className="field-inline">Vzhled
              <span className="segmented" title="Záhlaví stránky, hlavička a nadpisy kapitol">
                {PROFILE_KEYS.map((k) => <button key={k} className={cfg.profile === k ? 'active' : ''} onClick={() => setLook({ profile: k })}>{PROFILES[k].name}</button>)}
              </span>
            </span>
            <span className="field-inline">Písmo
              <span className="segmented" title="Písmo tabulek, řádku Rozhodčí a textu Různé (pt)">
                {FONT_PTS.map((f) => <button key={f} className={cfg.fontPt === f ? 'active' : ''} onClick={() => setLook({ fontPt: f })}>{f}</button>)}
              </span>
              pt
            </span>
          </div>
          <p className="helper-text">
            Výsledky, pořadí a rozpis kola z chess.cz; rozhodčí z karty <Link to="../rozhodci">Nominace rozhodčích</Link> — ve zpravodaji
            je lze přepsat nebo vybrat z kontaktů družstev (▾). Přepsaní rozhodčí a pořadí se uloží jen v save pointu; první stažení
            DOCX/PDF kola ho vytvoří automaticky. Soubor: <span className="mono">{model?.fileName ?? '…'}</span>
          </p>
          {error && <div className="alert">{error}</div>}
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-strip"><h2>Zdroj dat</h2>
            <button className="btn btn-small" disabled={cz.isFetching || !c.chesscz_comp_id} onClick={reloadCz}>{cz.isFetching ? `Načítám ${progress}…` : 'Načíst znovu z chess.cz'}</button>
          </div>
          <div className="card-body">
            {!c.chesscz_comp_id && <p className="muted">Soutěž není spárovaná se soutěží na chess.cz (Přehled → chess.cz ID) — zpravodaj z kola potřebuje výsledky z chess.cz.</p>}
            {cz.error && <div className="alert">chess.cz: {apiErrorText(cz.error)}</div>}
            {model && (
              <ul className="list-plain source-list">
                <li><span className={`tag ${entered === model.matches.length && entered ? 'ok' : entered ? 'warn' : 'bad'}`}>{entered}/{model.matches.length}</span> Zápasy s výsledkem</li>
                <li><span className={`tag ${model.standings.length ? 'ok' : 'bad'}`}>{!model.standings.length ? 'chybí' : frozen ? 'save point' : 'chess.cz'}</span> Pořadí družstev</li>
                <li><span className={`tag${refsDirty ? ' warn' : ''}`}>{overridden ? `${overridden} přepsáno` : 'nominace'}</span> Rozhodčí
                  {refsDirty && <span className="muted"> — změny nejsou v žádném save pointu (drží je tento prohlížeč)</span>}
                  {refsDirty && stashedAt && (
                    <div className="muted">
                      Obnoveno z prohlížeče (změny z {czDateTime(Math.floor(stashedAt / 1000))}).{' '}
                      <button className="btn btn-small" onClick={() => {
                        if (!window.confirm('Zahodit přepsané rozhodčí a vrátit nominace?')) return;
                        setRefEdits({}); setRefsDirty(false); setStashedAt(null);
                      }}>Zahodit</button>
                    </div>
                  )}</li>
                <li><span className={`tag${eloDirty ? ' warn' : ''}`}>{elo.sel === 'kolo' ? 'z kola' : elo.mode ? ELO_MODES[elo.mode] : 'vyberte typ'}</span> Ela hráčů
                  <div className="muted">
                    {elo.sel === 'kolo' ? 'z výsledků kola (k datu partie)' : `${eloNow?.label ?? ''}${elo.info ? ` — ${elo.info}` : ''}`}
                    {eloDirty && ' — změny nejsou v žádném save pointu'}
                  </div></li>
              </ul>
            )}
            {model && (
              <div className="bulletin-bar elo-bar">
                {!eloLoaded ? (
                  <>
                    <button className="btn btn-small" disabled={!!eloBusy || cz.isFetching} onClick={loadCz} title="Načte aktuální ela hráčů kola ze soupisek na chess.cz">
                      {eloBusy ? `Načítám ${eloBusy}…` : 'Aktualizuj elo'}
                    </button>
                    <button className="btn btn-small" disabled={!!eloBusy} onClick={() => xmlInput.current?.click()} title="Ela ze soupisek v XML exportu ze Swiss-Manageru">Nahrát XML (Swiss-Manager)…</button>
                  </>
                ) : (
                  <>
                    <span className="segmented segmented-sm" title="Odkud se berou ela hráčů">
                      {ELO_SOURCES.map((s) => (
                        <button key={s.key} className={elo.sel === s.key ? 'active' : ''} title={s.title} disabled={!!eloBusy} onClick={() => setEloSource(s.key)}>
                          {s.key === 'cz' && eloBusy ? 'Načítám…' : s.label}
                        </button>
                      ))}
                    </span>
                    {elo.sel !== 'kolo' && (
                      <span className="segmented segmented-sm" title="Které elo se v soutěži používá">
                        {ELO_MODE_KEYS.map((k) => <button key={k} className={elo.mode === k ? 'active' : ''} title={ELO_TITLES[k]} onClick={() => setEloMode(k)}>{ELO_MODES[k]}</button>)}
                      </span>
                    )}
                    <button className="btn btn-small" onClick={() => xmlInput.current?.click()} title="Ela ze soupisek v XML exportu ze Swiss-Manageru">Nahrát XML…</button>
                  </>
                )}
                <input ref={xmlInput} type="file" accept=".xml,text/xml,application/xml" hidden
                  onChange={(e) => { void loadXml(e.target.files?.[0]); e.target.value = ''; }} />
                {eloBusy && eloLoaded && <span className="helper-text">Načítám {eloBusy}…</span>}
                {eloMsg && <span className={eloMsg.ask ? 'elo-msg warn' : 'elo-msg'}>{eloMsg.text}</span>}
              </div>
            )}
            {frozen && (
              <div className="bulletin-bar">
                <span className="helper-text">Pořadí ze save pointu „{frozen.label || 'bez názvu'}“ ({czDateTime(frozen.at)}).</span>
                <button className="btn btn-small" onClick={() => setFrozen(null)}>Použít aktuální z chess.cz</button>
              </div>
            )}
            {model && (model.noResults || model.warnings.length > 0 || (lay && !lay.fits) || (sl && !sl.fits)) && (
              <div className="issues">
                {model.noResults && <div className="warn">! {model.noResults}</div>}
                {model.warnings.map((w) => <div key={w} className="warn">! {w}</div>)}
                {((lay && !lay.fits) || (sl && !sl.fits)) && (
                  <div className="warn">! Při písmu {cfg.fontPt} pt se nejdelší {lay && !lay.fits ? 'jméno nebo název družstva ve výsledcích' : 'název družstva v pořadí'} nevejde na jeden řádek — v DOCX/PDF se zalomí. Zkuste menší písmo.</div>
                )}
              </div>
            )}
          </div>
        </div>
        <SavepointsCard draft={draft} hint="Koncept (ukládá se průběžně): datum, vzhled, písmo a text Různé. Přepsané rozhodčí drží do save pointu tento prohlížeč. Save point navíc zmrazí pořadí družstev (celé řádky z chess.cz), všechny rozhodčí kola a aktualizovaná ela; obnovení je vrátí. Výsledky se načtou vždy aktuální." />
      </div>

      {!model || !lay || !sl ? (
        <div className="card"><div className="card-body muted">{cz.isLoading ? `Načítám data z chess.cz (${progress})…` : c.chesscz_comp_id ? 'Načítám…' : 'Bez chess.cz nelze zpravodaj z kola sestavit.'}</div></div>
      ) : (
        <div className="doc-wrap">
          <style ref={cssRef} />
          <div className="rdoc pgdoc" ref={docRef} style={{ padding: `${px(HDR_DIST)} ${px(MARGIN_X)} ${px(MARGIN_B)}`, fontSize: ptPx(cfg.fontPt) }}>
            <div className="rdoc-top" data-pg-skip="" style={{ height: px(MARGIN_T - HDR_DIST) }}>
              <div className="rdoc-hdr" data-pg-hdr="" style={{ fontSize: ptPx(model.hdr.size), color: css(model.hdr.color), ...ruleCss(model.hdr.rule) }}>
                {model.hdr.c != null ? <span className="c">{model.hdr.c}</span> : <><span>{model.hdr.l ?? ''}</span><span>{model.hdr.r ?? ''}</span></>}
              </div>
            </div>
            {model.titles.map((t, i) => (
              <div key={i} data-pg={`t${i}`} data-pg-keep="" style={{
                fontSize: ptPx(t.size), fontWeight: t.bold ? 700 : 400, color: css(t.color), textAlign: t.align, marginBottom: ptPx(t.after),
                ...(model.profile.titleRule && i === model.titles.length - 1 ? { borderBottom: `1.5px solid ${css(model.profile.titleRule)}`, paddingBottom: ptPx(3) } : {}),
              }}>{t.text}</div>
            ))}
            {[0, 1, 2].map((ci) => (
              <Fragment key={ci}>
                <div className={`rdoc-h${ci === 0 ? ' first' : ''}`} data-pg={`h${ci}`} data-pg-keep="" style={{ fontSize: ptPx(model.chap.size), color: css(model.chap.color), ...ruleCss(model.chap.rule) }}>{model.chap.labels[ci]}</div>
                {ci === 0 && model.matches.map((m, mi) => (
                  <table key={m.nr} className="rdoc-res" data-pg={`m${mi}`} style={{ width: px(sum(matchCols(lay))) }}>
                    <Cols ws={matchCols(lay)} />
                    <tbody>
                      <tr className="mh"><td className="c">{m.nr}</td><td colSpan={2}>{m.home}</td><td className="c">{m.score}</td><td className="r" colSpan={2}>{m.away}</td></tr>
                      {m.games.map((g, gi) => (
                        <tr key={gi}><td className="c">{gi + 1}</td><td>{g.home}</td><td className="r">{g.homeElo}</td><td className="c">{g.result}</td><td>{g.awayElo}</td><td>{g.away}</td></tr>
                      ))}
                      {cfg.withRef && (
                        <tr><td colSpan={6}>{REF_LABEL}
                          <RefPicker idx={mi} value={m.ref} changed={isEdited(m)} placeholder={m.assigned ? undefined : 'nenominován'}
                            title={isEdited(m) ? `Přepsáno v tomto zpravodaji (Nominace rozhodčích: ${m.assigned || 'nikdo'})` : 'Z karty Nominace rozhodčích; přepsání platí jen pro tento zpravodaj'}
                            home={contactsOf.get(m.key) ?? []} away={contactsOf.get(m.awayKey) ?? []}
                            onChange={(v) => setRef(m.key, v)} onUndo={() => setRef(m.key, null)} />
                        </td></tr>
                      )}
                    </tbody>
                  </table>
                ))}
                {ci === 1 && (
                  <table className="rdoc-stand" data-pg="st" style={{ width: px(sum(sl.cols)) }}>
                    <Cols ws={sl.cols} />
                    <thead><tr>{STAND_HDRS.map((h, i) => <th key={h} className={i === 1 ? 'l' : 'c'}>{h}</th>)}</tr></thead>
                    <tbody>{model.standings.map((r, ri) => <tr key={ri}>{r.map((v, i) => <td key={i} className={i === 1 ? 'l' : 'c'}>{v}</td>)}</tr>)}</tbody>
                  </table>
                )}
                {ci === 2 && (
                  <div className="d-rich" data-pg="r">
                    <div className="d-rich-bar">
                      <span>Různé · {model.rozne.custom ? 'upraveno' : 'výchozí text (sleduje vedoucího a datum vydání)'}</span>
                      {model.rozne.custom && (
                        <button className="btn btn-small" onClick={() => {
                          if (!window.confirm('Vrátit sekci Různé na výchozí text? Úpravy se ztratí.')) return;
                          update((x) => ({ ...x, rozne: null }));
                          setResetN((n) => n + 1);
                        }}>Výchozí text</button>
                      )}
                    </div>
                    <RichEditor key={`${draft.version}-${resetN}-${JSON.stringify(model.rozne.defaults)}`} value={model.rozne.ops}
                      placeholder="Poznámky, pozvánky, kontakt…" onChange={(ops) => update((x) => ({ ...x, rozne: ops }))} />
                  </div>
                )}
              </Fragment>
            ))}
            <div className="pg-layer" ref={layerRef} />
          </div>
        </div>
      )}

      <RoundMail key={nr} nr={nr} date={roundDate} />
    </>
  );
}

// Sending the bulletin: recipients (all contacts of the active teams), subject and text to copy into a mail.
function RoundMail({ nr, date }: { nr: number; date: string }) {
  const { data: detail } = useCompetition();
  const c = detail.competition;
  const emails = teamEmails(detail.teams.filter((t) => t.status === 'active'));
  const autoSubject = roundMailSubject(c.region, c.short, nr, czDate(date));
  const autoBody = roundMailBody(nr, signatureName(c.manager_name));
  const [subject, setSubject] = useState<string | null>(null); // null = generated
  const [body, setBody] = useState<string | null>(null);
  const subj = subject ?? autoSubject;
  const text = body ?? autoBody;
  return (
    <div className="card no-print">
      <div className="card-strip"><h2>Rozeslání e-mailem</h2>
        {emails.length > 0 && <a className="btn btn-small" href={mailtoHref(emails, subj, text)}>Otevřít v poště</a>}
      </div>
      <div className="card-body">
        <CopyField label={`Příjemci (${emails.length})`} value={emails.join(', ')} rows={2} placeholder="Družstva nemají v kontaktech e-maily"
          extra={<Link className="btn btn-small" to="../kontakty">Výběr podle družstev…</Link>} />
        <CopyField label="Předmět" value={subj} onChange={setSubject}
          extra={subject !== null && <button className="btn btn-small" onClick={() => setSubject(null)}>Výchozí</button>} />
        <CopyField label="Text" value={text} rows={6} onChange={setBody}
          extra={body !== null && <button className="btn btn-small" onClick={() => setBody(null)}>Výchozí</button>} />
        <p className="helper-text" style={{ marginTop: 8 }}>Zpravodaj (DOCX/PDF) přiložte ke zprávě ručně — odkaz „Otevřít v poště“ přílohu přidat neumí.</p>
      </div>
    </div>
  );
}
