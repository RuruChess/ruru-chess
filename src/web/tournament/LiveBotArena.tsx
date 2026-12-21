/**
 * Live Bot Broadcast Arena for Private Tournaments:
 * - Plays all selected Bot-vs-Bot boards of a round LIVE, move-by-move, sharing the local engine cleanly.
 * - Supports both Multi-Board Grid View (watch every board simultaneously like a real tournament hall)
 *   and Focus View (large board + full move notation + evaluation).
 * - Live speed selector (`1x`, `Fast`, `Instant`) works on the fly without restarting games.
 * - Automatically saves every completed game's official result AND real PGN to the tournament database.
 */
import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, Bot, Check, Grid2x2, Maximize2, Pause, Play, X } from 'lucide-react';
import { makeMoveCode, parseSquare, START_FEN } from '../../core/chess.ts';
import type { GameRef } from '../../core/tournament/state.ts';
import type { Player, Result } from '../../core/tournament/types.ts';
import { Board } from '../components/Board.tsx';
import { Segmented } from '../components/ui/Segmented.tsx';
import { L } from '../i18n.ts';
import { newTabId, useApp } from '../store.ts';
import { useBoardSettings } from '../tactics/common.tsx';
import { createStepBotMatch, stepBotVsBotMatch, type StepBotMatch } from './botMatch.ts';

export interface LiveBotBoardSpec {
  key: string;
  ref: GameRef;
  boardNo: number;
  roundLabel: string;
  date: string;
  white: Player;
  black: Player;
}

type SpeedMode = 'live' | 'fast' | 'instant';

const SPEED_DELAY_MS: Record<SpeedMode, number> = {
  live: 620,
  fast: 140,
  instant: 0,
};

function uciToCode(u: string | undefined): number | undefined {
  if (!u || u.length < 4) return undefined;
  const from = parseSquare(u, 0);
  const to = parseSquare(u, 2);
  return from >= 0 && to >= 0 ? makeMoveCode(from, to) : undefined;
}

function fmtEval(cp: number | null): string {
  if (cp === null) return '';
  if (Math.abs(cp) >= 9000) return cp > 0 ? '+M' : '-M';
  const v = cp / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
}

interface BoardViewState {
  spec: LiveBotBoardSpec;
  fen: string;
  lastMove?: string;
  sans: string[];
  scoreCp: number | null;
  result: Result | null;
  pgn: string | null;
  saved: boolean;
}

export function LiveBotArena({
  tournamentName,
  boards,
  engineId,
  leelaId,
  initialFocusKey,
  onRecordGame,
  onClose,
}: {
  tournamentName: string;
  boards: LiveBotBoardSpec[];
  engineId: string;
  leelaId: string;
  initialFocusKey?: string | null;
  onRecordGame: (ref: GameRef, result: Result, pgn: string) => Promise<string>;
  onClose: () => void;
}) {
  const bs = useBoardSettings();
  const [speed, setSpeed] = useState<SpeedMode>('live');
  const [paused, setPaused] = useState(false);
  const [focusKey, setFocusKey] = useState<string | null>(initialFocusKey ?? (boards.length === 1 ? boards[0].key : null));
  const [error, setError] = useState('');
  const [views, setViews] = useState<BoardViewState[]>(() =>
    boards.map((spec) => ({
      spec,
      fen: START_FEN,
      sans: [],
      scoreCp: 0,
      result: null,
      pgn: null,
      saved: false,
    })),
  );

  const speedRef = useRef<SpeedMode>(speed);
  speedRef.current = speed;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const recordRef = useRef(onRecordGame);
  recordRef.current = onRecordGame;
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    abortRef.current = ac;
    const matches: Array<{ spec: LiveBotBoardSpec; match: StepBotMatch; saved: boolean }> = boards.map((spec) => ({
      spec,
      match: createStepBotMatch({
        whiteName: spec.white.name,
        blackName: spec.black.name,
        whiteBot: spec.white.bot!,
        blackBot: spec.black.bot!,
        event: tournamentName,
        roundLabel: spec.roundLabel,
        date: spec.date,
      }),
      saved: false,
    }));

    const syncView = (idx: number) => {
      const item = matches[idx];
      const m = item.match;
      setViews((prev) =>
        prev.map((v, i) =>
          i !== idx
            ? v
            : {
                ...v,
                fen: m.fens[m.fens.length - 1] ?? START_FEN,
                lastMove: m.lastMove,
                sans: [...m.sans],
                scoreCp: m.scoreCp,
                result: m.result,
                pgn: m.pgn,
                saved: item.saved,
              },
        ),
      );
    };

    void (async () => {
      try {
        while (!ac.signal.aborted) {
          const activeIndices = matches
            .map((x, idx) => (!x.match.result ? idx : -1))
            .filter((idx) => idx >= 0);
          if (!activeIndices.length) break;

          if (pausedRef.current) {
            await new Promise((r) => setTimeout(r, 140));
            continue;
          }

          const roundStart = Date.now();
          for (const idx of activeIndices) {
            if (ac.signal.aborted) break;
            while (pausedRef.current && !ac.signal.aborted) {
              await new Promise((r) => setTimeout(r, 140));
            }
            if (ac.signal.aborted) break;
            const item = matches[idx];
            const finished = await stepBotVsBotMatch(item.match, engineId, leelaId, ac.signal);
            syncView(idx);
            if (finished && item.match.result && item.match.pgn && !item.saved) {
              const err = await recordRef.current(item.spec.ref, item.match.result, item.match.pgn);
              if (err) setError(err);
              else {
                item.saved = true;
                syncView(idx);
              }
            }
          }

          const targetDelay = SPEED_DELAY_MS[speedRef.current];
          if (targetDelay > 0 && !ac.signal.aborted) {
            const rem = targetDelay - (Date.now() - roundStart);
            if (rem > 15) {
              await new Promise<void>((resolve) => {
                const t = setTimeout(resolve, rem);
                ac.signal.addEventListener(
                  'abort',
                  () => {
                    clearTimeout(t);
                    resolve();
                  },
                  { once: true },
                );
              });
            }
          }
        }
      } catch (e) {
        if (!ac.signal.aborted) setError((e as Error).message || String(e));
      }
    })();

    return () => {
      ac.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doneCount = views.filter((v) => v.result !== null).length;
  const allDone = doneCount === views.length;
  const focused = focusKey ? views.find((v) => v.spec.key === focusKey) ?? null : null;

  const openAnalyse = (v: BoardViewState) => {
    if (!v.pgn) return;
    useApp.getState().openTab({
      id: newTabId('game'),
      kind: 'game',
      title: `${v.spec.white.name} - ${v.spec.black.name}`,
      pgn: v.pgn,
    });
  };

  return (
    <div className="kb-page tour-page wide tour-arena">
      <header className="tour-head tight">
        <div className="tour-arena-left">
          <button type="button" className="kb-btn" onClick={onClose}>
            <ArrowLeft size={15} aria-hidden />
            {L('Πίσω στο τουρνουά', 'Back to tournament')}
          </button>
          <div>
            <h1 className="kb-title tour-arena-title">
              {!allDone && <span className="live-badge">LIVE</span>}
              {tournamentName}
            </h1>
            <div className="tour-muted small">
              {allDone
                ? L('Όλες οι παρτίδες των bots ολοκληρώθηκαν και αποθηκεύτηκαν.', 'All bot games finished and were saved.')
                : `${L('Ολοκληρωμένες παρτίδες:', 'Completed games:')} ${doneCount}/${views.length}`}
            </div>
          </div>
        </div>
        <div className="tour-hact">
          <Segmented<SpeedMode>
            kb
            label={L('Ταχύτητα', 'Speed')}
            value={speed}
            onChange={setSpeed}
            options={[
              { value: 'live', label: L('Live 1x', 'Live 1x') },
              { value: 'fast', label: L('Γρήγορα', 'Fast') },
              { value: 'instant', label: L('Άμεσα', 'Instant') },
            ]}
          />
          {!allDone && (
            <button type="button" className="kb-btn" onClick={() => setPaused((p) => !p)}>
              {paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
              {paused ? L('Συνέχεια', 'Resume') : L('Παύση', 'Pause')}
            </button>
          )}
          {boards.length > 1 && focused && (
            <button type="button" className="kb-btn" onClick={() => setFocusKey(null)}>
              <Grid2x2 size={14} aria-hidden />
              {L('Όλες οι σκακιέρες', 'All boards')}
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="kb-callout danger" role="alert">
          <span>{error}</span>
          <button type="button" className="kb-btn icon sm" onClick={() => setError('')}>
            <X size={14} aria-hidden />
          </button>
        </div>
      )}

      {focused ? (
        <div className="tour-arena-focus">
          <div className="tour-arena-boardcol">
            <div className="tour-arena-pbar">
              <span>
                <Bot size={14} className="tour-bot-ic" aria-hidden />
                <b>{focused.spec.black.name}</b>
                {focused.spec.black.rating ? <span className="tour-muted small">{` (${focused.spec.black.rating})`}</span> : null}
              </span>
              {focused.result ? (
                <span className="kb-pill ok">{focused.result === '1/2' ? '½-½' : focused.result}</span>
              ) : (
                <span className="tour-muted small">{fmtEval(focused.scoreCp)}</span>
              )}
            </div>
            <div className="tour-arena-bigboard">
              <Board
                fen={focused.fen}
                orientation="white"
                movable="none"
                lastMove={uciToCode(focused.lastMove)}
                theme={bs.theme}
                pieceSet={bs.pieceSet}
                coordinates={bs.coordinates}
                animationMs={speed === 'instant' ? 0 : 140}
              />
            </div>
            <div className="tour-arena-pbar">
              <span>
                <Bot size={14} className="tour-bot-ic" aria-hidden />
                <b>{focused.spec.white.name}</b>
                {focused.spec.white.rating ? <span className="tour-muted small">{` (${focused.spec.white.rating})`}</span> : null}
              </span>
              <span className="tour-muted small">{`${L('Κίνηση', 'Move')} ${Math.max(1, Math.ceil(focused.sans.length / 2))}`}</span>
            </div>
          </div>
          <aside className="kb-card tour-arena-side">
            <div className="kb-card-h">
              <h2>{`${L('Σκακιέρα', 'Board')} ${focused.spec.boardNo}`}</h2>
              {focused.pgn && (
                <button type="button" className="kb-btn sm primary" onClick={() => openAnalyse(focused)}>
                  <Activity size={13} aria-hidden />
                  {L('Ανάλυση', 'Analyse')}
                </button>
              )}
            </div>
            <div className="tour-arena-moves">
              {focused.sans.length === 0 ? (
                <span className="tour-muted small">{L('Έναρξη παρτίδας…', 'Starting game…')}</span>
              ) : (
                Array.from({ length: Math.ceil(focused.sans.length / 2) }, (_, i) => (
                  <div key={i} className="tour-arena-mrow">
                    <span className="tour-muted">{`${i + 1}.`}</span>
                    <span>{focused.sans[i * 2] ?? ''}</span>
                    <span>{focused.sans[i * 2 + 1] ?? ''}</span>
                  </div>
                ))
              )}
            </div>
            {views.length > 1 && (
              <div className="tour-arena-switch">
                {views.map((v) => (
                  <button
                    key={v.spec.key}
                    type="button"
                    className={`kb-btn sm${v.spec.key === focused.spec.key ? ' primary' : ''}`}
                    onClick={() => setFocusKey(v.spec.key)}
                  >
                    {`#${v.spec.boardNo} ${v.spec.white.name.split(' ')[0]} - ${v.spec.black.name.split(' ')[0]}`}
                    {v.result ? ` (${v.result})` : ''}
                  </button>
                ))}
              </div>
            )}
          </aside>
        </div>
      ) : (
        <div className="tour-arena-grid">
          {views.map((v) => (
            <div key={v.spec.key} className="kb-card tour-arena-card">
              <div className="tour-arena-cardhead">
                <span className="tour-arena-pname" title={v.spec.black.name}>
                  <span className="tour-muted small">{`#${v.spec.boardNo}`}</span>
                  <Bot size={13} className="tour-bot-ic" aria-hidden />
                  <b>{v.spec.black.name}</b>
                </span>
                {v.result ? (
                  <span className="kb-pill ok">
                    {v.saved && <Check size={11} aria-hidden />}
                    {v.result === '1/2' ? '½-½' : v.result}
                  </span>
                ) : (
                  <span className="tour-muted small">{fmtEval(v.scoreCp) || 'LIVE'}</span>
                )}
              </div>
              <button
                type="button"
                className="tour-arena-minibtn"
                title={L('Μεγέθυνση σκακιέρας', 'Expand board')}
                onClick={() => setFocusKey(v.spec.key)}
              >
                <Board
                  fen={v.fen}
                  orientation="white"
                  movable="none"
                  lastMove={uciToCode(v.lastMove)}
                  theme={bs.theme}
                  pieceSet={bs.pieceSet}
                  coordinates={false}
                  animationMs={speed === 'instant' ? 0 : 120}
                  frame={false}
                />
              </button>
              <div className="tour-arena-cardfoot">
                <span className="tour-arena-pname" title={v.spec.white.name}>
                  <Bot size={13} className="tour-bot-ic" aria-hidden />
                  <b>{v.spec.white.name}</b>
                </span>
                <div className="tour-arena-cardact">
                  <button
                    type="button"
                    className="kb-btn ghost icon sm"
                    title={L('Μεγέθυνση σκακιέρας', 'Expand board')}
                    onClick={() => setFocusKey(v.spec.key)}
                  >
                    <Maximize2 size={13} aria-hidden />
                  </button>
                  {v.pgn && (
                    <button
                      type="button"
                      className="kb-btn ghost icon sm"
                      title={L('Ανάλυση', 'Analyse')}
                      onClick={() => openAnalyse(v)}
                    >
                      <Activity size={13} aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
