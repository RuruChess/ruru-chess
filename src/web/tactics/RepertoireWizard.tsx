/**
 * Leela + Maia + GM Specialists Repertoire Builder Wizard dialog.
 * Works seamlessly with all 6 signals or gracefully falls back to whatever signals are installed,
 * offering 1-click Lc0 (Leela + Maia) installation and instant AbortController cancellation.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Database, Play, Sparkles, Square, Swords, Users } from 'lucide-react';
import { START_FEN } from '../../core/chess.ts';
import {
  parseOpeningMoves,
  presetForElo,
  type GmSpecialist,
  type OpeningCatalogEntry,
  type RepertoireBuildResult,
  type RepertoireProgress,
  type RepertoireSide,
  type RepertoireStyle,
} from '../../core/repertoire/index.ts';
import { api, onServerEvent, type DbInfo } from '../api.ts';
import { Lc0Install } from '../components/Lc0Install.tsx';
import { Dialog, Progress } from '../components/ui.tsx';
import { L, fmtNum, language } from '../i18n.ts';
import { useLc0 } from '../play/lc0.ts';
import { reportError } from '../store.ts';

interface Capabilities {
  stockfish: { ready: boolean; engineId: string | null; name: string | null };
  leela: { ready: boolean; engineId: string | null; name: string | null };
  human: {
    maia2Ready: boolean;
    maia1Ready: boolean;
    maia1Levels: number[];
    leelaReady: boolean;
    activeTier: 'maia2' | 'maia1' | 'leela-prior' | 'none';
  };
  referenceDbs: Array<{ id: string; name: string; games: number; indexed: boolean }>;
}

interface BuildJobPayload {
  id: string;
  status: 'running' | 'done' | 'cancelled' | 'error';
  progress: RepertoireProgress;
  result?: RepertoireBuildResult;
  error?: string;
}

const DEFAULT_OPENING: OpeningCatalogEntry = {
  eco: 'C60',
  name: 'Ruy Lopez: Cozio Defense',
  pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 Nge7',
  movesSan: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nge7'],
  fen: 'r1bqkb1r/ppppnppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
};

export function RepertoireWizard({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (entry: DbInfo, side: RepertoireSide, openTrainer: boolean) => void | Promise<void>;
}) {
  const lc0 = useLc0();
  const [caps, setCaps] = useState<Capabilities | null>(null);

  // Step 1: Opening & side
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<OpeningCatalogEntry[]>([]);
  const [selected, setSelected] = useState<OpeningCatalogEntry>(DEFAULT_OPENING);
  const [customMoves, setCustomMoves] = useState('');
  const [side, setSide] = useState<RepertoireSide>('black');

  // Step 2: Elo & Style
  const [elo, setElo] = useState(1600);
  const [style, setStyle] = useState<RepertoireStyle>('solid');

  // Step 3: Signals & GM Specialists
  const [refDbId, setRefDbId] = useState('');
  const [useExplorer, setUseExplorer] = useState(true);
  const [useHuman, setUseHuman] = useState(true);
  const [useLeela, setUseLeela] = useState(true);
  const [useStockfish, setUseStockfish] = useState(true);
  const [specialists, setSpecialists] = useState<GmSpecialist[]>([]);
  const [loadingSpecs, setLoadingSpecs] = useState(false);
  const [selectedSpecs, setSelectedSpecs] = useState<string[]>([]);

  // Step 4: Build job & save
  const [job, setJob] = useState<BuildJobPayload | null>(null);
  const [saveName, setSaveName] = useState('');
  const [saving, setSaving] = useState(false);
  const jobIdRef = useRef<string | null>(null);

  const preset = useMemo(() => presetForElo(elo), [elo]);

  const effectiveOpening = useMemo(() => {
    const raw = customMoves.trim();
    if (raw) {
      const parsed = parseOpeningMoves(raw, START_FEN);
      if (parsed.movesSan.length > 0) {
        return {
          eco: '',
          name: query.trim() || L('Προσαρμοσμένο Άνοιγμα', 'Custom Opening'),
          pgn: raw,
          movesSan: parsed.movesSan,
          fen: parsed.fen,
        };
      }
    }
    return selected;
  }, [customMoves, query, selected]);

  const loadCaps = useCallback(async () => {
    try {
      const c = await api.get<Capabilities>('/api/repertoire/capabilities');
      setCaps(c);
      setRefDbId((prev) => {
        if (prev && c.referenceDbs.some((d) => d.id === prev)) return prev;
        const indexed = [...c.referenceDbs].filter((d) => d.indexed).sort((a, b) => b.games - a.games);
        return indexed[0]?.id ?? '';
      });
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    void loadCaps();
  }, [loadCaps, lc0?.leela, lc0?.maia.length]);

  // Debounced opening search from openings.tsv
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setMatches([]);
      return;
    }
    const t = setTimeout(() => {
      void api
        .get<{ openings: OpeningCatalogEntry[] }>(`/api/repertoire/openings?q=${encodeURIComponent(q)}&limit=8`)
        .then((r) => setMatches(r.openings))
        .catch(() => setMatches([]));
    }, 180);
    return () => clearTimeout(t);
  }, [query]);

  // Fetch GM specialists whenever refDbId, root FEN, or side changes
  useEffect(() => {
    if (!refDbId) {
      setSpecialists([]);
      setSelectedSpecs([]);
      return;
    }
    let alive = true;
    setLoadingSpecs(true);
    void api
      .post<{ totalGames: number; specialists: GmSpecialist[] }>('/api/repertoire/specialists', {
        dbId: refDbId,
        fen: effectiveOpening.fen,
        side,
      })
      .then((r) => {
        if (!alive) return;
        setSpecialists(r.specialists);
        setSelectedSpecs(r.specialists.slice(0, 3).map((s) => s.name));
      })
      .catch(() => {
        if (!alive) return;
        setSpecialists([]);
        setSelectedSpecs([]);
      })
      .finally(() => {
        if (alive) setLoadingSpecs(false);
      });
    return () => {
      alive = false;
    };
  }, [refDbId, effectiveOpening.fen, side]);

  // Subscribe to live server progress events
  useEffect(() => {
    return onServerEvent('repertoireBuild', (payload: BuildJobPayload) => {
      if (!payload || payload.id !== jobIdRef.current) return;
      setJob(payload);
      if (payload.status === 'done' && payload.result) {
        setSaveName(payload.result.title);
      }
    });
  }, []);

  const running = job?.status === 'running';
  const result = job?.status === 'done' ? job.result : null;

  const startBuild = async () => {
    if (running) return;
    try {
      const lang = language() === 'el' ? 'el' : 'en';
      const created = await api.post<BuildJobPayload>('/api/repertoire/build', {
        openingName: effectiveOpening.name,
        eco: effectiveOpening.eco,
        rootMovesSan: effectiveOpening.movesSan,
        rootFen: effectiveOpening.fen,
        side,
        elo,
        style,
        lang,
        refDbId: refDbId || null,
        useExplorer,
        useHuman,
        useLeela,
        useStockfish,
        selectedSpecialists: selectedSpecs,
      });
      jobIdRef.current = created.id;
      setJob(created);
    } catch (err) {
      reportError(err);
    }
  };

  const cancelBuild = async () => {
    const id = jobIdRef.current;
    if (!id) return;
    try {
      await api.post(`/api/repertoire/build/${id}/cancel`, {});
    } catch {
      // Ignore cancel error
    }
  };

  const handleClose = () => {
    if (running) void cancelBuild();
    onClose();
  };

  const handleSave = async (openTrainer: boolean) => {
    if (!result || saving) return;
    setSaving(true);
    try {
      const r = await api.post<{ entry: DbInfo; games: number }>('/api/repertoire/save', {
        jobId: job?.id,
        name: saveName.trim() || result.title,
        pgn: result.combinedPgn,
      });
      onClose();
      await onSaved(r.entry, side, openTrainer);
    } catch (err) {
      reportError(err);
    } finally {
      setSaving(false);
    }
  };

  const toggleSpec = (name: string) => {
    setSelectedSpecs((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  };

  const pct =
    job && job.progress.total > 0
      ? Math.min(100, Math.round((job.progress.done / job.progress.total) * 100))
      : 0;

  const needsLc0 = Boolean(caps && (!caps.leela.ready || (!caps.human.maia2Ready && !caps.human.maia1Ready)));

  return (
    <Dialog
      title={L('Χτίσε Ρεπερτόριο (Leela + Maia)', 'Build Repertoire (Leela + Maia)')}
      onClose={handleClose}
      width={740}
      footer={
        <>
          <button type="button" onClick={handleClose}>
            {L('Άκυρο', 'Cancel')}
          </button>
          {running ? (
            <button type="button" onClick={() => void cancelBuild()}>
              <Square size={14} aria-hidden />
              {L('Διακοπή', 'Stop')}
            </button>
          ) : !result ? (
            <button type="button" className="primary" onClick={() => void startBuild()}>
              <Sparkles size={14} aria-hidden />
              {L('Δημιουργία ρεπερτορίου', 'Build repertoire')}
            </button>
          ) : (
            <>
              <button type="button" disabled={saving} onClick={() => void startBuild()}>
                <Play size={14} aria-hidden />
                {L('Εκ νέου', 'Rebuild')}
              </button>
              <button type="button" disabled={saving} onClick={() => void handleSave(false)}>
                <Database size={14} aria-hidden />
                {L('Αποθήκευση βάσης', 'Save database')}
              </button>
              <button type="button" className="primary" disabled={saving} onClick={() => void handleSave(true)}>
                <Swords size={14} aria-hidden />
                {L('Αποθήκευση & Εξάσκηση', 'Save & Train')}
              </button>
            </>
          )}
        </>
      }
    >
      <div className="rw-body">
        {/* 1. Opening & Side */}
        <section className="rw-sec">
          <h3>{L('1. Άνοιγμα και πλευρά', '1. Opening and side')}</h3>
          <div className="rw-row">
            <div className="rw-search-wrap">
              <input
                type="text"
                value={query}
                disabled={running}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCustomMoves('');
                }}
                placeholder={L('Αναζήτηση ανοίγματος (π.χ. Cozio, Sicilian, Caro-Kann)…', 'Search opening (e.g. Cozio, Sicilian, Caro-Kann)…')}
              />
              {matches.length > 0 && (
                <div className="rw-matches">
                  {matches.map((m) => (
                    <button
                      key={`${m.eco}:${m.name}:${m.pgn}`}
                      type="button"
                      className="rw-match-item"
                      onClick={() => {
                        setSelected(m);
                        setQuery('');
                        setMatches([]);
                        setCustomMoves('');
                        setJob(null);
                      }}
                    >
                      <span className="rw-eco">{m.eco}</span>
                      <span className="rw-mname">{m.name}</span>
                      <span className="rw-mpgn">{m.pgn}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="rw-seg">
              <button
                type="button"
                className={side === 'white' ? 'primary' : ''}
                disabled={running}
                onClick={() => {
                  setSide('white');
                  setJob(null);
                }}
              >
                <span className="op-dot w" aria-hidden />
                {L('Λευκά', 'White')}
              </button>
              <button
                type="button"
                className={side === 'black' ? 'primary' : ''}
                disabled={running}
                onClick={() => {
                  setSide('black');
                  setJob(null);
                }}
              >
                <span className="op-dot b" aria-hidden />
                {L('Μαύρα', 'Black')}
              </button>
            </div>
          </div>
          <div className="rw-picked">
            <strong>{effectiveOpening.eco ? `${effectiveOpening.eco} ` : ''}{effectiveOpening.name}</strong>
            <span className="muted">{effectiveOpening.pgn}</span>
          </div>
          <input
            type="text"
            className="rw-custom-moves"
            value={customMoves}
            disabled={running}
            onChange={(e) => {
              setCustomMoves(e.target.value);
              setJob(null);
            }}
            placeholder={L('Προαιρετικά: δικές σου κινήσεις από την αρχή (π.χ. 1. e4 e5 2. Nf3 Nc6 3. Bb5 Nge7)', 'Optional: custom starting moves (e.g. 1. e4 e5 2. Nf3 Nc6 3. Bb5 Nge7)')}
          />
        </section>

        {/* 2. Elo & Style */}
        <section className="rw-sec">
          <h3>{L('2. Επίπεδο (Elo) και στυλ', '2. Rating (Elo) and style')}</h3>
          <div className="rw-elo-row">
            <label htmlFor="rw-elo-num">{L('Στόχος Elo:', 'Target Elo:')}</label>
            <input
              id="rw-elo-range"
              type="range"
              min={800}
              max={2400}
              step={50}
              value={elo}
              disabled={running}
              onChange={(e) => {
                setElo(Number(e.target.value));
                setJob(null);
              }}
            />
            <input
              id="rw-elo-num"
              type="number"
              min={600}
              max={2800}
              step={50}
              value={elo}
              disabled={running}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  setElo(v);
                  setJob(null);
                }
              }}
              className="rw-elo-input"
            />
          </div>
          <p className="muted small rw-preset-note">
            {L(
              `Βάθος +${preset.extraFullMoves} κινήσεις · κάλυψη ~${Math.round(preset.opponentCoverage * 100)}% · έως ${preset.maxPositions} κρίσιμες θέσεις. ${preset.focusEl}`,
              `Depth +${preset.extraFullMoves} moves · ~${Math.round(preset.opponentCoverage * 100)}% reply coverage · up to ${preset.maxPositions} key positions. ${preset.focusEn}`,
            )}
          </p>
          <div className="rw-styles">
            {(
              [
                ['solid', L('Ήρεμο / Στρατηγικό', 'Solid / Positional')],
                ['aggressive', L('Επιθετικό / Οξύ', 'Aggressive / Sharp')],
                ['simple', L('Απλό / Λίγη θεωρία', 'Simple / Low-Theory')],
                ['gm', L('Στυλ GM Specialists', 'GM Specialist Style')],
              ] as Array<[RepertoireStyle, string]>
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={style === k ? 'primary' : ''}
                disabled={running}
                onClick={() => {
                  setStyle(k);
                  setJob(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        {/* 3. Signals & GM Specialists */}
        <section className="rw-sec">
          <h3>{L('3. Πηγές ακριβείας και GM Specialists', '3. Accuracy signals and GM Specialists')}</h3>
          <div className="rw-signals">
            <label className="rw-chk">
              <input type="checkbox" checked={useExplorer} disabled={running} onChange={(e) => setUseExplorer(e.target.checked)} />
              <span>{L('Lichess Explorer (online)', 'Lichess Explorer (online)')}</span>
            </label>
            <label className="rw-chk">
              <input
                type="checkbox"
                checked={useHuman && Boolean(caps && caps.human.activeTier !== 'none')}
                disabled={running || !caps || caps.human.activeTier === 'none'}
                onChange={(e) => setUseHuman(e.target.checked)}
              />
              <span>
                {caps?.human.maia2Ready
                  ? L('Maia-2 ONNX (600-2600+ Elo)', 'Maia-2 ONNX (600-2600+ Elo)')
                  : caps?.human.maia1Ready
                    ? L('Maia (ανθρώπινες απαντήσεις)', 'Maia (human replies)')
                    : L('Maia (δεν έχει εγκατασταθεί)', 'Maia (not installed)')}
              </span>
            </label>
            <label className="rw-chk">
              <input
                type="checkbox"
                checked={useLeela && Boolean(caps?.leela.ready)}
                disabled={running || !caps?.leela.ready}
                onChange={(e) => setUseLeela(e.target.checked)}
              />
              <span>
                {caps?.leela.ready
                  ? L('Leela (WDL + Sharpness)', 'Leela (WDL + Sharpness)')
                  : L('Leela (δεν έχει εγκατασταθεί)', 'Leela (not installed)')}
              </span>
            </label>
            <label className="rw-chk">
              <input
                type="checkbox"
                checked={useStockfish && Boolean(caps?.stockfish.ready)}
                disabled={running || !caps?.stockfish.ready}
                onChange={(e) => setUseStockfish(e.target.checked)}
              />
              <span>
                {caps?.stockfish.ready
                  ? L('Stockfish Safety Gate', 'Stockfish Safety Gate')
                  : L('Stockfish (δεν βρέθηκε)', 'Stockfish (not found)')}
              </span>
            </label>
          </div>

          {needsLc0 && (
            <div className="rw-fallback-box">
              <p className="small muted">
                {L(
                  'Μπορείς να χτίσεις ρεπερτόριο και τώρα με όσα σήματα είναι διαθέσιμα (π.χ. Stockfish + Lichess Explorer), ή να εγκαταστήσεις Leela και Maia με 1 κλικ:',
                  'You can build a repertoire right now with the available signals (such as Stockfish + Lichess Explorer), or install Leela and Maia in 1 click:',
                )}
              </p>
              <Lc0Install compact />
            </div>
          )}

          <div className="rw-ref-row">
            <label htmlFor="rw-ref-db">{L('Βάση αναφοράς (GM Specialists):', 'Reference database (GM Specialists):')}</label>
            <select
              id="rw-ref-db"
              value={refDbId}
              disabled={running}
              onChange={(e) => setRefDbId(e.target.value)}
            >
              <option value="">{L('Καμία (χωρίς βάση αναφοράς)', 'None (no reference database)')}</option>
              {(caps?.referenceDbs ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({fmtNum(d.games)})
                </option>
              ))}
            </select>
          </div>

          {refDbId && (
            <div className="rw-specs">
              <div className="rw-specs-head">
                <Users size={14} aria-hidden />
                <span>
                  {loadingSpecs
                    ? L('Αναζήτηση GM Specialists στη βάση…', 'Searching GM Specialists in database…')
                    : specialists.length > 0
                      ? L(`Βρέθηκαν ${specialists.length} GM Specialists:`, `Found ${specialists.length} GM Specialists:`)
                      : L('Δεν βρέθηκαν παίκτες με αρκετές παρτίδες σε αυτή τη θέση.', 'No players with enough games found in this position.')}
                </span>
              </div>
              {specialists.length > 0 && (
                <div className="rw-spec-list">
                  {specialists.map((s) => (
                    <label key={s.playerId} className="rw-spec-chip">
                      <input
                        type="checkbox"
                        checked={selectedSpecs.includes(s.name)}
                        disabled={running}
                        onChange={() => toggleSpec(s.name)}
                      />
                      <span>
                        {s.name} ({fmtNum(s.games)}, {s.scorePct}%)
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 4. Progress & Preview */}
        {running && job && (
          <section className="rw-sec rw-progress">
            <div className="rw-prog-top">
              <span>
                {L('Χτίσιμο ρεπερτορίου…', 'Building repertoire…')}{' '}
                {job.progress.currentLine ? `(${job.progress.currentLine})` : ''}
              </span>
              <span className="tnum">
                {job.progress.done}/{job.progress.total} ({pct}%)
              </span>
            </div>
            <Progress value={pct / 100} />
          </section>
        )}

        {job?.status === 'cancelled' && (
          <div className="muted small">{L('Η δημιουργία ρεπερτορίου ακυρώθηκε.', 'Repertoire build was cancelled.')}</div>
        )}

        {job?.status === 'error' && (
          <div className="error-text small">{job.error}</div>
        )}

        {result && (
          <section className="rw-sec rw-preview">
            <div className="rw-preview-head">
              <Check size={16} aria-hidden />
              <strong>
                {L(
                  `Έτοιμο: ${result.stats.chapters} κεφάλαια, ${result.stats.positions} θέσεις, ${result.stats.totalLines} γραμμές (βάθος έως κίνηση ${result.stats.maxFullMove}).`,
                  `Ready: ${result.stats.chapters} chapters, ${result.stats.positions} positions, ${result.stats.totalLines} lines (depth up to move ${result.stats.maxFullMove}).`,
                )}
              </strong>
            </div>
            <div className="rw-chapters">
              {result.chapters.map((ch) => (
                <div key={ch.index} className="rw-ch-item">
                  <span className="rw-ch-title">{ch.title}</span>
                  <span className="muted small tnum">
                    {ch.lineCount} {L('γραμμές', 'lines')} · {ch.positionCount} {L('θέσεις', 'positions')}
                  </span>
                </div>
              ))}
            </div>
            <div className="rw-save-row">
              <label htmlFor="rw-save-name">{L('Όνομα βάσης:', 'Database name:')}</label>
              <input
                id="rw-save-name"
                type="text"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
              />
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}
