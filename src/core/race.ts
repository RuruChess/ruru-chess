/**
 * Night Flight, the tactics race of the owls: everyone has the same number of puzzles to solve (default 12, configurable
 * from 3 to 50), and each solved puzzle brings an owl closer to the moon. A missed one gives nothing and costs a short
 * rest, while its solution is shown. Works both solo (against your best flight and a steady owl) and with friends over
 * the relay.
 */
import { cleanLine, type AnswerSheet } from './answers.ts';
import { Position } from './chess.ts';
import { positionAt } from './puzzle.ts';

/** Default puzzles to solve on the way to the moon. */
export const FLIGHT = 12;
/** Minimum and maximum configurable puzzle counts for a race. */
export const RACE_MIN_PUZZLES = 3;
export const RACE_MAX_PUZZLES = 50;
export const RACE_MAX_SPARE = 50;
/** Quick puzzle-count presets shown in the race setup UI. */
export const RACE_PRESETS = [5, 10, 12, 20] as const;
/** Rest after a mistake (ms). */
export const REST_MS = 5000;
/** Maximum players in a friends race room. */
export const RACE_MAX_PLAYERS = 12;
/** Countdown before the race starts (ms). */
export const RACE_COUNTDOWN_MS = 2100;
/** Tolerance for network delay at the end of a rest penalty (ms). */
const REST_GRACE_MS = 400;
/** Who left without arriving has this long to come back, before the race ends without them (ms). */
export const RACE_WAIT_MS = 20_000;

export type RaceLevel = 'easy' | 'medium' | 'hard';

/** Ratings of the puzzles of a level (as many of each, from easier to harder), and the owl that sets the pace: how long it takes for a puzzle (ms). */
export const RACE_LEVELS: Record<RaceLevel, { ratings: number[]; owl: string; pace: number }> = {
  easy: { ratings: [650, 750, 850, 950], owl: 'chick', pace: 9000 },
  medium: { ratings: [1150, 1250, 1350, 1450], owl: 'student', pace: 14_000 },
  hard: { ratings: [1700, 1850, 2000, 2150], owl: 'expert', pace: 24_000 },
};

/** The most owls that fly against someone alone: eight in the sky with them. */
export const RACE_MAX_BOTS = 7;

/** The owls that can fly in a solo race, from the weakest to the strongest. */
const BY_STRENGTH = ['chick', 'mimic', 'beginner', 'kid', 'knight', 'cafe', 'student', 'club', 'sprinter', 'attacker', 'wall', 'romantic', 'solid', 'endgame', 'expert', 'hunter', 'master', 'oracle', 'north'];

/** Clamps a user-chosen number of owls into [1, RACE_MAX_BOTS] (falls back to one). */
export function clampRaceBots(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(1, Math.min(RACE_MAX_BOTS, n)) : 1;
}

/** The owls of a solo race: the one of the level, then its neighbours in strength, each a tenth faster than the one below it. */
export function raceBots(level: RaceLevel, count: number): Array<{ owl: string; pace: number }> {
  const { owl, pace } = RACE_LEVELS[level];
  const at = BY_STRENGTH.indexOf(owl);
  return BY_STRENGTH.map((id, i) => ({ owl: id, pace: Math.round(pace * 0.9 ** (i - at)), far: Math.abs(i - at) }))
    .sort((a, b) => a.far - b.far)
    .slice(0, clampRaceBots(count))
    .map(({ owl: id, pace: ms }) => ({ owl: id, pace: ms }));
}

/** Owl portraits available for players in a friends race. */
export const RACE_OWLS = [
  'full',
  'chick',
  'attacker',
  'student',
  'endgame',
  'cafe',
  'solid',
  'kid',
  'hunter',
  'wall',
  'beginner',
  'expert',
  'club',
  'knight',
  'master',
  'oracle',
  'mimic',
  'sprinter',
  'romantic',
  'north',
] as const;

export const isRaceLevel = (v: unknown): v is RaceLevel => v === 'easy' || v === 'medium' || v === 'hard';

export const isRaceOwl = (v: unknown): v is string => typeof v === 'string' && (RACE_OWLS as readonly string[]).includes(v);

/** Clamps a user-chosen puzzle count into [RACE_MIN_PUZZLES, RACE_MAX_PUZZLES] (falls back to FLIGHT). */
export function clampRaceCount(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return FLIGHT;
  return Math.max(RACE_MIN_PUZZLES, Math.min(RACE_MAX_PUZZLES, Math.round(n)));
}

/** The level that suits a puzzle rating. */
export const raceLevelFor = (rating: number): RaceLevel => (rating < 1100 ? 'easy' : rating < 1650 ? 'medium' : 'hard');

/** When an owl with a steady pace solves each puzzle (ms from the start). */
export const steady = (pace: number, count: number = FLIGHT): number[] => Array.from({ length: clampRaceCount(count) }, (_, i) => (i + 1) * pace);

/** Where an owl was `ms` after the start (0 to 1), from the moments it solved its puzzles; from one to the next it flies steadily. */
export function flownAt(splits: readonly number[], ms: number, count: number = FLIGHT): number {
  const total = clampRaceCount(count);
  const solved = splits.filter((s) => s <= ms).length;
  if (solved >= total) return 1;
  const from = solved ? splits[solved - 1] : 0;
  const next = splits[solved];
  return (solved + (next === undefined ? 0 : (ms - from) / (next - from))) / total;
}

/** Time of a flight: "1:05.3". */
export function flightTime(ms: number): string {
  const tenths = Math.max(0, Math.round(ms / 100));
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

// ---------------------------------------------------------------------------
// Friends race (relay room rules)

/** Compact puzzle carried over the relay for a friends race. */
export interface RacePuzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  color: 'white' | 'black';
}

export interface RacePlayer {
  pid: string;
  name: string;
  owl: string;
  online: boolean;
  solved: number;
  /** ms from startedAt when each puzzle was solved */
  splits: number[];
  errors: number;
  /** ms from startedAt until which the owl rests (0 if not resting) */
  restUntil: number;
  /** ms from startedAt when the player reached the moon, or null */
  finishedMs: number | null;
}

export interface RaceRoomState {
  id: string;
  round: number;
  level: RaceLevel;
  /** number of puzzles required to reach the moon (3 to 50, defaults to FLIGHT) */
  target: number;
  phase: 'lobby' | 'fly' | 'over';
  host: string;
  /** server timestamp (ms) when the flight begins (after countdown); 0 in lobby */
  startedAt: number;
  /** server timestamp (ms) when the race ended; 0 until over */
  endedAt: number;
  players: RacePlayer[];
  /** puzzles of the round; hidden (empty) while in lobby */
  puzzles: RacePuzzle[];
  spare: RacePuzzle[];
}

/** Resolves the puzzle target of a room state (safe fallback for rooms created before `target` existed). */
export const raceTarget = (state: Pick<RaceRoomState, 'target' | 'puzzles'> | null | undefined): number => {
  if (!state) return FLIGHT;
  if (typeof state.target === 'number' && Number.isFinite(state.target) && state.target >= RACE_MIN_PUZZLES) {
    return clampRaceCount(state.target);
  }
  return state.puzzles.length >= RACE_MIN_PUZZLES ? clampRaceCount(state.puzzles.length) : FLIGHT;
};

export type RaceClientMsg =
  | { t: 'start' }
  /** `id`: the puzzle on the board; `line`: the moves (UCI) played from where the solver has the move, a wrong one last */
  | { t: 'solve' | 'miss'; round: number; idx: number; id?: string; line?: string[] }
  | { t: 'end' }
  | { t: 'again'; level: RaceLevel; puzzles: RacePuzzle[]; spare: RacePuzzle[] }
  | { t: 'owl'; owl: string }
  | { t: 'ping' };

export type RaceServerMsg =
  | { t: 'welcome'; pid: string; role: 'host' | 'guest'; token?: string }
  /** without `puzzles` and `spare` when they are the ones already sent */
  | { t: 'state'; state: Omit<RaceRoomState, 'puzzles' | 'spare'> & Partial<Pick<RaceRoomState, 'puzzles' | 'spare'>>; now: number }
  /** only to the host: what was answered since the last one, or everything so far (`all`) */
  | { t: 'log'; log: RaceAnswer[]; all?: boolean }
  | { t: 'pong' };

/** What someone did with a puzzle. The relay keeps these for the host until the next round. */
export interface RaceAnswer {
  pid: string;
  id: string;
  ok: boolean;
  /** from the start of the flight */
  ms: number;
  line: string[];
}

/** Answers of a round that are kept. */
export const RACE_LOG_MAX = 2000;

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** Validates and normalises a list of compact puzzles from the network; null if invalid. */
export function cleanRacePuzzles(raw: unknown, min: number, max: number): RacePuzzle[] | null {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max) return null;
  const out: RacePuzzle[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id.trim() || o.id.length > 48) return null;
    if (typeof o.fen !== 'string' || o.fen.length > 120) return null;
    try {
      Position.fromFen(o.fen);
    } catch {
      return null;
    }
    if (!Array.isArray(o.moves) || o.moves.length < 1 || o.moves.length > 16) return null;
    if (!o.moves.every((m) => typeof m === 'string' && UCI_RE.test(m))) return null;
    const rating = Math.round(Number(o.rating));
    if (!Number.isFinite(rating) || rating < 0 || rating > 4000) return null;
    if (o.color !== 'white' && o.color !== 'black') return null;
    out.push({ id: o.id.trim(), fen: o.fen, moves: [...o.moves], rating, color: o.color });
  }
  return out;
}

/** Extracts an 8-char race room id from a link (".../r/abcdefgh") or raw code ("abcd efgh"). */
export function parseRaceLink(input: string): string | null {
  const s = input.trim();
  const urlMatch = /\/r\/([a-z2-9]{8})(?:[/?#]|$)/i.exec(s);
  if (urlMatch) return urlMatch[1].toLowerCase();
  const clean = s.toLowerCase().replace(/[\s-]+/g, '');
  return /^[a-z2-9]{8}$/.test(clean) ? clean : null;
}

const onTheGround = { solved: 0, splits: [], errors: 0, restUntil: 0, finishedMs: null };

export function createRaceState(id: string, hostName: string, level: RaceLevel, puzzles: RacePuzzle[], spare: RacePuzzle[]): RaceRoomState {
  const host: RacePlayer = { ...onTheGround, pid: 'h', name: hostName, owl: RACE_OWLS[0], online: false };
  return { id, round: 1, level, target: clampRaceCount(puzzles.length), phase: 'lobby', host: 'h', startedAt: 0, endedAt: 0, players: [host], puzzles, spare };
}

/** Someone comes in, or comes back: with the owl they had, else with one that nobody has. */
export function joinRace(state: RaceRoomState, pid: string, name: string): RaceRoomState {
  if (state.players.some((p) => p.pid === pid)) return { ...state, players: state.players.map((p) => (p.pid === pid ? { ...p, name, online: true } : p)) };
  const used = new Set(state.players.map((p) => p.owl));
  const owl = RACE_OWLS.find((o) => !used.has(o)) ?? RACE_OWLS[state.players.length % RACE_OWLS.length];
  return { ...state, players: [...state.players, { ...onTheGround, pid, name, owl, online: true }] };
}

/** State sent to clients: hides the puzzles until the race has started (keeps `target` visible in the lobby). */
export function raceStateView(state: RaceRoomState): RaceRoomState {
  if (state.phase === 'lobby') return { ...state, puzzles: [], spare: [] };
  return state;
}

/** Starts the race from the lobby with a short synchronised countdown. Only those who are here fly. */
export function startRace(state: RaceRoomState, now: number): RaceRoomState | null {
  const target = raceTarget(state);
  if (state.phase !== 'lobby' || state.puzzles.length < target) return null;
  return {
    ...state,
    target,
    phase: 'fly',
    startedAt: now + RACE_COUNTDOWN_MS,
    endedAt: 0,
    players: state.players.filter((p) => p.online).map((p) => ({ ...p, ...onTheGround })),
  };
}

/** The race ends when everyone has reached the moon. `waited`: who is not here any more had their time to come back. */
export function settleRace(state: RaceRoomState, now: number, waited = false): RaceRoomState {
  const flying = state.players.some((p) => p.finishedMs === null && (p.online || !waited));
  if (state.phase !== 'fly' || flying || !state.players.some((p) => p.finishedMs !== null)) return state;
  return { ...state, phase: 'over', endedAt: now };
}

/** Records a solved puzzle for `pid`. */
export function recordRaceSolve(state: RaceRoomState, pid: string, round: number, idx: number, now: number): RaceRoomState | null {
  const target = raceTarget(state);
  if (state.phase !== 'fly' || round !== state.round || now < state.startedAt) return null;
  const p = state.players.find((x) => x.pid === pid);
  if (!p || p.solved !== idx || p.solved >= target) return null;
  const ms = Math.max(1, now - state.startedAt);
  if (p.restUntil && ms + REST_GRACE_MS < p.restUntil) return null;
  const solved = p.solved + 1;
  const splits = [...p.splits, ms];
  const finishedMs = solved === target ? ms : null;
  const players = state.players.map((x) => (x.pid === pid ? { ...x, solved, splits, restUntil: 0, finishedMs } : x));
  return settleRace({ ...state, players }, now);
}

/** Records a mistake for `pid` and applies the 5-second rest penalty. */
export function recordRaceMiss(state: RaceRoomState, pid: string, round: number, idx: number, now: number): RaceRoomState | null {
  const target = raceTarget(state);
  if (state.phase !== 'fly' || round !== state.round || now < state.startedAt) return null;
  const p = state.players.find((x) => x.pid === pid);
  if (!p || p.solved !== idx || p.solved >= target) return null;
  const ms = Math.max(0, now - state.startedAt);
  const players = state.players.map((x) => (x.pid === pid ? { ...x, errors: x.errors + 1, restUntil: ms + REST_MS } : x));
  return { ...state, players };
}

/** Ends a running race early (host action). */
export function finishRace(state: RaceRoomState, now: number): RaceRoomState | null {
  if (state.phase !== 'fly') return null;
  return { ...state, phase: 'over', endedAt: now };
}

/** The puzzle as the solver meets it: after the first move of the opponent, if there is one. */
function solverPart(p: RacePuzzle): { fen: string; solution: string[] } {
  const pre = (p.fen.split(' ')[1] === 'b' ? 'black' : 'white') === p.color ? 0 : 1;
  return { fen: positionAt(p.fen, p.moves, pre).fen(), solution: p.moves.slice(pre) };
}

/** What a solve or a miss that counted says about the puzzle; `null` when the message does not name one. */
export function raceAnswer(state: RaceRoomState, pid: string, m: { t: 'solve' | 'miss'; id?: unknown; line?: unknown }, now: number): RaceAnswer | null {
  const p = [...state.puzzles, ...state.spare].find((x) => x.id === m.id);
  return p ? { pid, id: p.id, ok: m.t === 'solve', ms: Math.max(0, now - state.startedAt), line: cleanLine(solverPart(p).fen, m.line) } : null;
}

/** The answer sheet of a round: its puzzles in order, then the spare ones that someone met. The first try at a puzzle counts. */
export function raceSheet(state: RaceRoomState, log: readonly RaceAnswer[]): AnswerSheet {
  const names = Object.fromEntries(state.players.map((p) => [p.pid, p.name]));
  const questions = [...state.puzzles, ...state.spare].flatMap((p, i) => {
    const mine = log.filter((a) => a.id === p.id);
    if (!mine.length && i >= state.puzzles.length) return [];
    const { fen, solution } = solverPart(p);
    const answers = Object.fromEntries([...mine].reverse().map(({ pid, ok, ms, line }) => [pid, { ok, ms, line }]));
    return [{ fen, text: '', options: [], right: solution.slice(0, 1), solution, answers }];
  });
  return { id: `race-${state.id}-${state.round}`, kind: 'race', at: state.startedAt, names, questions };
}

/** Prepares a fresh round in the same room with new puzzles (and optional new target count) and returns to the lobby. */
export function resetRaceRound(state: RaceRoomState, level: RaceLevel, puzzles: RacePuzzle[], spare: RacePuzzle[]): RaceRoomState {
  return {
    ...state,
    round: state.round + 1,
    level,
    target: clampRaceCount(puzzles.length),
    phase: 'lobby',
    startedAt: 0,
    endedAt: 0,
    puzzles,
    spare,
    players: state.players.map((p) => ({ ...p, ...onTheGround })),
  };
}

/** Standings: finishers first (fastest time), then by most puzzles solved, then earliest last split / fewest mistakes. */
export function raceStandings(players: readonly RacePlayer[]): RacePlayer[] {
  return [...players].sort((a, b) => {
    if (a.finishedMs !== null && b.finishedMs !== null) return a.finishedMs - b.finishedMs;
    if (a.finishedMs !== null) return -1;
    if (b.finishedMs !== null) return 1;
    if (b.solved !== a.solved) return b.solved - a.solved;
    const la = a.splits.at(-1) ?? 0;
    const lb = b.splits.at(-1) ?? 0;
    if (la !== lb) return la - lb;
    return a.errors - b.errors;
  });
}
