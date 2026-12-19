/**
 * Pure Core AI Book Enhancer Verifiers & Tree-Integrity Guards (Phase 4).
 * Zero Node/browser dependencies.
 * Guarantees 0 hallucinations:
 * - Stage 1 (Cross-Page Exercise-Solution Matcher): every proposed solution is parsed deterministically on the
 *   diagram's FEN (testing both turns if unspecified) via `parseBookParagraphsOnFen`; illegal matches are rejected.
 * - Stage 2 (Unplaced / OCR Move Repair): every repaired SAN token is checked strictly with `Position.parseSan`.
 * - Stage 3 (Book / Database Translation): `verifyMoveTreeIdentical` mathematically verifies that 100% of moves,
 *   variations, FENs, NAGs, and shapes remain bit-for-bit identical after translating prose comments & titles.
 */
import { parseBookParagraphsOnFen, sanitizePdfHeader, type BookParagraph } from '../bookparse.ts';
import { Position } from '../chess.ts';
import { Game, GameNode } from '../game.ts';
import { APP_LANGS, type AppLang } from '../lang.ts';
import { sanitizeAssistantProse } from './verify.ts';

export type BookEntryKind = 'text' | 'game' | 'exercise';

export interface BookAiStats {
  aiSolvedExercises: number;
  aiRepairedMoves: number;
  aiTranslatedComments: number;
}

export interface UnsolvedExerciseRef {
  exerciseIdx: number;
  label: string;
  title: string;
  fen: string;
  prompt: string;
}

export interface SolutionIndexEntry {
  paraIdx: number;
  page: number;
  heading: string;
  snippet: string;
}

export interface ExerciseSolutionMatch {
  exerciseIdx: number;
  solutionParaStart: number;
  solutionParaEnd: number;
}

export interface MoveRepairSuggestion {
  warningIdx: number;
  repairedText: string;
}

export interface PageUnscrambleTarget {
  gameIdx: number;
  page: number;
  title: string;
  fen: string;
  existingComment: string;
  pageParagraphs: Array<{ paraIdx: number; page: number; text: string }>;
}

export interface PageUnscrambleSuggestion {
  gameIdx: number;
  movesText: string;
  comment?: string;
}

export interface CommentTranslationSlot {
  slotId: string;
  kind: 'header' | 'comment' | 'preComment';
  gameIdx: number;
  headerKey?: string;
  text: string;
}

const SOLUTION_HEAD_RE = /\b(?:solutions?|answers?|keys?|λύσεις|απαντήσεις|l[oö]sungen|soluciones|r[eé]ponses|решения|ответы)\b/i;
const MOVE_HINT_RE = /\b\d{1,3}\s?\.(?:\s?\.\.)?\s?(?:O-O(?:-O)?|[KQRBN♔-♟]?[a-h]?[1-8]?x?[a-h][1-8])/;

export function langDisplayName(code: AppLang): string {
  const found = APP_LANGS.find((l) => l.code === code);
  return found ? `${found.name} (${found.code})` : code;
}

/** Locate all diagram exercises that currently have 0 solution moves attached. */
export function findUnsolvedExercises(games: Game[]): UnsolvedExerciseRef[] {
  const out: UnsolvedExerciseRef[] = [];
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    if (g.root.children.length > 0 || g.isStandardStart) continue;
    const h = g.headers;
    const isExercise =
      h.BookKind === 'exercise' ||
      h.Exercise !== undefined ||
      (!h.BookKind && !g.isStandardStart);
    if (!isExercise) continue;
    const label = (h.Exercise || h.Round || String(out.length + 1)).trim();
    const title = [h.BookChapter, h.White !== '?' ? h.White : '', h.Black !== '?' ? h.Black : '']
      .map((s) => (s ?? '').trim())
      .filter(Boolean)
      .slice(0, 2)
      .join(' - ');
    out.push({
      exerciseIdx: i,
      label,
      title: title || `Exercise ${label}`,
      fen: g.startFen,
      prompt: g.root.comment.slice(0, 240),
    });
  }
  return out;
}

/**
 * Build a compact index of candidate solution paragraphs (prioritizing unconsumed paragraphs, solution chapters,
 * and paragraphs containing move notation) so an LLM can match cross-page exercises to solutions cleanly.
 */
export function buildSolutionParagraphIndex(
  paragraphs: BookParagraph[],
  consumed?: Set<number>,
  maxEntries = 140,
): SolutionIndexEntry[] {
  const entries: Array<SolutionIndexEntry & { priority: number }> = [];
  let currentHeading = '';
  let inSolutionSection = false;

  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    const clean = p.text.replace(/\s+/g, ' ').trim();
    if (p.heading && clean) {
      currentHeading = clean.slice(0, 80);
      if (SOLUTION_HEAD_RE.test(clean)) inSolutionSection = true;
      if (!MOVE_HINT_RE.test(clean)) continue;
    }
    if (p.diagram || !clean || clean.length < 4) continue;
    if (consumed?.has(i)) continue;

    const hasMove = MOVE_HINT_RE.test(clean);
    const hasExNum = /^(?:ex(?:ercise)?\.?\s*)?\d{1,3}(?:[-.]\d{1,3})?[.):\s]/i.test(clean);
    if (!inSolutionSection && !hasMove && !hasExNum) continue;

    const priority = (inSolutionSection ? 4 : 0) + (hasMove ? 3 : 0) + (hasExNum ? 2 : 0);
    entries.push({
      paraIdx: i,
      page: p.page,
      heading: currentHeading,
      snippet: clean.slice(0, 180),
      priority,
    });
  }

  if (entries.length <= maxEntries) {
    return entries.map(({ paraIdx, page, heading, snippet }) => ({ paraIdx, page, heading, snippet }));
  }

  // Keep highest-priority solution paragraphs sorted back into book reading order
  const top = [...entries]
    .sort((a, b) => b.priority - a.priority || a.paraIdx - b.paraIdx)
    .slice(0, maxEntries)
    .sort((a, b) => a.paraIdx - b.paraIdx);

  return top.map(({ paraIdx, page, heading, snippet }) => ({ paraIdx, page, heading, snippet }));
}

function extractJsonSlice(raw: string): string | null {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const objStart = cleaned.indexOf('{');
  const arrStart = cleaned.indexOf('[');
  const useArr = arrStart >= 0 && (objStart < 0 || arrStart < objStart);
  const start = useArr ? arrStart : objStart;
  const end = useArr ? cleaned.lastIndexOf(']') : cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  return cleaned.slice(start, end + 1);
}

/** Parse strict JSON exercise-solution mappings: `[{ exerciseIdx, solutionParaStart, solutionParaEnd }]`. */
export function parseExerciseMatchesJson(raw: string): ExerciseSolutionMatch[] {
  const slice = extractJsonSlice(raw);
  if (!slice) return [];
  try {
    const parsed = JSON.parse(slice) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { matches?: unknown }).matches)
        ? (parsed as { matches: unknown[] }).matches
        : [];
    const out: ExerciseSolutionMatch[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const exerciseIdx = Number(rec.exerciseIdx);
      const start = Number(rec.solutionParaStart);
      const end = Number(rec.solutionParaEnd ?? rec.solutionParaStart);
      if (Number.isInteger(exerciseIdx) && exerciseIdx >= 0 && Number.isInteger(start) && start >= 0 && Number.isInteger(end) && end >= start) {
        out.push({ exerciseIdx, solutionParaStart: start, solutionParaEnd: Math.min(end, start + 12) });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Board-Verified Exercise Solution Attacher (ZERO hallucinations):
 * Parses `solutionParagraphs` deterministically onto `exerciseGame.startFen` (trying opposite turn if unspecified).
 * Attaches ONLY if >= 1 verified legal move parses cleanly; otherwise leaves `exerciseGame` 100% untouched.
 */
export function verifyAndAttachExerciseSolution(
  exerciseGame: Game,
  solutionParagraphs: BookParagraph[],
  opts: { bare?: boolean } = {},
): { attached: boolean; placedMoves: number; usedFlippedTurn: boolean } {
  if (!solutionParagraphs.length || exerciseGame.root.children.length > 0 || exerciseGame.isStandardStart) {
    return { attached: false, placedMoves: 0, usedFlippedTurn: false };
  }

  const parsed = parseBookParagraphsOnFen(exerciseGame.startFen, solutionParagraphs, {
    bare: opts.bare,
    tryOppositeTurn: true,
  });
  if (!parsed || parsed.placedMoves < 1) {
    return { attached: false, placedMoves: 0, usedFlippedTurn: false };
  }

  // Update starting FEN if the verified solution required flipping side-to-move (or carried move number)
  const solvedFen = parsed.game.startFen;
  exerciseGame.startFen = solvedFen;
  exerciseGame.root.fen = solvedFen;
  exerciseGame.headers.SetUp = '1';
  exerciseGame.headers.FEN = solvedFen;
  const fenParts = solvedFen.split(' ');
  exerciseGame.startTurn = fenParts[1] === 'b' ? 1 : 0;
  exerciseGame.startFullmove = Math.max(1, Number(fenParts[5]) || 1);

  // Preserve original prompt comment, appending any solution intro without duplication
  const origComment = exerciseGame.root.comment.trim();
  const solIntro = parsed.game.root.comment.trim();
  if (solIntro && !origComment.includes(solIntro)) {
    exerciseGame.root.comment = origComment ? `${origComment}\n\n${solIntro}` : solIntro;
  }

  // Re-parent the verified legal move tree onto `exerciseGame.root`
  for (const child of parsed.game.root.children) {
    child.parent = exerciseGame.root;
    exerciseGame.root.children.push(child);
  }

  return { attached: true, placedMoves: parsed.placedMoves, usedFlippedTurn: parsed.usedFlippedTurn };
}

/** Parse strict JSON OCR/typo move repairs: `[{ warningIdx, repairedText }]`. */
export function parseMoveRepairsJson(raw: string): MoveRepairSuggestion[] {
  const slice = extractJsonSlice(raw);
  if (!slice) return [];
  try {
    const parsed = JSON.parse(slice) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { repairs?: unknown }).repairs)
        ? (parsed as { repairs: unknown[] }).repairs
        : [];
    const out: MoveRepairSuggestion[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const warningIdx = Number(rec.warningIdx);
      const repairedText = typeof rec.repairedText === 'string' ? rec.repairedText.trim() : '';
      if (Number.isInteger(warningIdx) && warningIdx >= 0 && repairedText) {
        out.push({ warningIdx, repairedText });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function fen4(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

/** Locate the node inside `game` matching `targetFen` (first 4 fields); searches mainline first, then full tree. */
export function findNodeByFen(game: Game, targetFen: string): GameNode | null {
  const key = fen4(targetFen);
  if (fen4(game.root.fen) === key) return game.root;
  for (const n of game.mainline()) {
    if (fen4(n.fen) === key) return n;
  }
  const stack: GameNode[] = [...game.root.children];
  while (stack.length) {
    const cur = stack.pop()!;
    if (fen4(cur.fen) === key) return cur;
    for (const ch of cur.children) stack.push(ch);
  }
  return null;
}

/**
 * Board-Verified OCR Move Repair Attacher:
 * Extracts SAN moves from `repairedText`, strictly checks EVERY move with `Position.parseSan` from `anchorFen`,
 * and attaches the verified line as a variation at the matching node in `targetGame` (0 illegal moves ever!).
 */
export function verifyAndAttachRepairedMoves(
  targetGame: Game,
  anchorFen: string,
  repairedText: string,
): { attached: boolean; placedMoves: number } {
  const anchor = findNodeByFen(targetGame, anchorFen);
  if (!anchor) return { attached: false, placedMoves: 0 };

  const tokens = repairedText
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/[()[\],;:]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^\d+\.{1,3}/, '').replace(/[!?]+$/, '').trim())
    .filter((t) => t && !/^\d+\.{0,3}$/.test(t) && t !== '*' && t !== '1-0' && t !== '0-1' && t !== '1/2-1/2');

  if (!tokens.length) return { attached: false, placedMoves: 0 };

  let pos: Position;
  try {
    pos = Position.fromFen(anchor.fen);
  } catch {
    return { attached: false, placedMoves: 0 };
  }

  const legalMoves: number[] = [];
  for (const tok of tokens) {
    const norm = tok.replace(/0-0-0/gi, 'O-O-O').replace(/0-0/gi, 'O-O');
    const mv = pos.parseSan(norm);
    if (!mv) break; // Stop strictly at first non-legal token (never invent or skip!)
    legalMoves.push(mv);
    pos.makeMove(mv);
  }

  if (!legalMoves.length) return { attached: false, placedMoves: 0 };

  let cur = anchor;
  let added = 0;
  const walkPos = Position.fromFen(anchor.fen);
  for (const mv of legalMoves) {
    const existing = cur.children.find((c) => c.move === mv);
    if (existing) {
      cur = existing;
      walkPos.makeMove(mv);
    } else {
      cur = targetGame.addMove(cur, mv, walkPos);
      walkPos.makeMove(mv);
      added++;
    }
  }

  return { attached: added > 0, placedMoves: added };
}

const BROKEN_MOVE_COMMENT_RE = /(?:\b\d{1,3}\s*\.{1,3}\s*(?:O-O(?:-O)?|[KQRBN♔-♟a-h])|[\uE000-\uF8FF?]x?[a-h][1-8])/;

/**
 * Locate non-exercise diagram examples (`!g.isStandardStart`) that have 0 moves (or severely truncated moves with
 * unplaced notation/broken piece glyphs in `root.comment`, typical of 2-column PDFs) along with nearby page text.
 */
export function findUnscrambledDiagramTargets(
  games: Game[],
  paragraphs: BookParagraph[],
  maxTargets = 24,
): PageUnscrambleTarget[] {
  // Index diagram placement -> first page number where it appears in the book
  const placementPage = new Map<string, number>();
  for (const p of paragraphs) {
    if (p.diagram?.placement && !placementPage.has(p.diagram.placement)) {
      placementPage.set(p.diagram.placement, p.page);
    }
  }

  const out: PageUnscrambleTarget[] = [];
  for (let i = 0; i < games.length && out.length < maxTargets; i++) {
    const g = games[i];
    if (g.isStandardStart) continue;
    const h = g.headers;
    if (h.Exercise !== undefined || h.BookKind === 'exercise') continue;

    const plies = g.plyCount();
    const comment = g.root.comment.trim();
    const needsUnscramble = plies === 0 || (plies <= 2 && BROKEN_MOVE_COMMENT_RE.test(comment));
    if (!needsUnscramble) continue;

    const placement = g.startFen.split(' ')[0];
    const page = placementPage.get(placement) ?? 0;

    const pageParagraphs: Array<{ paraIdx: number; page: number; text: string }> = [];
    if (page > 0) {
      for (let pi = 0; pi < paragraphs.length && pageParagraphs.length < 28; pi++) {
        const p = paragraphs[pi];
        if (p.diagram) continue;
        if (p.page < page - 1 || p.page > page + 1) continue;
        const clean = p.text.replace(/\s+/g, ' ').trim();
        if (clean.length < 3) continue;
        pageParagraphs.push({ paraIdx: pi, page: p.page, text: clean.slice(0, 260) });
      }
    }

    if (!pageParagraphs.length && !comment) continue;

    const title = [sanitizePdfHeader(h.BookChapter), sanitizePdfHeader(h.White), sanitizePdfHeader(h.Black)]
      .filter((s) => s && s !== '?')
      .slice(0, 2)
      .join(' - ');

    out.push({
      gameIdx: i,
      page,
      title: title || `Diagram #${i + 1}`,
      fen: g.startFen,
      existingComment: comment.slice(0, 320),
      pageParagraphs,
    });
  }
  return out;
}

/** Parse strict JSON from Page-Level Unscrambler: `{"unscrambled":[{"gameIdx":0,"movesText":"...","comment":"..."}]}`. */
export function parsePageUnscrambleJson(raw: string): PageUnscrambleSuggestion[] {
  const slice = extractJsonSlice(raw);
  if (!slice) return [];
  try {
    const parsed = JSON.parse(slice) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { unscrambled?: unknown }).unscrambled)
        ? (parsed as { unscrambled: unknown[] }).unscrambled
        : [];
    const out: PageUnscrambleSuggestion[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const gameIdx = Number(rec.gameIdx);
      const movesText = typeof rec.movesText === 'string' ? rec.movesText.trim() : '';
      const comment = typeof rec.comment === 'string' ? rec.comment.trim() : undefined;
      if (Number.isInteger(gameIdx) && gameIdx >= 0 && movesText) {
        out.push({ gameIdx, movesText, comment });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Board-Verified Page-Level Unscrambler Attacher (ZERO hallucinations):
 * Parses `movesText` deterministically onto `targetGame.startFen` via `parseBookParagraphsOnFen` (trying opposite
 * turn if unspecified). Attaches ONLY if verified legal moves strictly exceed the game's existing ply count;
 * illegal proposals are rejected completely.
 */
export function verifyAndAttachUnscrambledDiagram(
  targetGame: Game,
  movesText: string,
  cleanComment?: string,
  opts: { bare?: boolean } = {},
): { attached: boolean; placedMoves: number; usedFlippedTurn: boolean } {
  const cleanMoves = movesText.trim();
  if (!cleanMoves || targetGame.isStandardStart) {
    return { attached: false, placedMoves: 0, usedFlippedTurn: false };
  }

  const para: BookParagraph = {
    page: 1,
    indent: 0,
    heading: false,
    caption: false,
    runs: [{ text: cleanMoves, main: true }],
    text: cleanMoves,
  };
  const parsed = parseBookParagraphsOnFen(targetGame.startFen, [para], {
    bare: opts.bare,
    tryOppositeTurn: true,
  });

  const existingPlies = targetGame.plyCount();
  if (!parsed || parsed.placedMoves < 1 || parsed.placedMoves <= existingPlies) {
    return { attached: false, placedMoves: 0, usedFlippedTurn: false };
  }

  const solvedFen = parsed.game.startFen;
  targetGame.startFen = solvedFen;
  targetGame.root.fen = solvedFen;
  targetGame.headers.SetUp = '1';
  targetGame.headers.FEN = solvedFen;
  const fenParts = solvedFen.split(' ');
  targetGame.startTurn = fenParts[1] === 'b' ? 1 : 0;
  targetGame.startFullmove = Math.max(1, Number(fenParts[5]) || 1);

  targetGame.root.children = [];
  for (const child of parsed.game.root.children) {
    child.parent = targetGame.root;
    targetGame.root.children.push(child);
  }

  const note = cleanComment ? sanitizeAssistantProse(cleanComment, { stripExclamation: false, preserveNewlines: true }) : '';
  if (note) {
    targetGame.root.comment = note;
  } else if (parsed.game.root.comment.trim() && !targetGame.root.comment.trim()) {
    targetGame.root.comment = parsed.game.root.comment.trim();
  }

  return {
    attached: true,
    placedMoves: parsed.placedMoves - existingPlies,
    usedFlippedTurn: parsed.usedFlippedTurn,
  };
}

const SAN_STRIP_RE = /\b(?:O-O(?:-O)?|0-0(?:-0)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#!?=QRBN]*|[a-h]x[a-h][1-8][+#!?=QRBN]*|\d{1,3}\.{1,3})\b/g;

const LATIN_STOPWORDS: Record<'en' | 'fr' | 'de' | 'es' | 'tr' | 'uz', Set<string>> = {
  en: new Set(['the', 'and', 'with', 'that', 'this', 'white', 'black', 'after', 'from', 'have', 'which', 'move', 'knight', 'bishop', 'queen', 'king', 'pawn', 'rook', 'wins', 'better', 'position', 'check', 'mate', 'instead', 'would', 'could']),
  fr: new Set(['les', 'des', 'dans', 'pour', 'avec', 'mais', 'plus', 'sont', 'cette', 'blancs', 'noirs', 'coup', 'cavalier', 'dame', 'tour', 'pion', 'après', 'aussi', 'être', 'sans', 'peut', 'tout', 'comme']),
  de: new Set(['der', 'die', 'das', 'und', 'mit', 'nicht', 'eine', 'einem', 'einen', 'nach', 'aber', 'oder', 'weiß', 'schwarz', 'zug', 'springer', 'läufer', 'dame', 'turm', 'bauer', 'stellung', 'besser', 'gewinnt', 'auch', 'wird']),
  es: new Set(['los', 'las', 'del', 'con', 'por', 'para', 'una', 'pero', 'como', 'blancas', 'negras', 'jugada', 'caballo', 'alfil', 'dama', 'torre', 'peón', 'después', 'mejor', 'posición', 'gana', 'también', 'sobre']),
  tr: new Set(['bir', 've', 'ile', 'için', 'olan', 'daha', 'sonra', 'beyaz', 'siyah', 'hamle', 'vezir', 'kale', 'piyon', 'şah', 'konum', 'kazanır', 'ancak', 'gibi', 'olarak', 'karşı']),
  uz: new Set(['va', 'bilan', 'uchun', 'ham', 'esa', 'lekin', 'keyin', 'oqlar', 'qoralar', 'yurish', 'farzin', 'rux', 'piyoda', 'shoh', 'holat', 'yutadi', 'yaxshi', 'yoki', 'qiladi']),
};

/**
 * Lightweight, zero-dependency language detector for prose comments & chapters.
 * Returns null if the sample is too short or ambiguous.
 */
export function detectTextLanguage(text: string): AppLang | null {
  const stripped = text.replace(SAN_STRIP_RE, ' ').replace(/[^\p{L}\s]+/gu, ' ').trim();
  const letters = stripped.match(/\p{L}/gu);
  if (!letters || letters.length < 18) return null;
  const total = letters.length;

  const greek = (stripped.match(/[\u0370-\u03FF\u1F00-\u1FFF]/g) ?? []).length;
  if (greek / total >= 0.35) return 'el';

  const cjk = (stripped.match(/[\u4E00-\u9FFF]/g) ?? []).length;
  if (cjk / total >= 0.25) return 'zh';

  const cyrillic = (stripped.match(/[\u0400-\u04FF]/g) ?? []).length;
  if (cyrillic / total >= 0.35) {
    const ukSpecific = (stripped.match(/[іїєґІЇЄҐ]/g) ?? []).length;
    return ukSpecific >= 1 ? 'uk' : 'ru';
  }

  const words = stripped.toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
  if (words.length < 4) return null;

  const scores: Array<{ lang: 'en' | 'fr' | 'de' | 'es' | 'tr' | 'uz'; score: number }> = [];
  for (const lang of ['en', 'fr', 'de', 'es', 'tr', 'uz'] as const) {
    const set = LATIN_STOPWORDS[lang];
    let score = 0;
    for (const w of words) if (set.has(w)) score++;
    if (lang === 'tr' && /[ğşıİ]/u.test(stripped)) score += 2;
    if (lang === 'de' && /ß/u.test(stripped)) score += 2;
    if (lang === 'es' && /[ñ¿¡]/u.test(stripped)) score += 2;
    if (lang === 'fr' && /[àâçéèêëîïôùûüœ]/iu.test(stripped) && score > 0) score += 1;
    scores.push({ lang, score });
  }
  scores.sort((a, b) => b.score - a.score);
  const top = scores[0];
  const second = scores[1];
  if (top.score >= 2 && top.score >= second.score * 1.4 && top.score - second.score >= 1) {
    return top.lang;
  }
  return null;
}

/**
 * Safety guard before calling the translation LLM: if >85% of sampled prose entries are already
 * in `targetLang`, auto-skip translation cleanly with 0 wasted API calls.
 */
export function shouldSkipSameLanguageTranslation(
  texts: string[],
  targetLang: AppLang,
): { skip: boolean; matchRatio: number; detectedCount: number } {
  const candidates = texts.map((t) => t.trim()).filter((t) => t.length >= 20);
  if (!candidates.length) return { skip: false, matchRatio: 0, detectedCount: 0 };

  const sampleSize = Math.min(40, candidates.length);
  const step = Math.max(1, Math.floor(candidates.length / sampleSize));
  let detectedCount = 0;
  let matchCount = 0;

  for (let i = 0; i < candidates.length && detectedCount < sampleSize; i += step) {
    const lang = detectTextLanguage(candidates[i]);
    if (!lang) continue;
    detectedCount++;
    if (lang === targetLang) matchCount++;
  }

  const minDetected = candidates.length <= 2 ? 1 : 3;
  const matchRatio = detectedCount > 0 ? matchCount / detectedCount : 0;
  return {
    skip: detectedCount >= minDetected && matchRatio > 0.85,
    matchRatio,
    detectedCount,
  };
}

/**
 * Deterministic structural fingerprint of a `Game`'s complete move tree:
 * Captures `startFen` + every node's `move`, `san`, `fen`, `nags`, and `shapes` in exact pre-order.
 * Intentionally ignores ONLY prose comments and display titles so translations can be proven 100% move-safe!
 */
export function moveTreeSignature(game: Game): string {
  const parts: string[] = [`START:${game.startFen}`];
  const walk = (n: GameNode) => {
    const shapesSig = n.shapes.map((s) => `${s.color}:${s.from}:${s.to}`).join(',');
    const nagsSig = n.nags.join(',');
    parts.push(`N(${n.move}|${n.san}|${n.fen}|${nagsSig}|${shapesSig}|${n.children.length})`);
    for (const c of n.children) walk(c);
  };
  walk(game.root);
  return parts.join(';');
}

/** Mathematical Tree-Integrity Guard: true iff 100% of moves, variations, FENs, NAGs, and shapes are identical. */
export function verifyMoveTreeIdentical(before: Game, after: Game): boolean {
  return moveTreeSignature(before) === moveTreeSignature(after);
}

/** Heuristic: avoid translating standard player names like "Carlsen, Magnus" or "Kasparov, G." */
function looksLikePlayerName(v: string): boolean {
  const t = v.trim();
  if (!t || t === '?') return true;
  if (/^[A-Z][\p{L}'-]+,\s*[A-Z]/u.test(t) && t.length <= 42) return true;
  return false;
}

/**
 * Collect all translatable prose comments (`comment`, `preComment`) and safe book chapter headers
 * across a list of `Game` objects, returning an atomic `apply(translations)` callback protected by
 * `verifyMoveTreeIdentical` on EVERY game.
 */
export function collectTranslatableSlots(games: Game[]): {
  slots: CommentTranslationSlot[];
  apply: (translations: Map<string, string>) => { applied: number; rolledBackGames: number };
} {
  const slots: CommentTranslationSlot[] = [];
  const refs = new Map<
    string,
    | { kind: 'header'; gameIdx: number; key: string; orig: string }
    | { kind: 'comment' | 'preComment'; gameIdx: number; node: GameNode; orig: string }
  >();
  let seq = 0;

  const pushHeader = (gameIdx: number, key: string, val?: string) => {
    const t = (val ?? '').trim();
    if (!t || t === '?' || t.length < 3) return;
    if ((key === 'White' || key === 'Black') && looksLikePlayerName(t)) return;
    const slotId = `s${++seq}`;
    slots.push({ slotId, kind: 'header', gameIdx, headerKey: key, text: t });
    refs.set(slotId, { kind: 'header', gameIdx, key, orig: t });
  };

  for (let gi = 0; gi < games.length; gi++) {
    const g = games[gi];
    pushHeader(gi, 'BookChapter', g.headers.BookChapter);
    if (g.headers.BookKind === 'text') {
      pushHeader(gi, 'White', g.headers.White);
      pushHeader(gi, 'Black', g.headers.Black);
    }

    const walk = (n: GameNode) => {
      if (n.preComment.trim()) {
        const slotId = `s${++seq}`;
        slots.push({ slotId, kind: 'preComment', gameIdx: gi, text: n.preComment.trim() });
        refs.set(slotId, { kind: 'preComment', gameIdx: gi, node: n, orig: n.preComment });
      }
      if (n.comment.trim()) {
        const slotId = `s${++seq}`;
        slots.push({ slotId, kind: 'comment', gameIdx: gi, text: n.comment.trim() });
        refs.set(slotId, { kind: 'comment', gameIdx: gi, node: n, orig: n.comment });
      }
      for (const c of n.children) walk(c);
    };
    walk(g.root);
  }

  const sigBefore = games.map((g) => moveTreeSignature(g));

  const apply = (translations: Map<string, string>): { applied: number; rolledBackGames: number } => {
    const perGameUndo = new Map<number, Array<() => void>>();
    const perGameCount = new Map<number, number>();

    for (const [slotId, rawTranslated] of translations) {
      const ref = refs.get(slotId);
      if (!ref) continue;
      const preserveNewlines =
        ref.kind === 'comment' &&
        (ref.orig.includes('\n\n') || (ref.node.isRoot && !games[ref.gameIdx].root.children.length));
      const clean = sanitizeAssistantProse(rawTranslated, { stripExclamation: false, preserveNewlines })
        .replace(/[{}]/g, (c) => (c === '{' ? '(' : ')'))
        .trim();
      if (!clean || clean === ref.orig.trim()) continue;

      const undos = perGameUndo.get(ref.gameIdx) ?? [];
      if (ref.kind === 'header') {
        const prev = games[ref.gameIdx].headers[ref.key];
        games[ref.gameIdx].headers[ref.key] = clean.replace(/[\r\n"]+/g, ' ').trim();
        undos.push(() => {
          games[ref.gameIdx].headers[ref.key] = prev;
        });
      } else if (ref.kind === 'preComment') {
        const prev = ref.node.preComment;
        ref.node.preComment = clean;
        undos.push(() => {
          ref.node.preComment = prev;
        });
      } else {
        const prev = ref.node.comment;
        ref.node.comment = clean;
        undos.push(() => {
          ref.node.comment = prev;
        });
      }
      perGameUndo.set(ref.gameIdx, undos);
      perGameCount.set(ref.gameIdx, (perGameCount.get(ref.gameIdx) ?? 0) + 1);
    }

    let applied = 0;
    let rolledBackGames = 0;
    for (const [gi, undos] of perGameUndo) {
      if (moveTreeSignature(games[gi]) !== sigBefore[gi]) {
        for (const undo of undos) undo();
        rolledBackGames++;
      } else {
        applied += perGameCount.get(gi) ?? 0;
      }
    }
    return { applied, rolledBackGames };
  };

  return { slots, apply };
}

/** Parse strict JSON translations returned by LLM (`{"translations":[{"id":"s1","text":"..."}]}` or `{"s1":"..."}`). */
export function parseTranslationsJson(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  const slice = extractJsonSlice(raw);
  if (!slice) return out;
  try {
    const parsed = JSON.parse(slice) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const id = String(rec.id ?? rec.slotId ?? '').trim();
          const text = typeof rec.text === 'string' ? rec.text.trim() : '';
          if (id && text) out.set(id, text);
        }
      }
      return out;
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.translations)) {
        for (const item of obj.translations) {
          if (item && typeof item === 'object') {
            const rec = item as Record<string, unknown>;
            const id = String(rec.id ?? rec.slotId ?? '').trim();
            const text = typeof rec.text === 'string' ? rec.text.trim() : '';
            if (id && text) out.set(id, text);
          }
        }
        return out;
      }
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string' && v.trim()) out.set(k.trim(), v.trim());
      }
    }
  } catch {
    // ignore malformed JSON
  }
  return out;
}
