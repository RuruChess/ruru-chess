/**
 * Turns a chess move in SAN (e.g. "Nf3", "Bxc6+", "O-O-O", "e8=Q#") into clear spoken words
 * for text-to-speech, plus the 8 calibration moves (one per file a to h from the starting position).
 */
import { START_FEN } from '../chess.ts';

const PIECES_EN: Record<string, string> = {
  K: 'King',
  Q: 'Queen',
  R: 'Rook',
  B: 'Bishop',
  N: 'Knight',
};

const PIECES_EL: Record<string, string> = {
  K: 'Βασιλιάς',
  Q: 'Βασίλισσα',
  R: 'Πύργος',
  B: 'Αξιωματικός',
  N: 'Ίππος',
};

const FILES_EL: Record<string, string> = {
  a: 'άλφα',
  b: 'βήτα',
  c: 'γάμα',
  d: 'δέλτα',
  e: 'έψιλον',
  f: 'ζήτα',
  g: 'ήτα',
  h: 'θήτα',
};

/** Spoken version of a SAN move in English or Greek. */
export function sanToSpeech(san: string, lang: 'el' | 'en' = 'en'): string {
  const raw = san.trim().replace(/[!?]+$/, '');
  if (!raw) return '';
  const el = lang === 'el';
  const check = raw.endsWith('#') ? (el ? ', ματ' : ', checkmate') : raw.endsWith('+') ? (el ? ', σαχ' : ', check') : '';
  const core = raw.replace(/[+#]+$/, '');

  if (core === 'O-O-O' || core === '0-0-0') {
    return (el ? 'Μεγάλο ροκέ' : 'castles queenside') + check;
  }
  if (core === 'O-O' || core === '0-0') {
    return (el ? 'Μικρό ροκέ' : 'castles kingside') + check;
  }

  const m = /^([KQRBN])?([a-h]?[1-8]?)(x)?([a-h][1-8])(?:=([QRBN]))?$/.exec(core);
  if (!m) return core + check;

  const [, piece, from, capture, target, promo] = m;
  const pieces = el ? PIECES_EL : PIECES_EN;
  // (a lonely "a" would be read as the article)
  const word = (c: string) => (el ? (FILES_EL[c] ?? c) : c === 'a' ? 'ay' : c);
  const sq = (s: string) => [...s].map(word).join(' ');
  const fromSpoken = sq(from);

  const parts: string[] = [];
  if (piece) parts.push(pieces[piece]);
  if (fromSpoken) parts.push(fromSpoken);
  if (capture) parts.push(el ? 'παίρνει' : 'takes');
  else if (piece && fromSpoken) parts.push(el ? 'στο' : 'to');
  parts.push(sq(target));
  if (promo) parts.push(el ? `προαγωγή σε ${pieces[promo]}` : `promotes to ${pieces[promo]}`);

  return parts.join(' ') + check;
}

/** Builds a spoken question for 1-3 candidate SAN moves (e.g. "Did you mean Bishop b 4 or Bishop d 4? Say one or two."). The answer is always in English. */
export function askPromptSpeech(sans: readonly string[], lang: 'el' | 'en' = 'en'): string {
  const items = sans.slice(0, 3).map((s) => sanToSpeech(s, lang)).filter(Boolean);
  if (!items.length) return '';
  if (lang === 'el') {
    if (items.length === 1) return `Εννοούσες ${items[0]}; Πες yes ή no.`;
    if (items.length === 2) return `Εννοούσες ${items[0]} ή ${items[1]}; Πες one ή two.`;
    return `Εννοούσες ${items[0]}, ${items[1]} ή ${items[2]}; Πες one, two ή three.`;
  }
  if (items.length === 1) return `Did you mean ${items[0]}? Say yes or no.`;
  if (items.length === 2) return `Did you mean ${items[0]} or ${items[1]}? Say one or two.`;
  return `Did you mean ${items[0]}, ${items[1]}, or ${items[2]}? Say one, two, or three.`;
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
