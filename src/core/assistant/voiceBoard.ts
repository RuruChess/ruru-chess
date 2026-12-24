/**
 * What the board does with what was heard: play, take back, ask, sleep. Pure: the board window carries out the result.
 *
 * On a free board it never asks. It plays the best answer, and "no" takes it back and plays the next one. Where a wrong
 * move costs something (mistakes practice, training, a game against the engine) it asks when two answers are close. When
 * it does not know, it asks to hear it again.
 */
import { Position, moveFrom, moveTo } from '../chess.ts';
import { LIMIT, type Scored, type SpokenCommand, type SpokenOption } from './spokenMove.ts';

/** Closer than this, where a wrong move costs something, it asks. */
const ASK_UNDER = 1.5;
/** After so many wrong answers to one phrase it is better to hear it again: the right one was never lower. */
const TRIES = 3;
/** A move refused with "no" must be this much clearer to be played again in the same position. */
const REFUSED = 4;

type ScoredMove = Scored & SpokenOption;
interface SaidMove {
  before: string;
  /** the position it led to; "no" works only while the board still shows it */
  after: string;
  uci: string;
  /** what "no" plays next, best first */
  rest: SpokenOption[];
  /** how it was heard, to learn from it once the move stays */
  heard: Scored[];
}
export interface VoiceBoardState {
  asleep: boolean;
  last: SaidMove | null;
  question: { fen: string; options: SpokenOption[]; heard: Scored[] } | null;
  /** the moves that "no" took back in this position */
  refused: { fen: string; ucis: string[] } | null;
}
export const newVoiceBoard = (): VoiceBoardState => ({ asleep: false, last: null, question: null, refused: null });

export type VoiceAct =
  /** \`takeBack\`: first take back the last move, which was said too. \`next\`: what "no" would play */
  | { do: 'play'; move: SpokenOption; takeBack: boolean; next: SpokenOption | null }
  | { do: 'takeBack' }
  | { do: 'ask'; options: SpokenOption[] }
  /** the answer to a list that the board itself has open */
  | { do: 'pick'; index: number }
  | { do: 'command'; command: Exclude<SpokenCommand, 'no' | 'yes'> }
  /** not understood */
  | { do: 'again' }
  | { do: 'nothing' };

const option = ({ uci, san }: SpokenOption): SpokenOption => ({ uci, san });
const isMove = (t: Scored): t is ScoredMove => t.kind === 'move' || t.kind === 'fix';
const asMoves = (said: readonly Scored[]): Array<Scored & SpokenOption> => said.filter(isMove).map((t) => ({ kind: 'move', ...option(t), score: t.score }));

/** What one phrase may play, best first. */
const tries = (moves: readonly ScoredMove[]): SpokenOption[] => moves.filter((t) => t.score >= LIMIT).slice(0, TRIES).map(option);

/** How a move was heard, and which one it really was: for learnLetters. */
export interface Lesson {
  heard: Scored[];
  uci: string;
}
export interface Reaction {
  act: VoiceAct;
  state: VoiceBoardState;
  learn?: Lesson;
}
export interface Rules {
  /** a wrong move costs something here */
  careful: boolean;
  /** "stop listening" only sleeps, because the microphone could not be opened again without hands */
  handsFree: boolean;
  /** the last change of the game was the said move */
  canTakeBack: boolean;
}

/** What to do with what was heard, the state after it, and what it teaches about this voice. */
export function react(s: VoiceBoardState, fen: string, heardNow: readonly Scored[], { careful, handsFree, canTakeBack }: Rules): Reaction {
  const refusedAt = (at: string) => (s.refused?.fen === at ? s.refused.ucis : []);
  const old = refusedAt(fen);
  const said = old.length ? heardNow.map((t) => (t.kind === 'move' && old.includes(t.uci) ? { ...t, score: t.score - REFUSED } : t)).sort((a, b) => b.score - a.score) : heardNow;
  const best = said[0];
  const ignore: Reaction = { act: { do: 'nothing' }, state: s };
  if (s.asleep && !(best?.kind === 'command' && best.command === 'wake')) return ignore;
  if (!best || best.score < LIMIT) return { act: { do: 'again' }, state: s };
  if (best.kind === 'command' && best.command !== 'no') {
    // the move stays anyway
    if (best.command === 'yes') return ignore;
    const command = best.command === 'stop' && handsFree ? 'sleep' : best.command;
    const act: VoiceAct = { do: 'command', command };
    if (command === 'wake') return s.asleep ? { act, state: { ...s, asleep: false } } : ignore;
    if (command === 'sleep') return { act, state: { ...s, asleep: true, question: null } };
    if (command === 'cancel') return { act, state: { ...s, question: null } };
    // a move taken back is not a move to learn from
    return { act, state: command === 'undo' || command === 'back' ? { ...s, last: null } : s };
  }
  if (best.kind === 'answer') {
    const q = s.question;
    if (!q) return { act: { do: 'pick', index: best.index }, state: s };
    const move = q.options[best.index];
    return { act: { do: 'play', move, takeBack: false, next: null }, state: { ...s, question: null }, learn: { heard: q.heard, uci: move.uci } };
  }

  if (best.kind === 'fix' || best.kind === 'command') {
    const last = canTakeBack && s.last?.after === fen ? s.last : null;
    if (!last) return ignore;
    // "no": the next one of the same phrase. "no, golf five": what was said now, but not the move just refused
    const refused = { fen: last.before, ucis: [...refusedAt(last.before), last.uci] };
    const now = asMoves(said).filter((t) => !refused.ucis.includes(t.uci));
    const [move, ...rest] = best.kind === 'fix' ? tries(now) : last.rest;
    if (!move) return { act: { do: 'takeBack' }, state: { ...s, last: null, refused } };
    // the first phrase says more about the voice, if the right move was in it
    const heard = best.kind === 'fix' && !last.heard.some((t) => isMove(t) && t.uci === move.uci) ? now : last.heard;
    return { act: { do: 'play', move, takeBack: true, next: rest[0] ?? null }, state: { ...s, refused, last: { before: last.before, after: '', uci: move.uci, rest, heard } } };
  }

  if (best.kind !== 'move') return ignore;
  // the move before this one was not taken back: that is how the user says it
  const learn = s.last?.after ? { heard: s.last.heard, uci: s.last.uci } : undefined;
  const moves = said.filter((t): t is ScoredMove => t.kind === 'move');
  const heard = asMoves(heardNow.filter((t) => t.kind === 'move'));
  const refused = old.length ? s.refused : null;
  const close = moves.filter((t) => best.score - t.score < ASK_UNDER);
  if (careful && close.length > 1) {
    const options = close.slice(0, 3).map(option);
    return { act: { do: 'ask', options }, state: { ...s, last: null, refused, question: { fen, options, heard } }, learn };
  }
  const [move, ...rest] = tries(moves);
  return { act: { do: 'play', move, takeBack: false, next: rest[0] ?? null }, state: { ...s, refused, last: { before: fen, after: '', uci: best.uci, rest, heard } }, learn };
}

/** The open question is answered with a key or the mouse. */
export function answer(s: VoiceBoardState, index: number): Reaction {
  return s.question?.options[index] ? react(s, s.question.fen, [{ kind: 'answer', index, score: 0 }], { careful: true, handsFree: false, canTakeBack: false }) : { act: { do: 'nothing' }, state: s };
}

/** After the board carried it out: where the said move led, or null if the board did not accept it. */
export const played = (s: VoiceBoardState, after: string | null): VoiceBoardState => (s.last?.after === '' ? { ...s, last: after ? { ...s.last, after } : null } : s);

/** The board shows another position. `line`: all positions up to it. A question closes, and a move that is gone is not one to learn from. */
export function moved(s: VoiceBoardState, line: readonly string[]): VoiceBoardState {
  const question = s.question && s.question.fen === line[line.length - 1] ? s.question : null;
  const last = s.last && (s.last.after === '' || line.includes(s.last.after)) ? s.last : null;
  return question === s.question && last === s.last ? s : { ...s, question, last };
}

/** Numbers go on the target squares, or on the moving pieces when two of them go to the same square. */
export function questionSquares(fen: string, options: readonly SpokenOption[]): number[] | undefined {
  const pos = Position.fromFen(fen);
  const moves = options.map((o) => pos.parseUci(o.uci));
  for (const square of [moveTo, moveFrom]) {
    const at = moves.map(square);
    if (new Set(at).size === at.length) return at;
  }
  // a promotion: the same square twice, so only the line under the board
  return undefined;
}
