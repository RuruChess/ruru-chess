/**
 * Persistent Live Bot Runner Store for Private Tournaments.
 * Lives outside React component mount/unmount lifecycles so Bot-vs-Bot games keep playing LIVE
 * in the background while you view standings, switch tabs, or play your own board, and re-entering
 * any board picks up right at its current move instead of restarting from move 1!
 */
import { create } from 'zustand';
import { START_FEN } from '../../core/chess.ts';
import type { GameRef } from '../../core/tournament/state.ts';
import type { Player, Result } from '../../core/tournament/types.ts';
import { createStepBotMatch, stepBotVsBotMatch, type StepBotMatch } from './botMatch.ts';

export type LiveSpeedMode = 'live' | 'fast' | 'instant';

const SPEED_DELAY_MS: Record<LiveSpeedMode, number> = {
  live: 620,
  fast: 140,
  instant: 0,
};

export interface LiveBotBoardSpec {
  key: string;
  ref: GameRef;
  boardNo: number;
  roundLabel: string;
  date: string;
  white: Player;
  black: Player;
}

export interface LiveBoardView {
  spec: LiveBotBoardSpec;
  fen: string;
  lastMove?: string;
  sans: string[];
  scoreCp: number | null;
  result: Result | null;
  pgn: string | null;
  saved: boolean;
}

export interface LiveTourSession {
  tournamentId: string;
  tournamentName: string;
  running: boolean;
  speed: LiveSpeedMode;
  paused: boolean;
  error: string;
  views: LiveBoardView[];
}

interface InternalRuntime {
  abort: AbortController;
  matches: Array<{ spec: LiveBotBoardSpec; match: StepBotMatch; saved: boolean }>;
  onRecordGame: (ref: GameRef, result: Result, pgn: string) => Promise<string>;
}

const runtimes = new Map<string, InternalRuntime>();
const autoStartedRounds = new Map<string, string>();

export function getAutoStartedRound(tournamentId: string): string {
  return autoStartedRounds.get(tournamentId) ?? '';
}

export function setAutoStartedRound(tournamentId: string, roundKey: string): void {
  if (!roundKey) autoStartedRounds.delete(tournamentId);
  else autoStartedRounds.set(tournamentId, roundKey);
}

interface LiveBotStoreState {
  sessions: Record<string, LiveTourSession>;
  startOrAttach: (opts: {
    tournamentId: string;
    tournamentName: string;
    boards: LiveBotBoardSpec[];
    engineId: string;
    leelaId: string;
    initialSpeed?: LiveSpeedMode;
    onRecordGame: (ref: GameRef, result: Result, pgn: string) => Promise<string>;
  }) => void;
  setSpeed: (tournamentId: string, speed: LiveSpeedMode) => void;
  togglePause: (tournamentId: string) => void;
  clearError: (tournamentId: string) => void;
  stopSession: (tournamentId: string) => void;
}

function snapFrom(items: InternalRuntime['matches']): LiveBoardView[] {
  return items.map(({ spec, match, saved }) => ({
    spec,
    fen: match.fens[match.fens.length - 1] ?? START_FEN,
    lastMove: match.lastMove,
    sans: [...match.sans],
    scoreCp: match.scoreCp,
    result: match.result,
    pgn: match.pgn,
    saved,
  }));
}

export const useLiveBotStore = create<LiveBotStoreState>((set, get) => ({
  sessions: {},

  startOrAttach: (opts) => {
    const { tournamentId, tournamentName, boards, engineId, leelaId, onRecordGame } = opts;
    if (!boards.length) return;

    const existingRt = runtimes.get(tournamentId);
    const existingSess = get().sessions[tournamentId];

    // If a live session is ALREADY running for this tournament, attach to it (and append any new unstarted boards)
    if (existingRt && existingSess?.running) {
      existingRt.onRecordGame = onRecordGame;
      const haveKeys = new Set(existingRt.matches.map((x) => x.spec.key));
      const additions = boards
        .filter((spec) => !haveKeys.has(spec.key))
        .map((spec) => ({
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
      if (additions.length) {
        existingRt.matches.push(...additions);
        set((st) => {
          const cur = st.sessions[tournamentId];
          if (!cur) return st;
          return {
            sessions: {
              ...st.sessions,
              [tournamentId]: { ...cur, views: snapFrom(existingRt.matches) },
            },
          };
        });
      }
      if (opts.initialSpeed && opts.initialSpeed !== existingSess.speed) {
        get().setSpeed(tournamentId, opts.initialSpeed);
      }
      return;
    }

    // Start a fresh persistent live session for these boards
    existingRt?.abort.abort();
    const ac = new AbortController();
    const matches: InternalRuntime['matches'] = boards.map((spec) => ({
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

    const rt: InternalRuntime = { abort: ac, matches, onRecordGame };
    runtimes.set(tournamentId, rt);

    const initialSpeed: LiveSpeedMode = opts.initialSpeed ?? existingSess?.speed ?? 'live';
    set((st) => ({
      sessions: {
        ...st.sessions,
        [tournamentId]: {
          tournamentId,
          tournamentName,
          running: true,
          speed: initialSpeed,
          paused: false,
          error: '',
          views: snapFrom(matches),
        },
      },
    }));

    const sync = () => {
      if (runtimes.get(tournamentId) !== rt) return;
      set((st) => {
        const cur = st.sessions[tournamentId];
        if (!cur) return st;
        return {
          sessions: {
            ...st.sessions,
            [tournamentId]: { ...cur, views: snapFrom(rt.matches) },
          },
        };
      });
    };

    void (async () => {
      try {
        while (!ac.signal.aborted) {
          const activeIndices = rt.matches
            .map((x, idx) => (!x.match.result ? idx : -1))
            .filter((idx) => idx >= 0);
          if (!activeIndices.length) break;

          if (get().sessions[tournamentId]?.paused) {
            await new Promise((r) => setTimeout(r, 140));
            continue;
          }

          const roundStart = Date.now();
          for (const idx of activeIndices) {
            if (ac.signal.aborted) break;
            while (get().sessions[tournamentId]?.paused && !ac.signal.aborted) {
              await new Promise((r) => setTimeout(r, 140));
            }
            if (ac.signal.aborted) break;
            const item = rt.matches[idx];
            if (!item || item.match.result) continue;
            const finished = await stepBotVsBotMatch(item.match, engineId, leelaId, ac.signal);
            sync();
            if (finished && item.match.result && item.match.pgn && !item.saved) {
              const err = await rt.onRecordGame(item.spec.ref, item.match.result, item.match.pgn);
              if (err) {
                set((st) => {
                  const cur = st.sessions[tournamentId];
                  if (!cur) return st;
                  return { sessions: { ...st.sessions, [tournamentId]: { ...cur, error: err } } };
                });
              } else {
                item.saved = true;
                sync();
              }
            }
          }

          const curSpeed = get().sessions[tournamentId]?.speed ?? 'live';
          const targetDelay = SPEED_DELAY_MS[curSpeed];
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
        if (!ac.signal.aborted) {
          const msg = (e as Error).message || String(e);
          set((st) => {
            const cur = st.sessions[tournamentId];
            if (!cur) return st;
            return { sessions: { ...st.sessions, [tournamentId]: { ...cur, error: msg } } };
          });
        }
      } finally {
        if (runtimes.get(tournamentId) === rt) {
          runtimes.delete(tournamentId);
          set((st) => {
            const cur = st.sessions[tournamentId];
            if (!cur) return st;
            return {
              sessions: {
                ...st.sessions,
                [tournamentId]: { ...cur, running: false, views: snapFrom(rt.matches) },
              },
            };
          });
        }
      }
    })();
  },

  setSpeed: (tournamentId, speed) =>
    set((st) => {
      const cur = st.sessions[tournamentId];
      if (!cur) return st;
      return { sessions: { ...st.sessions, [tournamentId]: { ...cur, speed } } };
    }),

  togglePause: (tournamentId) =>
    set((st) => {
      const cur = st.sessions[tournamentId];
      if (!cur) return st;
      return { sessions: { ...st.sessions, [tournamentId]: { ...cur, paused: !cur.paused } } };
    }),

  clearError: (tournamentId) =>
    set((st) => {
      const cur = st.sessions[tournamentId];
      if (!cur) return st;
      return { sessions: { ...st.sessions, [tournamentId]: { ...cur, error: '' } } };
    }),

  stopSession: (tournamentId) => {
    const rt = runtimes.get(tournamentId);
    if (rt) {
      rt.abort.abort();
      runtimes.delete(tournamentId);
    }
    set((st) => {
      const next = { ...st.sessions };
      delete next[tournamentId];
      return { sessions: next };
    });
  },
}));
