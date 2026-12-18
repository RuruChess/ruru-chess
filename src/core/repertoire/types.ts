/**
 * Shared types and Elo presets for the 6-Signal Repertoire Builder & GM Specialist Finder.
 * Pure core module (zero Node/browser dependencies).
 */
import type { Shape } from '../game.ts';

export type RepertoireSide = 'white' | 'black';

export type RepertoireStyle = 'solid' | 'aggressive' | 'simple' | 'gm';

export interface EloPreset {
  id: 'club_beginner' | 'developing' | 'intermediate' | 'advanced' | 'master';
  minElo: number;
  maxElo: number;
  /** Extra full moves to explore beyond the opening root position */
  extraFullMoves: number;
  /** Target cumulative coverage of opponent's replies at each opponent node (0..1) */
  opponentCoverage: number;
  /** Maximum replies kept per opponent node */
  maxRepliesPerNode: number;
  /** Minimum single-reply probability to keep */
  minReplyProb: number;
  /** Maximum critical our-turn positions to expand in the tree */
  maxPositions: number;
  /** Maximum centipawn loss allowed by Stockfish Safety Gate vs best move */
  safetyLossCp: number;
  focusEl: string;
  focusEn: string;
}

export const ELO_PRESETS: readonly EloPreset[] = [
  {
    id: 'club_beginner',
    minElo: 0,
    maxElo: 1100,
    extraFullMoves: 4,
    opponentCoverage: 0.78,
    maxRepliesPerNode: 3,
    minReplyProb: 0.1,
    maxPositions: 22,
    safetyLossCp: 65,
    focusEl: 'Βασικές αρχές, καθαρή ανάπτυξη, ασφάλεια βασιλιά και απλά σχέδια.',
    focusEn: 'Core principles, clean development, king safety, and simple plans.',
  },
  {
    id: 'developing',
    minElo: 1101,
    maxElo: 1500,
    extraFullMoves: 6,
    opponentCoverage: 0.84,
    maxRepliesPerNode: 3,
    minReplyProb: 0.08,
    maxPositions: 42,
    safetyLossCp: 50,
    focusEl: 'Κεντρικές ιδέες, αρμονία κομματιών και τυπικά σπασίματα πιονιών.',
    focusEn: 'Central ideas, piece harmony, and typical pawn breaks.',
  },
  {
    id: 'intermediate',
    minElo: 1501,
    maxElo: 1900,
    extraFullMoves: 8,
    opponentCoverage: 0.88,
    maxRepliesPerNode: 4,
    minReplyProb: 0.06,
    maxPositions: 75,
    safetyLossCp: 40,
    focusEl: 'Δομές πιονιών, πρακτικό σκορ, αντι-συστήματα και πρακτικές παγίδες.',
    focusEn: 'Pawn structures, practical score, anti-systems, and practical traps.',
  },
  {
    id: 'advanced',
    minElo: 1901,
    maxElo: 2200,
    extraFullMoves: 10,
    opponentCoverage: 0.91,
    maxRepliesPerNode: 5,
    minReplyProb: 0.045,
    maxPositions: 115,
    safetyLossCp: 35,
    focusEl: 'Ακριβείς σειρές κινήσεων, κρίσιμες βαριάντες και σχέδια GM specialists.',
    focusEn: 'Accurate move orders, critical variations, and GM specialist plans.',
  },
  {
    id: 'master',
    minElo: 2201,
    maxElo: 3500,
    extraFullMoves: 12,
    opponentCoverage: 0.94,
    maxRepliesPerNode: 5,
    minReplyProb: 0.035,
    maxPositions: 170,
    safetyLossCp: 25,
    focusEl: 'Βαθιά θεωρία, λεπτές ανακρίβειες και ιδέες Leela/Stockfish.',
    focusEn: 'Deep theory, subtle nuances, and Leela/Stockfish ideas.',
  },
];

export function presetForElo(elo: number): EloPreset {
  const clamped = Math.max(400, Math.min(3200, Math.round(elo)));
  for (const p of ELO_PRESETS) {
    if (clamped >= p.minElo && clamped <= p.maxElo) return p;
  }
  return ELO_PRESETS[2];
}

export interface GmSpecialistMove {
  uci: string;
  san: string;
  count: number;
  scorePct: number;
}

export interface GmModelGame {
  id: number;
  white: string;
  black: string;
  welo: number;
  belo: number;
  result: string;
  year: number;
  event: string;
}

export interface GmSpecialist {
  playerId: number;
  name: string;
  maxElo: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  scorePct: number;
  lastYear: number;
  topMoves: GmSpecialistMove[];
  modelGames: GmModelGame[];
}

export interface PawnBreakFact {
  side: RepertoireSide;
  uci: string;
  san: string;
  from: number;
  to: number;
}

export interface OutpostFact {
  side: RepertoireSide;
  sq: number;
  name: string;
}

export interface PositionFacts {
  structures: string[];
  openFiles: string[];
  halfOpenWhite: string[];
  halfOpenBlack: string[];
  pawnBreaks: PawnBreakFact[];
  outposts: OutpostFact[];
  bishopPairWhite: boolean;
  bishopPairBlack: boolean;
  badBishopWhite: boolean;
  badBishopBlack: boolean;
  whiteCastled: 'K' | 'Q' | 'none';
  blackCastled: 'K' | 'Q' | 'none';
  oppositeCastling: boolean;
  developedWhite: number;
  developedBlack: number;
  planEl: string;
  planEn: string;
  shapes: Shape[];
}

// ---------------------------------------------------------------------------
// 6-Signal abstraction (dependency-injected into builder.ts)

export interface SignalExplorerMove {
  uci: string;
  san: string;
  total: number;
  freq: number;
  /** expected score for side to move in [0, 1] */
  score: number;
}

export interface SignalExplorer {
  total: number;
  moves: SignalExplorerMove[];
}

export interface SignalHumanMove {
  uci: string;
  san: string;
  p: number;
}

export interface SignalHuman {
  source: 'maia2' | 'maia1' | 'leela-prior' | 'none';
  moves: SignalHumanMove[];
}

export interface SignalLeelaMove {
  uci: string;
  san: string;
  p: number;
  visits: number;
  q: number | null;
  v: number | null;
  /** [win, draw, loss] probabilities (0..1) from side-to-move POV */
  wdl: [number, number, number] | null;
  sharpness: number;
}

export interface SignalLeela {
  moves: SignalLeelaMove[];
  wdl: [number, number, number] | null;
  sharpness: number;
  /** Leela MultiPV continuation lines starting from this position (verified strategic plans) */
  lines?: Array<{ uci: string[]; san: string[] }>;
}

export interface SignalStockfishLine {
  uci: string;
  san: string;
  /** evaluation from side-to-move POV in centipawns (null if mate) */
  cp: number | null;
  /** mate in N from side-to-move POV (positive = side to move mates) */
  mate: number | null;
  pvSan: string[];
  pvUci: string[];
  wdl?: [number, number, number];
}

export interface SignalStockfish {
  lines: SignalStockfishLine[];
}

export interface SignalDbMove {
  uci: string;
  san: string;
  count: number;
  /** expected score for side to move in [0, 1] */
  score: number;
  specialistCount?: number;
  specialistScore?: number;
}

export interface SignalDbTree {
  total: number;
  moves: SignalDbMove[];
}

export interface RepertoireSignals {
  explorer?: (fen: string, elo: number, signal?: AbortSignal) => Promise<SignalExplorer | null>;
  human?: (fen: string, playerElo: number, opponentElo: number, signal?: AbortSignal) => Promise<SignalHuman | null>;
  leela?: (fen: string, signal?: AbortSignal) => Promise<SignalLeela | null>;
  stockfish?: (fen: string, multipv: number, signal?: AbortSignal) => Promise<SignalStockfish | null>;
  refTree?: (fen: string, specialistNames: string[], signal?: AbortSignal) => Promise<SignalDbTree | null>;
}

export interface ScoredCandidate {
  uci: string;
  san: string;
  totalScore: number;
  rejected?: string;
  /** centipawns lost vs Stockfish best move (>= 0) */
  safetyCpLoss: number;
  /** centipawn eval from side-to-move POV */
  evalCp: number | null;
  /** mate from side-to-move POV */
  evalMate: number | null;
  practicalScore: number;
  naturalness: number;
  sharpness: number;
  styleScore: number;
  specialistScore: number;
  wdl: [number, number, number] | null;
  explorerFreq: number;
  explorerScore: number | null;
  humanProb: number;
  dbCount: number;
  specialistCount: number;
  /** whether the 2nd best Stockfish move drops sharply (>= 90cp) */
  isOnlyMove: boolean;
  /** verified engine continuation starting with this move (Leela PV preferred, Stockfish PV fallback) */
  pvUci?: string[];
  /** detected practical trap against opponent at target Elo */
  trap?: {
    replySan: string;
    replyUci: string;
    replyProb: number;
    punishCp: number;
  };
}

export interface RepertoireProgress {
  done: number;
  total: number;
  stage: 'specialists' | 'building' | 'formatting' | 'done';
  currentLine?: string;
}

export interface RepertoireChapter {
  index: number;
  title: string;
  replySan: string;
  replyFreq: number;
  lineCount: number;
  positionCount: number;
  maxFullMove: number;
  pgn: string;
}

export interface RepertoireBuildRequest {
  openingName: string;
  eco?: string;
  /** SAN moves from START_FEN reaching the opening root (preferred for full PGN chapters) */
  rootMovesSan?: string[];
  /** Custom starting FEN if not starting from START_FEN */
  rootFen?: string;
  side: RepertoireSide;
  elo: number;
  style: RepertoireStyle;
  lang?: 'el' | 'en';
  maxExtraFullMoves?: number;
  maxPositions?: number;
  selectedSpecialists?: string[];
  specialists?: GmSpecialist[];
  signals: RepertoireSignals;
  signal?: AbortSignal;
  onProgress?: (p: RepertoireProgress) => void;
}

export interface RepertoireBuildResult {
  title: string;
  eco: string;
  side: RepertoireSide;
  elo: number;
  style: RepertoireStyle;
  rootFen: string;
  rootMovesSan: string[];
  chapters: RepertoireChapter[];
  pgns: string[];
  combinedPgn: string;
  specialists: GmSpecialist[];
  stats: {
    chapters: number;
    positions: number;
    totalLines: number;
    maxFullMove: number;
    signalsUsed: string[];
    specialistsUsed: string[];
  };
}
