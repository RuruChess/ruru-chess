/**
 * Server-side AI Book Enhancer, Database Comment Translator, and Book Reader TOC Service (Phase 4).
 * Runs strictly AFTER deterministic offline `parseWithBoards`:
 * 1. Cross-page Exercise-Solution Matcher (board-verified via `verifyAndAttachExerciseSolution`).
 * 2. Unplaced / OCR Move Repair (board-verified via `verifyAndAttachRepairedMoves`).
 * 3. Book / Database Comment Translation (protected by mathematical `verifyMoveTreeIdentical`).
 */
import { sanitizePdfHeader, type BookParagraph, type BookWarning } from '../../core/bookparse.ts';
import {
  buildSolutionParagraphIndex,
  collectTranslatableSlots,
  findUnscrambledDiagramTargets,
  findUnsolvedExercises,
  langDisplayName,
  moveTreeSignature,
  parseExerciseMatchesJson,
  parseMoveRepairsJson,
  parsePageUnscrambleJson,
  parseTranslationsJson,
  shouldSkipSameLanguageTranslation,
  verifyAndAttachExerciseSolution,
  verifyAndAttachRepairedMoves,
  verifyAndAttachUnscrambledDiagram,
  type BookAiStats,
  type BookEntryKind,
} from '../../core/assistant/bookAi.ts';
import { Position, START_FEN } from '../../core/chess.ts';
import { decodeGame, encodeGame } from '../../core/codec.ts';
import type { Game } from '../../core/game.ts';
import type { AppLang } from '../../core/lang.ts';
import { writeGame } from '../../core/pgn.ts';
import { GF_DELETED } from '../db/store.ts';
import type { Library } from '../library.ts';
import type { AssistantConfigStore } from './config.ts';
import { callLlmProvider } from './providers.ts';

export type BookAiStage = 'exercises' | 'repairs' | 'translating';

export interface BookAiProgress {
  stage: BookAiStage;
  done: number;
  total: number;
}

export interface BookReaderTocItem {
  id: number;
  order: number;
  chapter: string;
  title: string;
  subtitle: string;
  kind: BookEntryKind;
  plies: number;
  hasFen: boolean;
  isExercise: boolean;
  solved: boolean;
  white: string;
  black: string;
  event: string;
  round: string;
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function callJsonBatch(
  configStore: AssistantConfigStore,
  systemPrompt: string,
  userPayload: string,
  opts: { maxTokens?: number; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const cfg = configStore.getResolved();
  const runOnce = async () => {
    const perTimeout = AbortSignal.timeout(opts.timeoutMs ?? 28_000);
    const sig = opts.signal ? AbortSignal.any([opts.signal, perTimeout]) : perTimeout;
    const res = await callLlmProvider({
      provider: cfg.provider,
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPayload },
      ],
      temperature: 0.15,
      maxTokens: opts.maxTokens ?? 1400,
      jsonMode: true,
      signal: sig,
    });
    return res.text;
  };

  try {
    return await runOnce();
  } catch (err) {
    if ((err as Error).name === 'AbortError' && opts.signal?.aborted) throw err;
    if (/HTTP 429|rate limit|quota/i.test((err as Error).message)) {
      await sleepMs(1200, opts.signal);
      return await runOnce();
    }
    throw err;
  }
}

/**
 * Optional 3-stage AI enhancement over an already-parsed book (`games`, `paragraphs`, `warnings`).
 * Mutates `games` in place ONLY for board-verified additions and move-identical translations.
 */
export async function enhanceBookWithAi(
  configStore: AssistantConfigStore,
  opts: {
    games: Game[];
    paragraphs: BookParagraph[];
    warnings: BookWarning[];
    consumedIndices?: Set<number>;
    enhance?: boolean;
    translateTo?: AppLang | '';
    onProgress?: (p: BookAiProgress) => void;
    signal?: AbortSignal;
  },
): Promise<BookAiStats> {
  const stats: BookAiStats = {
    aiSolvedExercises: 0,
    aiRepairedMoves: 0,
    aiTranslatedComments: 0,
  };
  if (!configStore.isReady()) return stats;
  if (!opts.enhance && !opts.translateTo) return stats;

  // -------------------------------------------------------------------------
  // Stage 1: Cross-Page Exercise-Solution Matching (Board-Verified)
  // -------------------------------------------------------------------------
  if (opts.enhance) {
    const unsolved = findUnsolvedExercises(opts.games);
    if (unsolved.length > 0 && opts.paragraphs.length > 0) {
      const solIndex = buildSolutionParagraphIndex(opts.paragraphs, opts.consumedIndices, 140);
      if (solIndex.length > 0) {
        const BATCH = 12;
        const totalBatches = Math.ceil(unsolved.length / BATCH);
        const solSystem = [
          'You match unsolved chess book diagram exercises to their cross-page solution paragraphs.',
          'OUTPUT FORMAT: Return STRICT JSON ONLY: {"matches":[{"exerciseIdx":0,"solutionParaStart":42,"solutionParaEnd":44}]}',
          'RULES:',
          '- Only output matches you are genuinely confident belong to that exact exercise (by exercise number, caption, players, or matching tactical content).',
          '- `solutionParaStart` and `solutionParaEnd` MUST be valid `paraIdx` values from the provided `solutionIndex`.',
          '- If an exercise has no clear solution in the index, omit it (never guess).',
        ].join('\n');

        for (let bi = 0; bi < totalBatches; bi++) {
          if (opts.signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
          opts.onProgress?.({ stage: 'exercises', done: bi, total: totalBatches });
          if (bi > 0) await sleepMs(120, opts.signal);

          const slice = unsolved.slice(bi * BATCH, (bi + 1) * BATCH);
          const payload = JSON.stringify({
            exercises: slice.map((e) => ({
              exerciseIdx: e.exerciseIdx,
              label: e.label,
              title: e.title,
              fen: e.fen,
              prompt: e.prompt,
            })),
            solutionIndex: solIndex,
          });

          try {
            const raw = await callJsonBatch(configStore, solSystem, payload, { maxTokens: 1100, signal: opts.signal });
            const matches = parseExerciseMatchesJson(raw);
            for (const m of matches) {
              const target = opts.games[m.exerciseIdx];
              if (!target || target.root.children.length > 0 || target.isStandardStart) continue;
              const start = Math.max(0, m.solutionParaStart);
              const end = Math.min(opts.paragraphs.length - 1, Math.max(start, m.solutionParaEnd));
              const paraSlice = opts.paragraphs.slice(start, end + 1).filter((p) => !p.diagram && p.text.trim());
              if (!paraSlice.length) continue;

              const verified = verifyAndAttachExerciseSolution(target, paraSlice);
              if (verified.attached) {
                stats.aiSolvedExercises++;
              }
            }
          } catch (err) {
            if ((err as Error).name === 'AbortError' && opts.signal?.aborted) throw err;
            // Graceful fallback: skip failed batch without breaking offline book import
          }
        }
        opts.onProgress?.({ stage: 'exercises', done: totalBatches, total: totalBatches });
      }
    }

    // -----------------------------------------------------------------------
    // Stage 1b: Page-Level Unscrambler for 2-column / moveless or broken-glyph diagrams
    // -----------------------------------------------------------------------
    const diagramTargets = findUnscrambledDiagramTargets(opts.games, opts.paragraphs, 24);
    if (diagramTargets.length > 0) {
      const BATCH = 6;
      const totalBatches = Math.ceil(diagramTargets.length / BATCH);
      const unscrambleSystem = [
        'You unscramble 2-column chess book pages where non-exercise diagram positions lost their moves or had broken piece glyphs (such as "?h7", "h8+", or jumbled left/right columns).',
        'OUTPUT FORMAT: Return STRICT JSON ONLY: {"unscrambled":[{"gameIdx":0,"movesText":"1. Qxh7+ Kxh7 2. Rh3#","comment":"Short clean prose note if present"}]}',
        'STRICT RULES:',
        '- Match ONLY moves and prose that genuinely come from the provided pageParagraphs or existingComment for that diagram FEN.',
        '- Repair obvious broken piece glyphs or OCR glitches so every move is valid standard SAN from the given FEN.',
        '- NEVER invent chess moves that do not exist in the source text.',
        '- If no moves belong cleanly to a diagram, omit it from the array.',
      ].join('\n');

      for (let bi = 0; bi < totalBatches; bi++) {
        if (opts.signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
        opts.onProgress?.({ stage: 'repairs', done: bi, total: totalBatches });
        if (bi > 0) await sleepMs(120, opts.signal);

        const slice = diagramTargets.slice(bi * BATCH, (bi + 1) * BATCH);
        const payload = JSON.stringify({
          diagrams: slice.map((t) => ({
            gameIdx: t.gameIdx,
            page: t.page,
            title: t.title,
            fen: t.fen,
            existingComment: t.existingComment,
            pageParagraphs: t.pageParagraphs,
          })),
        });

        try {
          const raw = await callJsonBatch(configStore, unscrambleSystem, payload, {
            maxTokens: 1300,
            signal: opts.signal,
          });
          const suggestions = parsePageUnscrambleJson(raw);
          for (const s of suggestions) {
            const target = opts.games[s.gameIdx];
            if (!target || target.isStandardStart) continue;
            const verified = verifyAndAttachUnscrambledDiagram(target, s.movesText, s.comment);
            if (verified.attached) {
              stats.aiRepairedMoves += verified.placedMoves;
            }
          }
        } catch (err) {
          if ((err as Error).name === 'AbortError' && opts.signal?.aborted) throw err;
        }
      }
      opts.onProgress?.({ stage: 'repairs', done: totalBatches, total: totalBatches });
    }

    // -----------------------------------------------------------------------
    // Stage 2: Unplaced / OCR Move Repair (Board-Verified with Position.parseSan)
    // -----------------------------------------------------------------------
    const actionableWarnings = opts.warnings.slice(0, 18);
    if (actionableWarnings.length > 0 && opts.games.length > 0) {
      // Build compact anchor candidates (non-empty games with their last mainline FEN + legal moves sample)
      const anchors = opts.games
        .map((g, gameIdx) => {
          const main = g.mainline();
          const last = main[main.length - 1] ?? g.root;
          let legalSample: string[] = [];
          try {
            const p = Position.fromFen(last.fen);
            legalSample = p.legalMoves().slice(0, 32).map((mv) => p.san(mv));
          } catch {
            // ignore
          }
          return { gameIdx, fen: last.fen, title: g.headers.BookChapter || g.headers.White || '', legalSample };
        })
        .filter((a) => a.legalSample.length > 0);

      if (anchors.length > 0) {
        const BATCH = 6;
        const totalBatches = Math.ceil(actionableWarnings.length / BATCH);
        const repairSystem = [
          'You repair obvious OCR or typographical glitches in chess book move notation (such as "l.e4" -> "1. e4", "O-0" -> "O-O", "0-0" -> "O-O", "Nxfb" -> "Nxf6", or split tokens).',
          'OUTPUT FORMAT: Return STRICT JSON ONLY: {"repairs":[{"warningIdx":0,"repairedText":"12. Nf3 O-O"}]}',
          'STRICT RULES:',
          '- ONLY fix typographical / OCR errors clearly present in the warning text so the moves become valid standard SAN from the anchor FEN.',
          '- NEVER invent moves that are not implied by the source text.',
          '- If a warning cannot be cleanly repaired from the given position, omit it.',
        ].join('\n');

        for (let bi = 0; bi < totalBatches; bi++) {
          if (opts.signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
          opts.onProgress?.({ stage: 'repairs', done: bi, total: totalBatches });
          if (bi > 0) await sleepMs(120, opts.signal);

          const batchItems = actionableWarnings.slice(bi * BATCH, (bi + 1) * BATCH).map((w, localIdx) => {
            const warningIdx = bi * BATCH + localIdx;
            const nearAnchor = anchors[Math.min(anchors.length - 1, Math.floor((warningIdx / Math.max(1, actionableWarnings.length)) * anchors.length))];
            return {
              warningIdx,
              page: w.page,
              text: w.text.slice(0, 220),
              anchorGameIdx: nearAnchor.gameIdx,
              anchorFen: nearAnchor.fen,
              legalMoves: nearAnchor.legalSample,
            };
          });

          try {
            const raw = await callJsonBatch(configStore, repairSystem, JSON.stringify({ warnings: batchItems }), {
              maxTokens: 900,
              signal: opts.signal,
            });
            const suggestions = parseMoveRepairsJson(raw);
            for (const s of suggestions) {
              const item = batchItems.find((x) => x.warningIdx === s.warningIdx);
              if (!item) continue;
              const targetGame = opts.games[item.anchorGameIdx];
              if (!targetGame) continue;
              const verified = verifyAndAttachRepairedMoves(targetGame, item.anchorFen, s.repairedText);
              if (verified.attached) {
                stats.aiRepairedMoves += verified.placedMoves;
              }
            }
          } catch (err) {
            if ((err as Error).name === 'AbortError' && opts.signal?.aborted) throw err;
          }
        }
        opts.onProgress?.({ stage: 'repairs', done: totalBatches, total: totalBatches });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Stage 3: Book Prose & Comments Translation (Mathematical Tree-Integrity Guard)
  // -------------------------------------------------------------------------
  if (opts.translateTo) {
    const trStats = await translateGamesCommentsInPlace(configStore, opts.games, opts.translateTo, {
      onProgress: (done, total) => opts.onProgress?.({ stage: 'translating', done, total }),
      signal: opts.signal,
    });
    stats.aiTranslatedComments = trStats.applied;
  }

  return stats;
}

/**
 * Translate comments & book chapter titles across an array of `Game` trees in batches,
 * protected by `verifyMoveTreeIdentical` so moves, variations, FENs, NAGs, and shapes can NEVER change.
 */
export async function translateGamesCommentsInPlace(
  configStore: AssistantConfigStore,
  games: Game[],
  targetLang: AppLang,
  opts: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<{ applied: number; rolledBackGames: number; totalSlots: number; skippedSameLanguage?: boolean }> {
  const { slots, apply } = collectTranslatableSlots(games);
  if (!slots.length) return { applied: 0, rolledBackGames: 0, totalSlots: 0 };

  // Auto-skip if >85% of prose is already in targetLang (prevents accidental English->English API calls)
  const langCheck = shouldSkipSameLanguageTranslation(
    slots.map((s) => s.text),
    targetLang,
  );
  if (langCheck.skip) {
    opts.onProgress?.(1, 1);
    return { applied: 0, rolledBackGames: 0, totalSlots: slots.length, skippedSameLanguage: true };
  }

  // Group slots into char-bounded batches (~3000 chars or max 22 items) so large books never overflow context
  const batches: Array<typeof slots> = [];
  let cur: typeof slots = [];
  let curChars = 0;
  for (const s of slots) {
    if (cur.length >= 22 || (cur.length > 0 && curChars + s.text.length > 3000)) {
      batches.push(cur);
      cur = [];
      curChars = 0;
    }
    cur.push(s);
    curChars += s.text.length;
  }
  if (cur.length) batches.push(cur);

  const langLabel = langDisplayName(targetLang);
  const systemPrompt = [
    `You translate chess book commentary and chapter titles accurately into ${langLabel}.`,
    'OUTPUT FORMAT: Return STRICT JSON ONLY: {"translations":[{"id":"s1","text":"translated text"}]}',
    'STRICT RULES:',
    '- Preserve EVERY `id` exactly as provided.',
    '- Keep chess move notation (SAN like Nf3, O-O, Qxd5+, squares like d4, files like c-file) accurate and natural.',
    '- Preserve paragraph breaks (blank lines) if present inside a text entry.',
    '- NEVER use em-dashes or en-dashes, never add commentary that is not in the source text, and never wrap text in curly braces { }.',
    '- If an entry is already in the target language, return it cleanly as-is.',
  ].join('\n');

  const merged = new Map<string, string>();
  for (let bi = 0; bi < batches.length; bi++) {
    if (opts.signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    opts.onProgress?.(bi, batches.length);
    if (bi > 0) await sleepMs(120, opts.signal);

    const payload = JSON.stringify({
      targetLanguage: langLabel,
      items: batches[bi].map((s) => ({ id: s.slotId, text: s.text })),
    });

    try {
      const raw = await callJsonBatch(configStore, systemPrompt, payload, {
        maxTokens: 2000,
        timeoutMs: 35_000,
        signal: opts.signal,
      });
      for (const [id, txt] of parseTranslationsJson(raw)) merged.set(id, txt);
    } catch (err) {
      if ((err as Error).name === 'AbortError' && opts.signal?.aborted) throw err;
      // Preserve untouched original prose for any failed batch
    }
  }
  opts.onProgress?.(batches.length, batches.length);

  const res = apply(merged);
  return { ...res, totalSlots: slots.length };
}

/**
 * Translate comments & titles inside an existing `.kbdb` database in place (with `verifyMoveTreeIdentical` guard).
 */
export async function translateDatabaseComments(
  configStore: AssistantConfigStore,
  lib: Library,
  opts: {
    dbId: string;
    targetLang: AppLang;
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
  },
): Promise<{
  dbId: string;
  targetLang: AppLang;
  gamesScanned: number;
  translatedGames: number;
  translatedComments: number;
  rolledBackGames: number;
  skippedSameLanguage?: boolean;
}> {
  if (!configStore.isReady()) {
    throw new Error('Ο Βοηθός AI δεν είναι ρυθμισμένος στις Ρυθμίσεις.');
  }

  const h = lib.handle(opts.dbId);
  const idRows = h.db.db
    .prepare(`SELECT id FROM games WHERE (flags & ${GF_DELETED}) = 0 ORDER BY id`)
    .all() as unknown as Array<{ id: number }>;

  const loaded: Array<{ id: number; game: Game; sigBefore: string; pgnBefore: string }> = [];
  for (const r of idRows) {
    const stored = h.db.getGame(r.id);
    if (!stored) continue;
    const game = decodeGame(stored.tokens, stored.comments, stored.fen ?? START_FEN);
    game.headers = { ...stored.headers };
    loaded.push({
      id: r.id,
      game,
      sigBefore: moveTreeSignature(game),
      pgnBefore: writeGame(game, { maxLine: 0 }),
    });
  }

  if (!loaded.length) {
    return {
      dbId: opts.dbId,
      targetLang: opts.targetLang,
      gamesScanned: 0,
      translatedGames: 0,
      translatedComments: 0,
      rolledBackGames: 0,
    };
  }

  const games = loaded.map((x) => x.game);
  const tr = await translateGamesCommentsInPlace(configStore, games, opts.targetLang, {
    onProgress: opts.onProgress,
    signal: opts.signal,
  });

  let translatedGames = 0;
  let rolledBackGames = tr.rolledBackGames;
  for (const item of loaded) {
    if (moveTreeSignature(item.game) !== item.sigBefore) {
      rolledBackGames++;
      continue;
    }
    const pgnAfter = writeGame(item.game, { maxLine: 0 });
    if (pgnAfter === item.pgnBefore) continue;
    const enc = encodeGame(item.game);
    h.db.replaceGame(item.id, {
      headers: item.game.headers,
      tokens: enc.tokens,
      comments: enc.comments.length ? enc.comments : null,
      plies: item.game.plyCount(),
      flags: enc.flags,
      fen: item.game.isStandardStart ? null : item.game.startFen,
    });
    translatedGames++;
  }

  return {
    dbId: opts.dbId,
    targetLang: opts.targetLang,
    gamesScanned: loaded.length,
    translatedGames,
    translatedComments: tr.applied,
    rolledBackGames,
    skippedSameLanguage: tr.skippedSameLanguage,
  };
}

function stripBookTitlePrefix(text: string, prefixes: string[]): string {
  let out = text.trim();
  for (const rawPrefix of prefixes) {
    const p = rawPrefix.trim();
    if (!p || p.length < 3 || out.length <= p.length + 2) continue;
    if (!out.toLowerCase().startsWith(p.toLowerCase())) continue;
    const rest = out.slice(p.length);
    const stripped = rest.replace(/^\s*(?:[-·:/|]+)\s*/, '').trim();
    if (stripped.length >= 2 && stripped !== rest.trim()) {
      out = stripped;
    }
  }
  return out;
}

/**
 * Fast ordered Table of Contents for the interactive eBook reader (`BookReaderPane`).
 * Reads lightweight metadata & BookOrder/BookChapter/BookKind tags without decoding every game tree.
 */
export function getBookReaderToc(lib: Library, dbId: string): { items: BookReaderTocItem[]; title: string } {
  const entry = lib.list().find((d) => d.id === dbId);
  const bookTitle = sanitizePdfHeader(entry?.name ?? 'Book') || 'Book';
  const h = lib.handle(dbId);
  const idRows = h.db.db
    .prepare(`SELECT id FROM games WHERE (flags & ${GF_DELETED}) = 0 ORDER BY id`)
    .all() as unknown as Array<{ id: number }>;

  const items: BookReaderTocItem[] = [];
  for (let i = 0; i < idRows.length; i++) {
    const stored = h.db.getGame(idRows[i].id);
    if (!stored) continue;
    const hd = stored.headers;
    const clean = (v?: string) => {
      const s = sanitizePdfHeader(v);
      return s && s !== '?' ? s : '';
    };
    const order = Number(hd.BookOrder) || i + 1;
    const hasFen = Boolean(stored.fen && stored.fen !== START_FEN);
    const plies = stored.row.plies;
    const isExercise = hd.BookKind === 'exercise' || hd.Exercise !== undefined;
    const kind: BookEntryKind =
      hd.BookKind === 'text' || hd.BookKind === 'game' || hd.BookKind === 'exercise'
        ? hd.BookKind
        : isExercise
          ? 'exercise'
          : plies === 0 && !hasFen
            ? 'text'
            : 'game';

    const w = clean(hd.White);
    const b = clean(hd.Black);
    const bNamed = /^(?:Εισαγωγή|Όλο το κεφάλαιο|Ασκήσεις)$/.test(b) ? '' : b;
    const ev = clean(hd.Event);
    const exNum = clean(hd.Exercise);
    const prefixes = [bookTitle, ev].filter((p) => p.length >= 3);

    const exPlayers = w && bNamed && w !== bNamed ? `${w} - ${bNamed}` : w || bNamed;
    const exHasNum =
      exNum &&
      exPlayers &&
      new RegExp(`^(?:ex(?:ercise)?\\.?\\s*#?|άσκηση\\s*#?)?\\s*${exNum.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[.\\s:\\-)]|$)`, 'i').test(exPlayers);
    const exerciseDefault = exNum
      ? exPlayers
        ? exHasNum
          ? exPlayers
          : `${exNum}. ${exPlayers}`
        : `Exercise ${exNum}`
      : exPlayers || `#${order}`;

    const rawChapter = clean(hd.BookChapter);
    const chapter = stripBookTitlePrefix(
      rawChapter || (kind === 'exercise' ? exerciseDefault : w && bNamed ? `${w} - ${bNamed}` : w || bNamed || ev || `#${order}`),
      prefixes,
    );

    const rawTitle =
      kind === 'exercise'
        ? rawChapter && (!w || !bNamed || rawChapter.includes(w))
          ? rawChapter
          : exerciseDefault
        : kind === 'text'
          ? chapter
          : w && bNamed
            ? `${w} - ${bNamed}`
            : chapter;
    const title = stripBookTitlePrefix(rawTitle, prefixes) || rawTitle;

    const subtitle =
      kind === 'exercise'
        ? [clean(hd.Site), clean(hd.Date).replace(/\.\?\?/g, '')].filter((s) => s && s !== '????').join(' · ')
        : kind === 'game' && bNamed && title !== bNamed && !title.includes(bNamed)
          ? bNamed
          : '';

    items.push({
      id: stored.row.id,
      order,
      chapter,
      title,
      subtitle,
      kind,
      plies,
      hasFen,
      isExercise,
      solved: isExercise && plies > 0,
      white: w,
      black: b,
      event: ev,
      round: clean(hd.Round),
    });
  }

  items.sort((a, b) => a.order - b.order || a.id - b.id);
  return { items, title: bookTitle };
}
