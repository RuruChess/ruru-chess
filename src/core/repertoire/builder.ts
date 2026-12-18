/**
 * Elo-Scaled 6-Signal Repertoire Builder (pure core module).
 * - Phase 1 outputs clean, tournament-grade opening trees: deep verified main lines, multi-move sub-variations,
 *   and accurate NAGs (=, ⩲, ⩱, ±, ∓, ?, ?!, !, and strict non-obvious □) with zero robotic template prose.
 * - `facts.ts` and `audit.ts` remain intact as board-verified inputs & anti-hallucination verifier for Phase 2 LLM notes.
 * - Targeted Stockfish `searchmoves` safety gate ensures popular Explorer/DB/Leela/Specialist theory moves
 *   are evaluated accurately rather than blindly dropped for being #4-#5 by 10cp.
 * - Mistake punishments run 2-4 ply quiescence until tactically settled; low-Elo opponent blunders are demoted
 *   to punishment sidelines so the sound main move remains the chapter mainline.
 */
import { BLACK, F_CAPTURE, Position, START_FEN, WHITE, moveFrom, moveTo } from '../chess.ts';
import { Game, type GameNode, type Shape } from '../game.ts';
import { writeGame } from '../pgn.ts';
import { verifyAnnotationAtNode } from './audit.ts';
import { isPositionUnsettled } from './facts.ts';
import { combineOpponentDistribution, evalNagFromWhiteCp, evalToCp, scoreCandidateMoves, type OpponentReply } from './scoring.ts';
import { specialistMoveBonus } from './specialists.ts';
import {
  presetForElo,
  type RepertoireBuildRequest,
  type RepertoireBuildResult,
  type RepertoireChapter,
  type RepertoireSide,
  type RepertoireStyle,
  type ScoredCandidate,
  type SignalStockfish,
} from './types.ts';

export interface OpeningCatalogEntry {
  eco: string;
  name: string;
  pgn: string;
  movesSan: string[];
  fen: string;
}

/** Parse a PGN-like move sequence ("1. e4 e5 2. Nf3 Nc6 3. Bb5 Nge7") into verified SAN moves + final FEN. */
export function parseOpeningMoves(pgnMoves: string, startFen = START_FEN): { movesSan: string[]; fen: string } {
  const pos = Position.fromFen(startFen);
  const movesSan: string[] = [];
  const tokens = pgnMoves
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  for (const raw of tokens) {
    if (/^\d+\.+$/.test(raw) || raw === '*' || raw === '1-0' || raw === '0-1' || raw === '1/2-1/2') continue;
    const clean = raw.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
    if (!clean) continue;
    const m = pos.parseSan(clean) || pos.parseUci(clean);
    if (!m) break;
    movesSan.push(pos.san(m));
    pos.makeMove(m);
  }
  return { movesSan, fen: pos.fen() };
}

/** Search `openings.tsv` entries by name, ECO code, or SAN prefix (fast substring match). */
export function searchOpeningsTsv(tsv: string, query: string, limit = 15): OpeningCatalogEntry[] {
  const q = query.trim().toLowerCase();
  const lines = tsv.split(/\r?\n/).slice(1);
  const scored: Array<{ rank: number; eco: string; name: string; pgn: string }> = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const [eco, name, pgn] = line.split('\t');
    if (!eco || !name || !pgn) continue;
    if (!q) {
      scored.push({ rank: 2, eco, name, pgn });
      if (scored.length >= limit) break;
      continue;
    }
    const nl = name.toLowerCase();
    const el = eco.toLowerCase();
    const pl = pgn.toLowerCase();
    if (nl === q || el === q) scored.push({ rank: 0, eco, name, pgn });
    else if (nl.includes(q)) scored.push({ rank: nl.startsWith(q) ? 1 : 2, eco, name, pgn });
    else if (el.startsWith(q) || pl.includes(q)) scored.push({ rank: 3, eco, name, pgn });
  }
  scored.sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.name.length - b.name.length));
  const out: OpeningCatalogEntry[] = [];
  for (const item of scored.slice(0, limit)) {
    const parsed = parseOpeningMoves(item.pgn);
    out.push({ eco: item.eco, name: item.name, pgn: item.pgn, movesSan: parsed.movesSan, fen: parsed.fen });
  }
  return out;
}

interface TreeNode {
  fen: string;
  plyFromRoot: number;
  reachProb: number;
  uci?: string;
  san?: string;
  /** whether this move was made by our side */
  isOurs?: boolean;
  chosen?: ScoredCandidate;
  replyMeta?: OpponentReply;
  oppMistake?: 'dubious' | 'mistake';
  children: TreeNode[];
  evalWhiteCp?: number | null;
  sharpness?: number;
}

const PIECE_VAL = [0, 1, 3, 3, 5, 9, 100];
/** Minimum plies between two □ ($7) NAGs along the same tactical sequence (never back-to-back □). */
const ONLY_MOVE_COOLDOWN_PLIES = 6;

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    throw err;
  }
}

function fen4(fen: string): string {
  return fen.split(/\s+/).slice(0, 4).join(' ');
}

function parseSqUci(uci?: string): number {
  if (!uci || uci.length < 4) return -1;
  return ((Number(uci[3]) - 1) << 4) | (uci.charCodeAt(2) - 97);
}

function isObviousCaptureMove(pos: Position, move: number, lastOppUci?: string): boolean {
  if (!(move & F_CAPTURE)) return false;
  const to = moveTo(move);
  if (to === parseSqUci(lastOppUci)) return true;
  const movedVal = PIECE_VAL[pos.board[moveFrom(move)] & 7] ?? 0;
  const capVal = PIECE_VAL[pos.board[to] & 7] ?? 0;
  return movedVal <= 1 || capVal >= movedVal;
}

function styleLabel(style: RepertoireStyle, lang: 'el' | 'en'): string {
  const labels: Record<RepertoireStyle, { el: string; en: string }> = {
    solid: { el: 'Συμπαγές', en: 'Solid' },
    aggressive: { el: 'Επιθετικό', en: 'Aggressive' },
    simple: { el: 'Πρακτικό', en: 'Practical' },
    gm: { el: 'GM', en: 'GM' },
  };
  return labels[style][lang];
}

/**
 * Clean Phase 1 annotation for our move: accurate NAGs only (zero template prose!) + optional verified red trap arrow.
 */
function annotateOurMoveClean(
  node: TreeNode,
  side: RepertoireSide,
  isLeaf: boolean,
  parentWasMistake: boolean,
  ply: number,
  lastOnlyMovePly: number,
): { nags: number[]; shapes: Shape[]; emittedOnlyMove: boolean } {
  const c = node.chosen;
  const nags: number[] = [];
  const shapes: Shape[] = [];
  let emittedOnlyMove = false;

  if (c) {
    // Strict □ ($7): only when Stockfish gap >= 120cp, non-obvious capture, low human prior (<35%), AND outside cooldown
    if (c.isOnlyMove && !c.isRecapture && ply - lastOnlyMovePly >= ONLY_MOVE_COOLDOWN_PLIES) {
      nags.push(7); // □
      emittedOnlyMove = true;
    } else if (parentWasMistake) {
      nags.push(1); // !
    }

    // Subtle verified red trap arrow when a popular opponent reply is a confirmed tactical blunder
    if (c.trap) {
      const posAfter = Position.fromFen(node.fen);
      const trapMove = posAfter.parseUci(c.trap.replyUci);
      if (trapMove && posAfter.parseSan(c.trap.replySan)) {
        shapes.push({ color: 'R', from: moveFrom(trapMove), to: moveTo(trapMove) });
      }
    }

    // Clean leaf evaluation NAG (=, ⩲, ⩱, ±, ∓, ∞)
    if (isLeaf) {
      const whiteCp = c.evalCp !== null ? (side === 'white' ? c.evalCp : -c.evalCp) : node.evalWhiteCp ?? null;
      const evalNag = evalNagFromWhiteCp(whiteCp, c.sharpness);
      if (evalNag) nags.push(evalNag);
    }
  }

  return { nags, shapes, emittedOnlyMove };
}

/**
 * Runtime Board-Verification Safety Gate: verifies NAGs and shapes against `verifyAnnotationAtNode`.
 */
function applyVerifiedAnnotation(
  node: GameNode,
  fenBefore: string,
  moveUci: string,
  prevMoveUci: string | undefined,
  nags: number[],
  shapes: Shape[],
  stats: { auditStripped: number },
): void {
  const cleanNags = [...nags];
  const cleanShapes: Shape[] = [];
  for (const s of shapes) {
    const si = verifyAnnotationAtNode({
      fenBefore,
      moveUci,
      fenAfter: node.fen,
      ply: node.ply,
      san: node.san,
      prevMoveUci,
      comment: '',
      nags: [],
      shapes: [s],
    });
    if (si.length === 0) cleanShapes.push(s);
    else stats.auditStripped++;
  }

  const check = verifyAnnotationAtNode({
    fenBefore,
    moveUci,
    fenAfter: node.fen,
    ply: node.ply,
    san: node.san,
    prevMoveUci,
    comment: '',
    nags: cleanNags,
    shapes: cleanShapes,
  });

  for (const iss of check) {
    if (iss.code === 'recapture_only_move') {
      const idx = cleanNags.indexOf(7);
      if (idx >= 0) {
        cleanNags.splice(idx, 1);
        stats.auditStripped++;
      }
    }
  }

  if (cleanNags.length) node.nags.push(...cleanNags);
  if (cleanShapes.length) node.shapes.push(...cleanShapes);
}

/** Remove unanswered opponent-turn leaf nodes so every repertoire line ends cleanly on our move. */
function pruneUnansweredOpponentLeaves(node: TreeNode, isChapterRoot: boolean): void {
  for (const ch of node.children) pruneUnansweredOpponentLeaves(ch, false);
  if (!isChapterRoot) {
    node.children = node.children.filter((ch) => ch.isOurs || ch.children.length > 0);
  }
}

/** Copy a TreeNode subtree into a Game starting at `parent` with clean, verified NAGs & optional trap arrows. */
function populateGameTree(
  game: Game,
  parent: GameNode,
  tree: TreeNode,
  side: RepertoireSide,
  lastOnlyMovePly: number,
  stats: { lines: number; positions: number; maxFullMove: number; auditStripped: number },
): void {
  if (!tree.children.length) {
    stats.lines++;
    const full = Math.ceil(parent.ply / 2);
    if (full > stats.maxFullMove) stats.maxFullMove = full;
    return;
  }

  for (let i = 0; i < tree.children.length; i++) {
    const child = tree.children[i];
    if (!child.uci) continue;
    const pos = parent.position();
    const m = pos.parseUci(child.uci);
    if (!m) continue;
    const node = game.addMove(parent, m, pos);
    stats.positions++;
    const isLeaf = child.children.length === 0;
    let nextOnlyMovePly = lastOnlyMovePly;

    if (child.isOurs) {
      const ann = annotateOurMoveClean(child, side, isLeaf, tree.oppMistake === 'mistake', node.ply, lastOnlyMovePly);
      if (ann.emittedOnlyMove) nextOnlyMovePly = node.ply;
      applyVerifiedAnnotation(node, parent.fen, child.uci, tree.uci, ann.nags, ann.shapes, stats);
    } else {
      const oppNags: number[] = [];
      if (child.oppMistake === 'mistake') oppNags.push(2);
      else if (child.oppMistake === 'dubious') oppNags.push(6);
      applyVerifiedAnnotation(node, parent.fen, child.uci, tree.uci, oppNags, [], stats);
    }

    populateGameTree(game, node, child, side, nextOnlyMovePly, stats);
  }
}

/**
 * Main entry point: builds an Elo-scaled, deep, style-aware, verified opening repertoire (clean PGN + NAGs).
 */
export async function buildRepertoire(req: RepertoireBuildRequest): Promise<RepertoireBuildResult> {
  throwIfAborted(req.signal);
  const lang = req.lang ?? 'el';
  const preset = presetForElo(req.elo, req.depthMode ?? 'standard');
  const extraFullMoves = Math.max(2, Math.min(20, req.maxExtraFullMoves ?? preset.extraFullMoves));
  const maxPlyFromRoot = extraFullMoves * 2;
  const ourColor = req.side === 'white' ? WHITE : BLACK;

  // 1. Resolve opening root position & moves
  let rootMovesSan: string[] = [];
  let rootFen = START_FEN;
  if (req.rootMovesSan && req.rootMovesSan.length) {
    const p = Position.fromFen(START_FEN);
    for (const raw of req.rootMovesSan) {
      const m = p.parseSan(raw) || p.parseUci(raw);
      if (!m) break;
      rootMovesSan.push(p.san(m));
      p.makeMove(m);
    }
    rootFen = p.fen();
  } else if (req.rootFen) {
    rootFen = Position.fromFen(req.rootFen).fen();
  }

  const rootPos = Position.fromFen(rootFen);
  const specialists = req.specialists ?? [];
  const selectedNames = req.selectedSpecialists?.length ? req.selectedSpecialists : specialists.map((s) => s.name);
  const rootSpecBonus = specialistMoveBonus(specialists, selectedNames);

  const signalsUsedSet = new Set<string>(['board-facts']);
  const rootNode: TreeNode = { fen: rootFen, plyFromRoot: 0, reachProb: 1, children: [] };

  // Transposition-consistent caches: strictly keyed by `fen4(node.fen)` so transpositions ALWAYS pick the exact same move!
  const ourDecisionCache = new Map<string, ScoredCandidate>();
  const oppReplyCache = new Map<string, OpponentReply[]>();

  /** Evaluate one position on our turn with targeted Stockfish searchmoves & full human-prior check for strict □. */
  const chooseOurMove = async (node: TreeNode, isRootLevel: boolean, lastOppUci?: string): Promise<TreeNode | null> => {
    throwIfAborted(req.signal);
    const pos = Position.fromFen(node.fen);
    const legal = pos.legalMoves();
    if (!legal.length) return null;

    // Trivial forced single legal move (0ms, 0 engine calls)
    if (legal.length === 1) {
      const uci = pos.moveToUci(legal[0]);
      const san = pos.san(legal[0]);
      pos.makeMove(legal[0]);
      const child: TreeNode = {
        fen: pos.fen(),
        plyFromRoot: node.plyFromRoot + 1,
        reachProb: node.reachProb,
        uci,
        san,
        isOurs: true,
        chosen: {
          uci,
          san,
          totalScore: 1,
          safetyCpLoss: 0,
          evalCp: null,
          evalMate: null,
          practicalScore: 0.5,
          naturalness: 1,
          sharpness: 0.4,
          styleScore: 0.5,
          specialistScore: 0,
          wdl: null,
          explorerFreq: 0,
          explorerScore: null,
          humanProb: 1,
          dbCount: 0,
          specialistCount: 0,
          isOnlyMove: false,
          isRecapture: Boolean(legal[0] & F_CAPTURE),
        },
        children: [],
      };
      node.children.push(child);
      return child;
    }

    const key = fen4(node.fen);
    let best = ourDecisionCache.get(key);

    if (!best) {
      const specsForNode = node.plyFromRoot <= 4 ? selectedNames : [];
      const useExpHere = Boolean(req.signals.explorer) && node.plyFromRoot <= 14;
      // Wider MultiPV at opening crossroads so valid theoretical moves are evaluated directly
      const sfMultiPv = node.plyFromRoot <= 6 ? 5 : 4;

      // Stage 1: Stockfish MultiPV + Explorer (in-book) + Reference DB in parallel
      const [explorer, rawStockfish, dbTree] = await Promise.all([
        useExpHere ? req.signals.explorer!(node.fen, req.elo, req.signal).catch(() => null) : Promise.resolve(null),
        req.signals.stockfish ? req.signals.stockfish(node.fen, sfMultiPv, req.signal).catch(() => null) : Promise.resolve(null),
        req.signals.refTree ? req.signals.refTree(node.fen, specsForNode, req.signal).catch(() => null) : Promise.resolve(null),
      ]);
      throwIfAborted(req.signal);

      if (explorer && explorer.total > 0) signalsUsedSet.add('lichess-explorer');
      if (rawStockfish && rawStockfish.lines.length > 0) signalsUsedSet.add('stockfish');
      if (dbTree && dbTree.total > 0) signalsUsedSet.add('reference-db');

      let sfGap = 0;
      let topSfUci: string | undefined;
      if (rawStockfish && rawStockfish.lines.length >= 2) {
        const sortedSf = [...rawStockfish.lines].sort((a, b) => evalToCp(b.cp, b.mate) - evalToCp(a.cp, a.mate));
        sfGap = evalToCp(sortedSf[0].cp, sortedSf[0].mate) - evalToCp(sortedSf[1].cp, sortedSf[1].mate);
        topSfUci = sortedSf[0].uci;
      } else if (rawStockfish?.lines.length === 1) {
        topSfUci = rawStockfish.lines[0].uci;
      }

      const isGenuineChoicePoint = !rawStockfish || rawStockfish.lines.length < 2 || sfGap < 50 || isRootLevel;

      // NEVER skip human-prior check when sfGap >= 120 on a non-obvious move so strict □ (<35% prior) is accurate!
      const topSfMove = topSfUci ? pos.parseUci(topSfUci) : 0;
      const topExpFreq = topSfUci ? (explorer?.moves.find((m) => m.uci === topSfUci)?.freq ?? 0) : 0;
      const needOnlyMoveHumanCheck =
        sfGap >= 120 &&
        topSfMove !== 0 &&
        !isObviousCaptureMove(pos, topSfMove, lastOppUci) &&
        !((explorer?.total ?? 0) >= 20 && topExpFreq >= 0.35);

      // Stage 2: Leela at genuine choice points (or as fallback intuition check when Maia unavailable) + Maia
      const needLeela = Boolean(req.signals.leela) && (isGenuineChoicePoint || (needOnlyMoveHumanCheck && !req.signals.human));
      const needHuman =
        Boolean(req.signals.human) &&
        (needOnlyMoveHumanCheck || (isGenuineChoicePoint && (req.elo <= 1850 || !req.signals.leela) && (explorer?.total ?? 0) < 120));

      const [leela, human] = await Promise.all([
        needLeela ? req.signals.leela!(node.fen, req.signal).catch(() => null) : Promise.resolve(null),
        needHuman ? req.signals.human!(node.fen, req.elo, req.elo, req.signal).catch(() => null) : Promise.resolve(null),
      ]);
      throwIfAborted(req.signal);

      if (leela && leela.moves.length > 0) signalsUsedSet.add('leela');
      if (human && human.source !== 'none' && human.moves.length > 0) signalsUsedSet.add(human.source);

      // Stage 2b: Targeted Stockfish `searchmoves` Safety Gate for popular Explorer/DB/Leela/Specialist moves
      // that happened to fall just outside MultiPV (so solid 0.10-pawn theory moves are never blindly dropped!)
      let stockfish: SignalStockfish | null = rawStockfish;
      if (stockfish && stockfish.lines.length > 0 && req.signals.stockfish) {
        const covered = new Set(stockfish.lines.map((l) => l.uci));
        const legalSet = new Set(legal.map((m) => pos.moveToUci(m)));
        const missing = new Set<string>();
        const consider = (uci: string) => {
          if (missing.size < 4 && legalSet.has(uci) && !covered.has(uci)) missing.add(uci);
        };
        if (explorer && explorer.total >= 15) {
          for (const m of explorer.moves.slice(0, 4)) if (m.freq >= 0.08 && m.total >= 10) consider(m.uci);
        }
        if (dbTree && dbTree.total >= 10) {
          for (const m of dbTree.moves.slice(0, 4)) {
            if ((m.count >= 5 && m.count / dbTree.total >= 0.08) || (m.specialistCount ?? 0) >= 2) consider(m.uci);
          }
        }
        if (leela) {
          for (const m of leela.moves.slice(0, 4)) if (m.p >= 0.12) consider(m.uci);
        }
        if (isRootLevel) {
          for (const [uci, sp] of rootSpecBonus) if (sp.weight >= 0.25) consider(uci);
        }
        if (missing.size > 0) {
          const targets = [...missing];
          const extra = await req.signals.stockfish(node.fen, targets.length, req.signal, targets).catch(() => null);
          throwIfAborted(req.signal);
          if (extra?.lines.length) {
            const mergedLines = [...stockfish.lines];
            for (const l of extra.lines) {
              if (missing.has(l.uci) && !covered.has(l.uci)) {
                covered.add(l.uci);
                mergedLines.push(l);
              }
            }
            stockfish = { lines: mergedLines };
          }
        }
      }

      const ranked = scoreCandidateMoves({
        fen: node.fen,
        elo: req.elo,
        style: req.style,
        preset,
        explorer,
        human,
        leela,
        stockfish,
        dbTree,
        specialistBonus: isRootLevel ? rootSpecBonus : undefined,
        lastOppUci,
      });
      best = ranked[0];
      if (!best) return null;
      ourDecisionCache.set(key, best);
    }

    const m = pos.parseUci(best.uci);
    if (!m) return null;
    // Recompute branch-local recapture flag without altering the transposition-consistent move choice
    const branchRecapture = Boolean(m & F_CAPTURE) && moveTo(m) === parseSqUci(lastOppUci);
    const branchObviousCap = isObviousCaptureMove(pos, m, lastOppUci);
    const chosenForBranch: ScoredCandidate = {
      ...best,
      isRecapture: branchRecapture,
      isOnlyMove: best.isOnlyMove && !branchObviousCap,
    };

    pos.makeMove(m);
    const child: TreeNode = {
      fen: pos.fen(),
      plyFromRoot: node.plyFromRoot + 1,
      reachProb: node.reachProb,
      uci: best.uci,
      san: best.san,
      isOurs: true,
      chosen: chosenForBranch,
      children: [],
      evalWhiteCp: best.evalCp !== null ? (req.side === 'white' ? best.evalCp : -best.evalCp) : null,
      sharpness: best.sharpness,
    };
    node.children.push(child);
    return child;
  };

  // Helper to get ranked opponent replies at an opponent-turn node (cached by FEN)
  const getOpponentReplies = async (node: TreeNode, isChapterSplit: boolean, maxRepliesOverride?: number): Promise<OpponentReply[]> => {
    throwIfAborted(req.signal);
    const pos = Position.fromFen(node.fen);
    if (!pos.legalMoves().length) return [];

    const cacheKey = `${fen4(node.fen)}|${isChapterSplit ? 'root' : 'sub'}|${maxRepliesOverride ?? ''}`;
    const hit = oppReplyCache.get(cacheKey);
    if (hit) return hit;

    const useExpHere = Boolean(req.signals.explorer) && node.plyFromRoot <= 14;
    const [explorer, dbTree] = await Promise.all([
      useExpHere ? req.signals.explorer!(node.fen, req.elo, req.signal).catch(() => null) : Promise.resolve(null),
      req.signals.refTree ? req.signals.refTree(node.fen, [], req.signal).catch(() => null) : Promise.resolve(null),
    ]);
    throwIfAborted(req.signal);

    const expN = explorer?.total ?? 0;
    const dbN = dbTree?.total ?? 0;
    const needMaia = Boolean(req.signals.human) && (isChapterSplit || (expN < 150 && dbN < 150));
    const human = needMaia ? await req.signals.human!(node.fen, req.elo, req.elo, req.signal).catch(() => null) : null;
    throwIfAborted(req.signal);

    if (explorer && explorer.total > 0) signalsUsedSet.add('lichess-explorer');
    if (human && human.source !== 'none' && human.moves.length > 0) signalsUsedSet.add(human.source);
    if (dbTree && dbTree.total > 0) signalsUsedSet.add('reference-db');

    const maxReplies = maxRepliesOverride ?? (isChapterSplit ? preset.maxChapters : preset.maxRepliesPerNode);
    const replies = combineOpponentDistribution(node.fen, explorer, human, dbTree, preset, { isRoot: isChapterSplit, maxReplies });
    oppReplyCache.set(cacheKey, replies);
    return replies;
  };

  /** Attach an opponent reply child node onto `parent` cleanly. */
  const attachReply = (parent: TreeNode, r: OpponentReply): TreeNode | null => {
    const pos = Position.fromFen(parent.fen);
    const m = pos.parseUci(r.uci);
    if (!m) return null;
    pos.makeMove(m);
    const child: TreeNode = {
      fen: pos.fen(),
      plyFromRoot: parent.plyFromRoot + 1,
      reachProb: parent.reachProb * r.prob,
      uci: r.uci,
      san: r.san,
      isOurs: false,
      replyMeta: r,
      children: [],
    };
    parent.children.push(child);
    return child;
  };

  // 2. Root setup + per-chapter independent deep expansion
  let totalExpandedOur = 0;
  let totalTargetOur = req.maxPositions ?? preset.maxPositions;
  const emitProgress = (stage: 'specialists' | 'building' | 'formatting' | 'done', currentLine?: string) => {
    req.onProgress?.({ done: totalExpandedOur, total: Math.max(totalExpandedOur, totalTargetOur), stage, currentLine });
  };
  emitProgress('building', req.openingName);

  let chapterParent = rootNode;
  if (rootPos.turn === ourColor) {
    const first = await chooseOurMove(rootNode, true);
    totalExpandedOur++;
    emitProgress('building', first?.san);
    if (first) chapterParent = first;
  }

  const rootReplySpecs = await getOpponentReplies(chapterParent, true, preset.maxChapters);
  const rootReplies: TreeNode[] = [];
  for (const r of rootReplySpecs) {
    const node = attachReply(chapterParent, r);
    if (node) rootReplies.push(node);
  }

  const chapterCount = Math.max(1, rootReplies.length);
  const perChapterBudget = req.maxPositions
    ? Math.max(5, Math.floor((req.maxPositions - totalExpandedOur) / chapterCount))
    : preset.positionsPerChapter;
  totalTargetOur = totalExpandedOur + perChapterBudget * chapterCount;

  interface SidelineSeed {
    parentOur: TreeNode;
    reply: OpponentReply;
    preview: string;
    priority: number;
  }

  /** Helper: tag opponent mistake + practical trap after answering `oppNode`. */
  const evaluateMistakeAndTrap = (oppNode: TreeNode, ourChild: TreeNode, parentOur?: TreeNode): void => {
    const prevOurCp = parentOur?.chosen?.evalCp ?? 0;
    const nowOurCp = ourChild.chosen?.evalCp ?? null;
    if (nowOurCp !== null) {
      const gain = nowOurCp - prevOurCp;
      if (nowOurCp >= 135 && gain >= 95) oppNode.oppMistake = 'mistake';
      else if (nowOurCp >= 80 && gain >= 65) oppNode.oppMistake = 'dubious';
    }
    if (
      parentOur?.chosen &&
      !parentOur.chosen.trap &&
      oppNode.oppMistake === 'mistake' &&
      oppNode.replyMeta &&
      oppNode.replyMeta.prob >= 0.2 &&
      oppNode.uci &&
      oppNode.san &&
      nowOurCp !== null
    ) {
      parentOur.chosen.trap = {
        replySan: oppNode.san,
        replyUci: oppNode.uci,
        replyProb: oppNode.replyMeta.prob,
        punishCp: nowOurCp,
      };
    }
  };

  /**
   * Expand a tactical punishment refutation for 2-4 plies until the position settles so the concrete gain is clear.
   */
  const finishPunishmentQuiescence = async (
    firstOur: TreeNode,
    budgetState: { used: number; limit: number },
    label: string,
  ): Promise<void> => {
    const minStopPly = firstOur.plyFromRoot + 2; // at least 1 opponent defense + 1 our follow-up
    const hardStopPly = firstOur.plyFromRoot + 4; // up to 2 full moves if still mid-capture/check
    let curOur = firstOur;
    let preview = label;
    let emergencyExtra = 0;

    while (curOur.plyFromRoot < hardStopPly) {
      if (curOur.plyFromRoot >= minStopPly && !isPositionUnsettled(curOur.fen, curOur.uci)) break;
      if (budgetState.used >= budgetState.limit) {
        if (!isPositionUnsettled(curOur.fen, curOur.uci) || emergencyExtra >= 2) break;
        emergencyExtra++;
      }
      throwIfAborted(req.signal);
      const replies = await getOpponentReplies(curOur, false, 1);
      if (!replies.length) break;
      const oppDef = attachReply(curOur, replies[0]);
      if (!oppDef) break;
      const followOur = await chooseOurMove(oppDef, false, oppDef.uci);
      budgetState.used++;
      totalExpandedOur++;
      preview = `${preview} ${oppDef.san ?? ''} ${followOur?.san ?? ''}`.trim();
      emitProgress('building', preview);
      if (!followOur) break;
      curOur = followOur;
    }
  };

  /**
   * Expand a single spine down to `targetMaxPly`, with:
   * - 2-4 ply punishment quiescence on opponent mistakes (never abrupt mid-tactic break),
   * - quiescence extension (+4 plies max) when a normal line ends mid-tactic,
   * - automatic demotion of low-Elo top-frequency opponent blunders to punishment sidelines so the sound move stays mainline.
   */
  const expandSpine = async (
    startOppNode: TreeNode,
    parentOurStart: TreeNode | undefined,
    targetMaxPly: number,
    budgetState: { used: number; limit: number },
    collectSidelines: SidelineSeed[] | null,
    lineLabel: string,
    precomputedFirstOur?: TreeNode | null,
  ): Promise<TreeNode | null> => {
    let curOpp: TreeNode | null = startOppNode;
    let prevOur: TreeNode | undefined = parentOurStart;
    let nextPrecomputed: TreeNode | null | undefined = precomputedFirstOur;
    let lastOur: TreeNode | null = null;
    let preview = lineLabel;
    const hardQuiescePly = targetMaxPly + 6;
    let emergencyQuiesce = 0;

    while (curOpp && (budgetState.used < budgetState.limit || emergencyQuiesce < 2)) {
      if (budgetState.used >= budgetState.limit) {
        const prevUnsettled = Boolean(lastOur && isPositionUnsettled(lastOur.fen, lastOur.uci));
        if (!prevUnsettled) break;
        emergencyQuiesce++;
      }
      throwIfAborted(req.signal);
      let ourChild: TreeNode | null;
      if (nextPrecomputed) {
        ourChild = nextPrecomputed;
        nextPrecomputed = undefined;
      } else {
        ourChild = await chooseOurMove(curOpp, curOpp.plyFromRoot <= 2, curOpp.uci);
        budgetState.used++;
        totalExpandedOur++;
        preview = `${preview} ${ourChild?.san ?? ''}`.trim();
        emitProgress('building', preview);
      }
      if (!ourChild) break;
      lastOur = ourChild;

      if (!curOpp.oppMistake) {
        evaluateMistakeAndTrap(curOpp, ourChild, prevOur);
      }
      if (curOpp.oppMistake === 'mistake') {
        await finishPunishmentQuiescence(ourChild, budgetState, preview);
        break;
      }

      // Check whether to stop or extend (including quiescence if position is mid-tactic or leaves a hanging capture!)
      const reachedTarget = ourChild.plyFromRoot >= targetMaxPly;
      const unsettledNow = ourChild.plyFromRoot < hardQuiescePly && isPositionUnsettled(ourChild.fen, ourChild.uci);
      if (reachedTarget && !unsettledNow) break;
      if (budgetState.used >= budgetState.limit && (!unsettledNow || emergencyQuiesce >= 2)) break;

      const wantBranches = collectSidelines !== null && !reachedTarget ? preset.maxRepliesPerNode : 1;
      const replies = await getOpponentReplies(ourChild, false, wantBranches);
      if (!replies.length) break;

      // Demote low-Elo top-frequency opponent blunders to punishment sidelines so the sound move remains mainline!
      if (collectSidelines && !reachedTarget && replies.length > 1) {
        const blunderNodes: TreeNode[] = [];
        let mainOpp: TreeNode | null = null;
        let mainOur: TreeNode | null = null;
        let mainIdx = -1;

        for (let ri = 0; ri < replies.length; ri++) {
          if (budgetState.used >= budgetState.limit) break;
          const candOpp = attachReply(ourChild, replies[ri]);
          if (!candOpp) continue;
          const candOur = await chooseOurMove(candOpp, candOpp.plyFromRoot <= 2, candOpp.uci);
          budgetState.used++;
          totalExpandedOur++;
          emitProgress('building', `${preview} ${candOpp.san ?? ''} ${candOur?.san ?? ''}`.trim());
          if (!candOur) continue;
          evaluateMistakeAndTrap(candOpp, candOur, ourChild);

          if (candOpp.oppMistake === 'mistake' && ri < replies.length - 1) {
            // Complete crisp 2-4 ply refutation for this blunder, then keep scanning for the sound mainline!
            await finishPunishmentQuiescence(candOur, budgetState, `${preview} ${candOpp.san ?? ''} ${candOur.san ?? ''}`.trim());
            blunderNodes.push(candOpp);
            continue;
          }
          mainOpp = candOpp;
          mainOur = candOur;
          mainIdx = ri;
          break;
        }

        if (!mainOpp) {
          if (blunderNodes.length > 0) {
            // Every tested reply was a blunder; keep the most frequent one cleanly
            ourChild.children = blunderNodes;
          }
          break;
        }

        // Place sound mainline FIRST (index 0), followed immediately by any demoted blunder punishments
        ourChild.children = [mainOpp, ...blunderNodes];

        // Queue remaining untested sound replies as regular multi-move sidelines
        for (let ri = mainIdx + 1; ri < replies.length; ri++) {
          collectSidelines.push({
            parentOur: ourChild,
            reply: replies[ri],
            preview: `${preview} ${replies[ri].san}`.trim(),
            priority: ourChild.reachProb * replies[ri].prob,
          });
        }

        prevOur = ourChild;
        curOpp = mainOpp;
        nextPrecomputed = mainOur;
        preview = `${preview} ${mainOpp.san ?? ''} ${mainOur?.san ?? ''}`.trim();
        continue;
      }

      // Single-branch continuation (sideline or quiescence tail)
      const nextOpp = attachReply(ourChild, replies[0]);
      if (!nextOpp) break;

      prevOur = ourChild;
      curOpp = nextOpp;
      preview = `${preview} ${nextOpp.san ?? ''}`.trim();
    }

    return lastOur;
  };

  // Expand each chapter independently with its own guaranteed depth & sideline budget
  for (const repNode of rootReplies) {
    throwIfAborted(req.signal);
    const budgetState = { used: 0, limit: perChapterBudget };
    const sidelines: SidelineSeed[] = [];

    // Pass A: Full-depth chapter main line + quiescence + blunder demotion
    await expandSpine(
      repNode,
      chapterParent !== rootNode ? chapterParent : undefined,
      maxPlyFromRoot,
      budgetState,
      sidelines,
      repNode.san ?? '',
    );

    // Pass B: Expand highest-priority sub-variations, guaranteeing multi-move depth for each opened sideline
    sidelines.sort((a, b) => b.priority - a.priority);
    const minNeededForSideline = Math.max(2, Math.floor(preset.minSidelinePlies / 2));

    for (const seed of sidelines) {
      throwIfAborted(req.signal);
      const remaining = budgetState.limit - budgetState.used;
      if (remaining < minNeededForSideline) break;
      const sideTargetPly = Math.min(maxPlyFromRoot, seed.parentOur.plyFromRoot + preset.minSidelinePlies);
      const sideOpp = attachReply(seed.parentOur, seed.reply);
      if (!sideOpp) continue;

      const nestedSeeds: SidelineSeed[] | null = req.elo >= 1800 && remaining >= minNeededForSideline * 3 ? [] : null;
      await expandSpine(sideOpp, seed.parentOur, sideTargetPly, budgetState, nestedSeeds, seed.preview);
      if (nestedSeeds?.length && budgetState.limit - budgetState.used >= minNeededForSideline) {
        nestedSeeds.sort((a, b) => b.priority - a.priority);
        const topNested = nestedSeeds[0];
        const nestedOpp = attachReply(topNested.parentOur, topNested.reply);
        if (nestedOpp) {
          const nestedTarget = Math.min(maxPlyFromRoot, topNested.parentOur.plyFromRoot + Math.max(4, preset.minSidelinePlies - 2));
          await expandSpine(nestedOpp, topNested.parentOur, nestedTarget, budgetState, null, topNested.preview);
        }
      }
    }
  }

  emitProgress('formatting');

  for (const repNode of rootReplies) pruneUnansweredOpponentLeaves(repNode, true);

  // Order sound main chapters ahead of blunder chapters (preserving empirical frequency within each group)
  const orderedRootReplies = [
    ...rootReplies.filter((r) => r.oppMistake !== 'mistake'),
    ...rootReplies.filter((r) => r.oppMistake === 'mistake'),
  ];

  // 3. Build 1 clean PGN chapter per root opponent reply (zero template prose!)
  const chapters: RepertoireChapter[] = [];
  const eco = req.eco || '';
  const title = `${req.openingName} (${req.elo} Elo · ${styleLabel(req.style, lang)})`;

  let totalAuditStripped = 0;
  const chapterRoots = orderedRootReplies.length ? orderedRootReplies : [rootNode];
  for (let idx = 0; idx < chapterRoots.length; idx++) {
    const repNode = chapterRoots[idx];
    if (repNode !== rootNode && !repNode.children.length) continue;
    const useStandardStart = rootMovesSan.length > 0 || rootFen === START_FEN;
    const game = new Game(useStandardStart ? START_FEN : rootFen);
    const replyLabel = repNode.san ? repNode.san : req.openingName;

    game.headers.Event = title;
    game.headers.Site = 'Ruru Chess Repertoire';
    game.headers.Round = String(chapters.length + 1);
    if (req.side === 'white') {
      game.headers.White = req.openingName;
      game.headers.Black = `vs ${replyLabel}`;
    } else {
      game.headers.White = `vs ${replyLabel}`;
      game.headers.Black = req.openingName;
    }
    if (eco) game.headers.ECO = eco;
    game.headers.Result = '*';

    let cursor = game.root;
    if (useStandardStart && rootMovesSan.length) {
      const p = Position.fromFen(START_FEN);
      for (const s of rootMovesSan) {
        const m = p.parseSan(s);
        if (!m) break;
        cursor = game.addMove(cursor, m, p);
        p.makeMove(m);
      }
    }

    const chStats = { lines: 0, positions: 1, maxFullMove: Math.ceil(cursor.ply / 2), auditStripped: 0 };
    let lastOnlyMovePly = -99;

    if (chapterParent !== rootNode && chapterParent.uci) {
      const p = cursor.position();
      const parentFen = cursor.fen;
      const m = p.parseUci(chapterParent.uci);
      if (m) {
        cursor = game.addMove(cursor, m, p);
        if (chapterParent.chosen) {
          const ann = annotateOurMoveClean(chapterParent, req.side, false, false, cursor.ply, lastOnlyMovePly);
          if (ann.emittedOnlyMove) lastOnlyMovePly = cursor.ply;
          applyVerifiedAnnotation(cursor, parentFen, chapterParent.uci, undefined, ann.nags, ann.shapes, chStats);
        }
      }
    }

    if (repNode !== rootNode && repNode.uci) {
      const p = cursor.position();
      const parentFen = cursor.fen;
      const m = p.parseUci(repNode.uci);
      if (m) {
        cursor = game.addMove(cursor, m, p);
        const oppNags: number[] = [];
        if (repNode.oppMistake === 'mistake') oppNags.push(2);
        else if (repNode.oppMistake === 'dubious') oppNags.push(6);
        applyVerifiedAnnotation(cursor, parentFen, repNode.uci, chapterParent.uci, oppNags, [], chStats);
      }
    }

    chStats.maxFullMove = Math.max(chStats.maxFullMove, Math.ceil(cursor.ply / 2));
    populateGameTree(game, cursor, repNode, req.side, lastOnlyMovePly, chStats);
    totalAuditStripped += chStats.auditStripped;

    const pgn = writeGame(game, { maxLine: 90 }).trim();
    const freqPct = repNode.replyMeta ? Math.round(repNode.replyMeta.prob * 100) : 0;
    chapters.push({
      index: chapters.length + 1,
      title: `${chapters.length + 1}. ${replyLabel}${freqPct > 0 ? ` (${freqPct}%)` : ''}`,
      replySan: repNode.san ?? '',
      replyFreq: repNode.replyMeta?.prob ?? 0,
      lineCount: Math.max(1, chStats.lines),
      positionCount: chStats.positions,
      maxFullMove: chStats.maxFullMove,
      pgn,
    });
  }

  emitProgress('done');

  const pgns = chapters.map((c) => c.pgn);
  const totalLines = chapters.reduce((s, c) => s + c.lineCount, 0);
  const totalPositions = chapters.reduce((s, c) => s + c.positionCount, 0);
  const maxFullMove = chapters.reduce((m, c) => Math.max(m, c.maxFullMove), 0);

  return {
    title,
    eco,
    side: req.side,
    elo: req.elo,
    style: req.style,
    rootFen,
    rootMovesSan,
    chapters,
    pgns,
    combinedPgn: pgns.join('\n\n') + '\n',
    specialists,
    stats: {
      chapters: chapters.length,
      positions: totalPositions,
      totalLines,
      maxFullMove,
      signalsUsed: [...signalsUsedSet],
      specialistsUsed: selectedNames.slice(0, 5),
      auditStripped: totalAuditStripped,
    },
  };
}
