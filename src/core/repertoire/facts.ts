/**
 * Signal 6: Board-verified structural & strategic facts (pure deterministic, zero LLM).
 * Inspects pawn structures, open/half-open files, legal pawn breaks, outposts, bishop quality,
 * king safety, development, and produces verified visual arrows ([%cal]) and square highlights ([%csl]).
 */
import { BISHOP, BLACK, F_CAPTURE, F_CASTLE, FILES, KNIGHT, PAWN, Position, ROOK, WHITE, moveFrom, moveTo, squareName } from '../chess.ts';
import type { Shape } from '../game.ts';
import { pawnMasks } from '../pawns.ts';
import type { OutpostFact, PawnBreakFact, PositionFacts, RepertoireSide } from './types.ts';

const CENTER_FILES = new Set([2, 3, 4, 5]); // c, d, e, f

function fileHasPawn(mask: Uint8Array, f: number): boolean {
  const bit = 1 << f;
  for (let r = 1; r <= 6; r++) if (mask[r] & bit) return true;
  return false;
}

function pawnCountInRange(mask: Uint8Array, f0: number, f1: number): number {
  let n = 0;
  for (let r = 1; r <= 6; r++) {
    for (let f = f0; f <= f1; f++) if (mask[r] & (1 << f)) n++;
  }
  return n;
}

function hasPawnAt(mask: Uint8Array, f: number, r: number): boolean {
  return f >= 0 && f <= 7 && r >= 1 && r <= 6 && Boolean(mask[r] & (1 << f));
}

function isIsolatedFile(mask: Uint8Array, f: number): boolean {
  if (!fileHasPawn(mask, f)) return false;
  const left = f > 0 && fileHasPawn(mask, f - 1);
  const right = f < 7 && fileHasPawn(mask, f + 1);
  return !left && !right;
}

function isDarkSquare(sq: number): boolean {
  return (((sq >> 4) + (sq & 7)) & 1) === 0;
}

function castledState(pos: Position, color: number): 'K' | 'Q' | 'none' {
  const k = pos.kingSq[color];
  const r = k >> 4;
  const f = k & 7;
  const homeRank = color === WHITE ? 0 : 7;
  if (r !== homeRank) return 'none';
  if (f >= 6) return 'K';
  if (f <= 2) return 'Q';
  return 'none';
}

function countDevelopedMinors(pos: Position, color: number): number {
  const homeRank = color === WHITE ? 0 : 7;
  let totalMinors = 0;
  let onHome = 0;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) {
      sq += 7;
      continue;
    }
    const p = pos.board[sq];
    if (!p || p >> 3 !== color) continue;
    const t = p & 7;
    if (t === KNIGHT || t === BISHOP) {
      totalMinors++;
      if (sq >> 4 === homeRank) onHome++;
    }
  }
  return Math.max(0, totalMinors - onHome);
}

/** Find verified pawn breaks for `side` (legal pawn advances attacking an enemy pawn in the center/flank). */
function findPawnBreaks(pos: Position, side: RepertoireSide): PawnBreakFact[] {
  const color = side === 'white' ? WHITE : BLACK;
  const enemyPawn = PAWN | ((color ^ 1) << 3);
  const ownPawn = PAWN | (color << 3);
  const dir = color === WHITE ? 16 : -16;
  const out: PawnBreakFact[] = [];
  const seen = new Set<string>();

  // If it's `side`'s turn we verify against legalMoves directly; otherwise check pseudo-push cleanly
  const work = Position.fromFen(pos.fen());
  if (work.turn === color) {
    for (const m of work.legalMoves()) {
      const from = moveFrom(m);
      const to = moveTo(m);
      if (work.board[from] !== ownPawn) continue;
      // Non-capture advance on the central battle ranks (4th/5th rank) challenging an enemy pawn
      if ((from & 7) !== (to & 7)) continue;
      const toFile = to & 7;
      const toRank = to >> 4;
      if (toFile < 1 || toFile > 6 || (toRank !== 3 && toRank !== 4)) continue;
      const leftAtt = to + dir - 1;
      const rightAtt = to + dir + 1;
      const attacksEnemyPawn =
        (!(leftAtt & 0x88) && work.board[leftAtt] === enemyPawn) ||
        (!(rightAtt & 0x88) && work.board[rightAtt] === enemyPawn);
      if (!attacksEnemyPawn) continue;
      const uci = work.moveToUci(m);
      if (seen.has(uci)) continue;
      seen.add(uci);
      out.push({ side, uci, san: work.san(m), from, to });
    }
  } else {
    // Check 1-step or 2-step unobstructed pawn breaks from `side`'s pawns
    const startRank = color === WHITE ? 1 : 6;
    for (let sq = 0x10; sq < 0x70; sq++) {
      if (sq & 0x88) {
        sq += 7;
        continue;
      }
      if (pos.board[sq] !== ownPawn) continue;
      const f = sq & 7;
      if (f < 1 || f > 6) continue;
      const steps = sq >> 4 === startRank ? [1, 2] : [1];
      for (const s of steps) {
        const to = sq + dir * s;
        if (to & 0x88 || pos.board[to] !== 0) break;
        const toRank = to >> 4;
        if (toRank !== 3 && toRank !== 4) continue;
        const leftAtt = to + dir - 1;
        const rightAtt = to + dir + 1;
        const attacksEnemyPawn =
          (!(leftAtt & 0x88) && pos.board[leftAtt] === enemyPawn) ||
          (!(rightAtt & 0x88) && pos.board[rightAtt] === enemyPawn);
        if (!attacksEnemyPawn) continue;
        const sqStr = squareName(to);
        const uci = squareName(sq) + sqStr;
        if (seen.has(uci)) continue;
        seen.add(uci);
        out.push({ side, uci, san: sqStr, from: sq, to });
      }
    }
  }
  // Prefer central/key breaks (c, d, e, f) over wing breaks
  out.sort((a, b) => Number(CENTER_FILES.has(b.to & 7)) - Number(CENTER_FILES.has(a.to & 7)));
  return out.slice(0, 3);
}

/** Find verified outposts on ranks 4..6 (White) or 3..5 (Black) protected by own pawn and safe from enemy pawns. */
function findOutposts(w: Uint8Array, b: Uint8Array): OutpostFact[] {
  const out: OutpostFact[] = [];
  const check = (side: RepertoireSide) => {
    const own = side === 'white' ? w : b;
    const opp = side === 'white' ? b : w;
    const ranks = side === 'white' ? [3, 4] : [4, 3]; // classic central outposts on 4th/5th ranks
    const supportDelta = side === 'white' ? -1 : 1;
    for (const r of ranks) {
      for (let f = 2; f <= 5; f++) {
        // Protected by an own pawn
        const supR = r + supportDelta;
        const supported = hasPawnAt(own, f - 1, supR) || hasPawnAt(own, f + 1, supR);
        if (!supported) continue;
        // Cannot be attacked by any enemy pawn on adjacent files ahead of r
        let chaseable = false;
        for (const af of [f - 1, f + 1]) {
          if (af < 0 || af > 7) continue;
          if (side === 'white') {
            for (let er = r + 1; er <= 6; er++) if (hasPawnAt(opp, af, er)) chaseable = true;
          } else {
            for (let er = r - 1; er >= 1; er--) if (hasPawnAt(opp, af, er)) chaseable = true;
          }
        }
        if (chaseable) continue;
        const sq = (r << 4) | f;
        out.push({ side, sq, name: squareName(sq) });
      }
    }
  };
  check('white');
  check('black');
  return out.slice(0, 4);
}

function bishopStats(pos: Position, color: number, ownMask: Uint8Array): { pair: boolean; bad: boolean } {
  const bishops: number[] = [];
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) {
      sq += 7;
      continue;
    }
    const p = pos.board[sq];
    if (p && p >> 3 === color && (p & 7) === BISHOP) bishops.push(sq);
  }
  const hasBad = bishops.some((bsq) => {
    const dark = isDarkSquare(bsq);
    let sameCenterPawns = 0;
    for (let r = 1; r <= 6; r++) {
      for (let f = 2; f <= 5; f++) {
        if (ownMask[r] & (1 << f)) {
          if (isDarkSquare((r << 4) | f) === dark) sameCenterPawns++;
        }
      }
    }
    return sameCenterPawns >= 3;
  });
  return { pair: bishops.length >= 2, bad: hasBad };
}

/**
 * Extract deterministic, board-verified strategic facts and visual annotations from a position.
 */
export function extractPositionFacts(fen: string, perspective: RepertoireSide): PositionFacts {
  const pos = Position.fromFen(fen);
  const w = new Uint8Array(8);
  const b = new Uint8Array(8);
  pawnMasks(pos, w, b);

  const openFiles: string[] = [];
  const halfOpenWhite: string[] = [];
  const halfOpenBlack: string[] = [];
  for (let f = 0; f < 8; f++) {
    const hw = fileHasPawn(w, f);
    const hb = fileHasPawn(b, f);
    if (!hw && !hb) openFiles.push(FILES[f]);
    else if (!hw && hb) halfOpenWhite.push(FILES[f]);
    else if (hw && !hb) halfOpenBlack.push(FILES[f]);
  }

  const structures: string[] = [];
  if (isIsolatedFile(w, 3)) structures.push('iqp_white');
  if (isIsolatedFile(b, 3)) structures.push('iqp_black');
  if (fileHasPawn(w, 2) && fileHasPawn(w, 3) && !fileHasPawn(w, 1) && !fileHasPawn(w, 4)) structures.push('hanging_white');
  if (fileHasPawn(b, 2) && fileHasPawn(b, 3) && !fileHasPawn(b, 1) && !fileHasPawn(b, 4)) structures.push('hanging_black');
  if (hasPawnAt(w, 3, 3) && hasPawnAt(w, 4, 4) && hasPawnAt(b, 3, 4) && hasPawnAt(b, 4, 5)) structures.push('french_chain');
  if (hasPawnAt(w, 3, 4) && hasPawnAt(w, 4, 3) && hasPawnAt(b, 3, 5) && hasPawnAt(b, 4, 4)) structures.push('kid_chain');
  if (hasPawnAt(w, 4, 3) && hasPawnAt(b, 4, 4) && !hasPawnAt(w, 3, 3) && !hasPawnAt(b, 3, 4)) structures.push('open_e4e5');
  if (hasPawnAt(w, 3, 3) && hasPawnAt(b, 3, 4)) structures.push('closed_d4d5');
  if (hasPawnAt(w, 2, 1) && hasPawnAt(w, 3, 3) && !fileHasPawn(w, 4) && hasPawnAt(b, 2, 5) && hasPawnAt(b, 3, 4)) structures.push('carlsbad');

  const wQ = pawnCountInRange(w, 0, 2);
  const bQ = pawnCountInRange(b, 0, 2);
  const wK = pawnCountInRange(w, 5, 7);
  const bK = pawnCountInRange(b, 5, 7);
  if (wQ > bQ) structures.push('white_q_majority');
  if (bQ > wQ) structures.push('black_q_majority');
  if (wK > bK) structures.push('white_k_majority');
  if (bK > wK) structures.push('black_k_majority');

  const ownBreaks = findPawnBreaks(pos, perspective);
  const oppBreaks = findPawnBreaks(pos, perspective === 'white' ? 'black' : 'white');
  const pawnBreaks = [...ownBreaks, ...oppBreaks.slice(0, 1)];
  const outposts = findOutposts(w, b);

  const wBish = bishopStats(pos, WHITE, w);
  const bBish = bishopStats(pos, BLACK, b);
  const whiteCastled = castledState(pos, WHITE);
  const blackCastled = castledState(pos, BLACK);
  const oppositeCastling = (whiteCastled === 'K' && blackCastled === 'Q') || (whiteCastled === 'Q' && blackCastled === 'K');
  const developedWhite = countDevelopedMinors(pos, WHITE);
  const developedBlack = countDevelopedMinors(pos, BLACK);

  // Build concise, deterministic Greek + English strategic plans & visual shapes
  const ideasEl: string[] = [];
  const ideasEn: string[] = [];
  const shapes: Shape[] = [];

  if (ownBreaks.length) {
    const br = ownBreaks[0];
    ideasEl.push(`βασικό σπάσιμο πιονιού με ${br.san}`);
    ideasEn.push(`key pawn break with ${br.san}`);
    shapes.push({ color: 'G', from: br.from, to: br.to });
  }

  const ownOutpost = outposts.find((o) => o.side === perspective);
  if (ownOutpost) {
    ideasEl.push(`έλεγχο του ισχυρού τετραγώνου ${ownOutpost.name}`);
    ideasEn.push(`control of the ${ownOutpost.name} outpost`);
    shapes.push({ color: 'Y', from: ownOutpost.sq, to: ownOutpost.sq });
  }

  if (structures.includes('french_chain')) {
    ideasEl.push(perspective === 'white' ? 'χώρο στην πτέρυγα του βασιλιά' : 'πίεση στη βάση της αλυσίδας στο d4');
    ideasEn.push(perspective === 'white' ? 'kingside space advantage' : 'pressure against the d4 chain base');
  } else if (structures.includes('kid_chain')) {
    ideasEl.push(perspective === 'white' ? 'επίθεση στην πτέρυγα της βασίλισσας' : 'αντεπίθεση στην πτέρυγα του βασιλιά');
    ideasEn.push(perspective === 'white' ? 'queenside expansion' : 'kingside counterattack');
  } else if (structures.includes('iqp_white') || structures.includes('iqp_black')) {
    const hasIqp = (perspective === 'white') === structures.includes('iqp_white');
    ideasEl.push(hasIqp ? 'ενεργό παιχνίδι κομματιών με το απομονωμένο πιόνι δ' : 'μπλοκάρισμα μπροστά από το απομονωμένο πιόνι δ');
    ideasEn.push(hasIqp ? 'active piece play around the isolated d-pawn' : 'blockading the isolated d-pawn');
  }

  const ownHalfOpen = perspective === 'white' ? halfOpenWhite : halfOpenBlack;
  const keyFile = openFiles.find((f) => 'cde'.includes(f)) ?? ownHalfOpen.find((f) => 'cde'.includes(f));
  if (keyFile) {
    const isOpen = openFiles.includes(keyFile);
    ideasEl.push(isOpen ? `εκμετάλλευση της ανοιχτής στήλης ${keyFile}` : `πίεση στην ημιανοιχτή στήλη ${keyFile}`);
    ideasEn.push(isOpen ? `fighting for the open ${keyFile}-file` : `pressure along the half-open ${keyFile}-file`);
  }

  const ownPair = perspective === 'white' ? wBish.pair && !bBish.pair : bBish.pair && !wBish.pair;
  if (ownPair) {
    ideasEl.push('άνοιγμα της θέσης για το ζευγάρι αξιωματικών');
    ideasEn.push('opening lines for the bishop pair');
  }

  const ownCastled = perspective === 'white' ? whiteCastled : blackCastled;
  const ownDev = perspective === 'white' ? developedWhite : developedBlack;
  if (ownDev < 3) {
    ideasEl.push('γρήγορη ανάπτυξη των ελαφριών κομματιών');
    ideasEn.push('rapid minor-piece development');
  }
  if (ownCastled === 'none' && ideasEl.length < 2) {
    ideasEl.push('ασφάλεια του βασιλιά με ροκέ');
    ideasEn.push('king safety via castling');
  }
  if (oppositeCastling) {
    ideasEl.push('επιθετική κούρσα πιονιών σε αντίθετα ροκέ');
    ideasEn.push('opposite-side castling pawn storm');
  }

  // Add opponent break warning arrow if relevant
  if (oppBreaks.length && shapes.length < 3) {
    shapes.push({ color: 'R', from: oppBreaks[0].from, to: oppBreaks[0].to });
  }

  // Highlight rook placement on open/half-open file if no arrow yet
  if (shapes.length === 0 && keyFile) {
    const fi = FILES.indexOf(keyFile);
    const homeR = perspective === 'white' ? 0 : 7;
    const targetSq = (homeR << 4) | fi;
    // Check if an own rook can visually target this file
    const ownRook = ROOK | ((perspective === 'white' ? WHITE : BLACK) << 3);
    for (let f = 0; f < 8; f++) {
      const sq = (homeR << 4) | f;
      if (pos.board[sq] === ownRook && sq !== targetSq) {
        shapes.push({ color: 'G', from: sq, to: targetSq });
        break;
      }
    }
  }

  const topEl = ideasEl.slice(0, 2);
  const topEn = ideasEn.slice(0, 2);
  const planEl = topEl.length ? `Στόχος: ${topEl.join(' και ')}.` : 'Στόχος: έλεγχος του κέντρου και αρμονική ανάπτυξη.';
  const planEn = topEn.length ? `Plan: ${topEn.join(' and ')}.` : 'Plan: central control and harmonious piece development.';

  return {
    structures,
    openFiles,
    halfOpenWhite,
    halfOpenBlack,
    pawnBreaks,
    outposts,
    bishopPairWhite: wBish.pair,
    bishopPairBlack: bBish.pair,
    badBishopWhite: wBish.bad,
    badBishopBlack: bBish.bad,
    whiteCastled,
    blackCastled,
    oppositeCastling,
    developedWhite,
    developedBlack,
    planEl,
    planEn,
    shapes,
  };
}

export interface VerifiedPvPlan {
  /** Verified SAN moves our side actually plays in Leela's (or Stockfish's) continuation */
  ourMoves: string[];
  /** Verified pawn break actually played by our side in the engine PV */
  pawnBreak: { san: string; from: number; to: number } | null;
  /** Verified rook activation actually played by our side in the engine PV */
  rookFile: { san: string; file: string; from: number; to: number } | null;
  /** Whether our side castles in the engine PV */
  castles: boolean;
  /** Verified board arrow(s) strictly matching moves played in the PV */
  shapes: Shape[];
  /** Concise verified middlegame continuation text (Greek & English) */
  summaryEl: string;
  summaryEn: string;
}

/**
 * Extract concrete, 100% engine-verified strategic plans strictly from Leela's (or Stockfish's) actual PV
 * starting at `fen`. Never suggests a pawn break or file that contradicts the engine's real continuation.
 */
export function extractPvPlan(fen: string, side: RepertoireSide, pvUci: string[]): VerifiedPvPlan | null {
  if (!pvUci.length) return null;
  const startPos = Position.fromFen(fen);
  const pos = Position.fromFen(fen);
  const wantColor = side === 'white' ? WHITE : BLACK;
  const enemyPawn = PAWN | ((wantColor ^ 1) << 3);
  const pawnDir = wantColor === WHITE ? 16 : -16;
  const ourMoves: string[] = [];
  let pawnBreak: { san: string; from: number; to: number } | null = null;
  let rookFile: { san: string; file: string; from: number; to: number } | null = null;
  let castles = false;
  let firstStrategicArrow: Shape | null = null;

  for (const uci of pvUci.slice(0, 10)) {
    const m = pos.parseUci(uci);
    if (!m) break;
    const turn = pos.turn;
    const from = moveFrom(m);
    const to = moveTo(m);
    const movedPiece = pos.board[from];
    const piece = movedPiece & 7;
    const san = pos.san(m);
    const pieceAlreadyHere = startPos.board[from] === movedPiece;

    if (turn === wantColor) {
      ourMoves.push(san);
      const toFile = to & 7;
      if (m & F_CASTLE) {
        castles = true;
      } else if (piece === PAWN && !(m & F_CAPTURE) && !pawnBreak && toFile >= 1 && toFile <= 6) {
        // True pawn break: advances to challenge an enemy pawn diagonally ahead (e.g. f6 vs e5, c5 vs d4, d5 vs e4)
        const leftAtt = to + pawnDir - 1;
        const rightAtt = to + pawnDir + 1;
        const challengesEnemyPawn =
          (!(leftAtt & 0x88) && pos.board[leftAtt] === enemyPawn) ||
          (!(rightAtt & 0x88) && pos.board[rightAtt] === enemyPawn);
        if (challengesEnemyPawn) {
          pawnBreak = { san, from, to };
        }
      } else if (piece === ROOK && !rookFile && toFile >= 2 && toFile <= 5) {
        rookFile = { san, file: FILES[toFile], from, to };
      }
      // Only draw an arrow if that exact piece is already standing on `from` in the current position!
      if (!firstStrategicArrow && pieceAlreadyHere && !(m & F_CAPTURE) && !(m & F_CASTLE)) {
        firstStrategicArrow = { color: 'G', from, to };
      }
    }
    pos.makeMove(m);
  }

  if (!ourMoves.length) return null;

  const shapes: Shape[] = [];
  if (pawnBreak && startPos.board[pawnBreak.from] === (PAWN | (wantColor << 3))) {
    shapes.push({ color: 'G', from: pawnBreak.from, to: pawnBreak.to });
  } else if (rookFile && startPos.board[rookFile.from] === (ROOK | (wantColor << 3))) {
    shapes.push({ color: 'G', from: rookFile.from, to: rookFile.to });
  } else if (firstStrategicArrow) {
    shapes.push(firstStrategicArrow);
  }

  // Build crisp, accurate Greek & English continuation summary derived directly from Leela's PV
  const partsEl: string[] = [];
  const partsEn: string[] = [];
  if (pawnBreak) {
    partsEl.push(`σπάσιμο με ${pawnBreak.san}`);
    partsEn.push(`the ${pawnBreak.san} break`);
  }
  if (rookFile) {
    partsEl.push(`ενεργοποίηση πύργου με ${rookFile.san}`);
    partsEn.push(`rook activation with ${rookFile.san}`);
  }
  if (castles && partsEl.length < 2) {
    partsEl.push('ασφάλεια βασιλιά με ροκέ');
    partsEn.push('king safety by castling');
  }

  let summaryEl: string;
  let summaryEn: string;
  if (partsEl.length) {
    const extraMoves = ourMoves.filter((m) => m !== pawnBreak?.san && m !== rookFile?.san && m !== 'O-O' && m !== 'O-O-O').slice(0, 1);
    const tailEl = extraMoves.length && partsEl.length === 1 ? ` και ${extraMoves[0]}` : '';
    const tailEn = extraMoves.length && partsEn.length === 1 ? ` and ${extraMoves[0]}` : '';
    summaryEl = `${partsEl.join(' και ')}${tailEl}`;
    summaryEn = `${partsEn.join(' and ')}${tailEn}`;
  } else {
    const seq = ourMoves.slice(0, 3).join(' -> ');
    summaryEl = `συνέχεια με ${seq}`;
    summaryEn = `continuing with ${seq}`;
  }

  return {
    ourMoves,
    pawnBreak,
    rookFile,
    castles,
    shapes,
    summaryEl,
    summaryEn,
  };
}
