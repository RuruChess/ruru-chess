/**
 * Which of the recorded phrases (public/voice/moves.json, scripts/make-voice.py) say a chess move or ask about one, plus the
 * 8 calibration moves (one per file a to h from the starting position).
 */
import { START_FEN } from '../chess.ts';

/** What the voice says besides moves. */
export type VoicePrompt = 'no-moves' | 'not-now' | 'back' | 'back-again' | 'cancelled' | 'again';

/**
 * The phrases that say a move, one after the other: "Nxf3+" is "knight takes f3" and "check". `has`: does this phrase exist?
 * A move that was not recorded as a whole is put together: "Nbd7" from "knight b to" and "d7", "Qh4e1" from single words.
 */
export function moveClips(san: string, has: (clip: string) => boolean): string[] {
  const raw = san.trim().replace(/[!?]+$/, '');
  const core = raw.replace(/[+#]+$/, '');
  const check = raw.endsWith('#') ? ['#'] : raw.endsWith('+') ? ['+'] : [];
  if (/^[O0]-[O0](-[O0])?$/.test(core)) return [core.replaceAll('0', 'O'), ...check];
  const m = /^([KQRBN]?)([a-h]?[1-8]?)(x?)([a-h][1-8])(?:=([QRBN]))?$/.exec(core);
  if (!m) return [];
  const [, piece, from, takes, to, promoted] = m;
  const first = `${piece}${from}${takes || '-'}`;
  const move = has(piece + from + takes + to)
    ? [piece + from + takes + to]
    : has(first)
      ? [first, to]
      : [...(piece ? [`${piece}-`] : []), ...(from ? [from] : []), ...(takes ? ['x'] : from ? ['-'] : []), to];
  return [...move, ...(promoted ? [`=${promoted}`] : []), ...check];
}

/** "Did you mean bishop b4, or bishop d4? Say one, or two." (1 to 3 moves) */
export function askClips(sans: readonly string[], has: (clip: string) => boolean): string[] {
  const moves = sans.slice(0, 3).map((san) => moveClips(san, has)).filter((clips) => clips.length > 0);
  if (!moves.length) return [];
  const named = moves.flatMap((clips, i) => (i > 0 && i === moves.length - 1 ? ['or', ...clips] : clips));
  return ['mean', ...named, ['yes-no', 'one-two', 'one-two-three'][moves.length - 1]];
}

export interface CalibrationStep {
  file: string;
  san: string;
  uci: string;
  fen: string;
  /** NATO phonetic hint for clarity */
  nato: string;
}

const NATO_NAMES: Record<string, string> = {
  a: 'alpha',
  b: 'bravo',
  c: 'charlie',
  d: 'delta',
  e: 'echo',
  f: 'foxtrot',
  g: 'golf',
  h: 'hotel',
};

/** 8 legal pawn moves from the starting position, one per file a..h (~15s total). */
export const CALIBRATION_STEPS: readonly CalibrationStep[] = [...'abcdefgh'].map((file) => ({
  file,
  san: `${file}4`,
  uci: `${file}2${file}4`,
  fen: START_FEN,
  nato: `${NATO_NAMES[file]} 4`,
}));
