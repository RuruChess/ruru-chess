import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBook, sanitizePdfHeader, type BookDiagram, type BookParagraph } from '../../src/core/bookparse.ts';
import { START_FEN } from '../../src/core/chess.ts';
import { decodeGame, encodeGame } from '../../src/core/codec.ts';
import { Game } from '../../src/core/game.ts';
import { parseGames, writeGame } from '../../src/core/pgn.ts';
import {
  buildSolutionParagraphIndex,
  collectTranslatableSlots,
  detectTextLanguage,
  findUnscrambledDiagramTargets,
  findUnsolvedExercises,
  moveTreeSignature,
  parseExerciseMatchesJson,
  parseMoveRepairsJson,
  parsePageUnscrambleJson,
  parseTranslationsJson,
  shouldSkipSameLanguageTranslation,
  verifyAndAttachExerciseSolution,
  verifyAndAttachRepairedMoves,
  verifyAndAttachUnscrambledDiagram,
  verifyMoveTreeIdentical,
} from '../../src/core/assistant/bookAi.ts';
import {
  enhanceBookWithAi,
  getBookReaderToc,
  translateDatabaseComments,
  translateGamesCommentsInPlace,
} from '../../src/server/assistant/bookAi.ts';
import { AssistantConfigStore } from '../../src/server/assistant/config.ts';
import { createToolRegistry, type AssistantServices, type ToolRunContext } from '../../src/server/assistant/registry.ts';
import { GameDatabase } from '../../src/server/db/store.ts';
import type { Library } from '../../src/server/library.ts';

const tempDirs: string[] = [];
const openDbs: GameDatabase[] = [];

const para = (text: string, page = 1, main = false): BookParagraph => ({
  page,
  indent: 0,
  heading: false,
  caption: false,
  runs: [{ text, main }],
  text,
});
const heading = (text: string, page = 1): BookParagraph => ({ ...para(text, page), heading: true });
const diagramPara = (d: Partial<BookDiagram> & { placement: string }, page = 1): BookParagraph => ({
  page,
  indent: 0,
  heading: false,
  caption: false,
  runs: [],
  text: '',
  diagram: { turn: 'w', label: null, caption: '', ...d },
});

function parseFirstGame(pgn: string): Game {
  const list = parseGames(pgn);
  if (!list.length) throw new Error(`Failed to parse test PGN: ${pgn}`);
  return list[0].game;
}

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-bookai-test-'));
  tempDirs.push(dir);
  return dir;
}

function makeReadyConfigStore(dir: string): AssistantConfigStore {
  const store = new AssistantConfigStore(dir);
  const res = store.update({
    enabled: true,
    provider: 'custom',
    model: 'test-model',
    baseUrl: 'http://127.0.0.1:9999/v1',
    apiKey: 'sk-test-12345678',
  });
  if (!res.ok) throw new Error(res.error);
  return store;
}

function makeDbFacade(db: GameDatabase, dbId = 'book-db-1', name = 'Synthetic Chess Manual'): Library {
  return {
    list: () => [
      {
        id: dbId,
        name,
        file: path.join(os.tmpdir(), `${dbId}.kbdb`),
        kind: 'user' as const,
        origin: 'book' as const,
        created: Date.now(),
      },
    ],
    handle: (id: string) => {
      if (id !== dbId) throw new Error(`Unknown db ${id}`);
      return { db, index: null };
    },
  } as unknown as Library;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (openDbs.length) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore close error
    }
  }
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

describe('Phase 4: fullBook preservation & PGN/.kbdb paragraph roundtrip', () => {
  const syntheticBook: BookParagraph[] = [
    heading('Preface', 1),
    para('Welcome to this synthetic training guide. Read every position carefully before moving pieces.', 1),
    para('Second paragraph of the preface explains how chapters and exercises are organized.', 1),
    heading('Chapter 1: Central Control', 2),
    para('Controlling the four central squares gives your pieces maximum activity across both wings.', 2),
    para('Before launching a flank attack, ensure your king is safe and the center is stable.', 2),
    heading('Chapter 2: Classical Opening Example', 3),
    para('Here is a clean opening sequence illustrating rapid development.', 3),
    para('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 (3... Nf6 4. O-O) 4. Ba4 Nf6 5. O-O', 3, true),
    heading('Exercises', 4),
    diagramPara({ placement: '6k1/5ppp/8/8/8/8/5PPP/3R2K1', turn: 'w', label: '1', caption: 'Back Rank Tactic' }, 4),
  ];

  it('preserves text chapters, games, and unsolved exercises in BookOrder when fullBook=true', () => {
    const res = parseBook(syntheticBook, { title: 'Synthetic Guide', author: '', fullBook: true });
    expect(res.games.length).toBeGreaterThanOrEqual(4);
    expect(res.stats.textSections).toBeGreaterThanOrEqual(2);

    // BookOrder must be strictly sequential 1..N
    const orders = res.games.map((g) => Number(g.headers.BookOrder));
    expect(orders).toEqual(res.games.map((_, i) => i + 1));

    const preface = res.games.find((g) => g.headers.BookChapter === 'Preface');
    expect(preface).toBeDefined();
    expect(preface!.headers.BookKind).toBe('text');
    expect(preface!.root.children.length).toBe(0);
    expect(preface!.root.comment).toContain('Welcome to this synthetic training guide');
    expect(preface!.root.comment).toContain('\n\n');
    expect(preface!.root.comment).toContain('Second paragraph of the preface');

    const theory = res.games.find((g) => (g.headers.BookChapter ?? '').includes('Central Control'));
    expect(theory).toBeDefined();
    expect(theory!.headers.BookKind).toBe('text');
    expect(theory!.root.comment).toContain('Controlling the four central squares');
    expect(theory!.root.comment).toContain('\n\n');

    const gameEntry = res.games.find((g) => g.headers.BookKind === 'game');
    expect(gameEntry).toBeDefined();
    expect(gameEntry!.mainline().map((n) => n.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O']);

    const exercise = res.games.find((g) => g.headers.BookKind === 'exercise');
    expect(exercise).toBeDefined();
    expect(exercise!.isStandardStart).toBe(false);
    expect(exercise!.startFen.startsWith('6k1/5ppp/8/8/8/8/5PPP/3R2K1')).toBe(true);
    expect(exercise!.root.children.length).toBe(0);
  });

  it('keeps fullBook=false backwards-compatible without emitting moveless prose chapters', () => {
    const legacy = parseBook(syntheticBook, { title: 'Synthetic Guide', author: '' });
    const textEntries = legacy.games.filter((g) => g.headers.BookKind === 'text');
    expect(textEntries.length).toBe(0);
    expect(legacy.stats.textSections ?? 0).toBe(0);
  });

  it('roundtrips blank-line paragraphs and Book* headers cleanly through PGN and .kbdb codec', () => {
    const res = parseBook(syntheticBook, { title: 'Synthetic Guide', author: '', fullBook: true });
    const preface = res.games.find((g) => g.headers.BookChapter === 'Preface')!;

    // PGN roundtrip
    const pgn = writeGame(preface, { maxLine: 80 });
    expect(pgn).toContain('[BookOrder "1"]');
    expect(pgn).toContain('[BookChapter "Preface"]');
    expect(pgn).toContain('[BookKind "text"]');
    const reparsed = parseFirstGame(pgn);
    expect(reparsed.headers.BookOrder).toBe('1');
    expect(reparsed.headers.BookKind).toBe('text');
    expect(reparsed.root.comment).toContain('\n\n');

    // Binary .kbdb codec roundtrip
    const enc = encodeGame(preface);
    const decoded = decodeGame(enc.tokens, enc.comments, preface.startFen);
    expect(decoded.root.comment).toBe(preface.root.comment);
    expect(verifyMoveTreeIdentical(preface, decoded)).toBe(true);
  });
});

describe('Phase 4 Stage 1: Board-verified cross-page Exercise-Solution matching (0 hallucinations)', () => {
  it('finds unsolved exercises and builds a prioritized solution paragraph index', () => {
    const ex = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
    ex.headers = { BookKind: 'exercise', BookChapter: 'Exercise 1', Exercise: '1', White: 'Exercise 1', Black: '?' };
    ex.root.comment = 'Find the winning move.';

    const solved = parseFirstGame('[Event "Ch 1"]\n\n1. e4 e5 *');
    solved.headers.BookKind = 'game';

    const unsolved = findUnsolvedExercises([solved, ex]);
    expect(unsolved).toHaveLength(1);
    expect(unsolved[0].exerciseIdx).toBe(1);
    expect(unsolved[0].label).toBe('1');

    const paras: BookParagraph[] = [
      heading('Chapter 1', 1),
      para('General prose paragraph already used.', 1),
      heading('Solutions', 20),
      para('1) 1. Rd8# checkmate on the back rank.', 20),
    ];
    const index = buildSolutionParagraphIndex(paras, new Set([1]));
    expect(index.map((x) => x.paraIdx)).toEqual([3]);
    expect(index[0].heading).toBe('Solutions');
  });

  it('attaches valid cross-page solutions and detects flipped side-to-move cleanly', () => {
    // White to move back-rank mate
    const exW = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
    exW.headers = { BookKind: 'exercise', Exercise: '1' };
    exW.root.comment = 'White to move.';

    const resW = verifyAndAttachExerciseSolution(exW, [
      para('1. Rd8# wins immediately on the back rank.', 25),
    ]);
    expect(resW.attached).toBe(true);
    expect(resW.placedMoves).toBe(1);
    expect(resW.usedFlippedTurn).toBe(false);
    expect(exW.mainline().map((n) => n.san)).toEqual(['Rd8#']);

    // Diagram defaulted to White turn ("w"), but actual solution starts with Black: 1... Ra1 2. Rxa1
    const exB = new Game('r5k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1');
    exB.headers = { BookKind: 'exercise', Exercise: '2' };
    const resB = verifyAndAttachExerciseSolution(exB, [
      para('1... Ra1 2. Rxa1 winning material.', 26),
    ]);
    expect(resB.attached).toBe(true);
    expect(resB.placedMoves).toBe(2);
    expect(resB.usedFlippedTurn).toBe(true);
    expect(exB.startTurn).toBe(1);
    expect(exB.headers.FEN).toContain(' b ');
    expect(exB.mainline().map((n) => n.san)).toEqual(['Ra1', 'Rxa1']);
  });

  it('strictly rejects hallucinated or illegal solutions leaving the exercise 100% untouched', () => {
    const startFen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const ex = new Game(startFen);
    ex.headers = { BookKind: 'exercise', Exercise: '3' };
    ex.root.comment = 'Original prompt.';

    // There is no queen on the board; 1. Qa8# is completely illegal
    const bad = verifyAndAttachExerciseSolution(ex, [
      para('1. Qa8# Qh5+ 2. Bg7', 30),
    ]);
    expect(bad).toEqual({ attached: false, placedMoves: 0, usedFlippedTurn: false });
    expect(ex.root.children.length).toBe(0);
    expect(ex.startFen).toBe(startFen);
    expect(ex.root.comment).toBe('Original prompt.');
  });

  it('parses strict JSON exercise matches cleanly including fenced JSON', () => {
    const matches = parseExerciseMatchesJson('```json\n{"matches":[{"exerciseIdx":2,"solutionParaStart":10,"solutionParaEnd":12}]}\n```');
    expect(matches).toEqual([{ exerciseIdx: 2, solutionParaStart: 10, solutionParaEnd: 12 }]);
    expect(parseExerciseMatchesJson('not json at all')).toEqual([]);
  });
});

describe('Phase 4 Stage 2: Board-verified OCR move repair', () => {
  it('verifies every repaired SAN with Position.parseSan and stops strictly at illegal moves', () => {
    const game = parseFirstGame('[Event "Repair"]\n\n1. e4 e5 2. Nf3 Nc6 *');
    const anchorFen = game.mainline()[3].fen;

    // Valid repair including 0-0 -> O-O normalization
    const ok = verifyAndAttachRepairedMoves(game, anchorFen, '3. Bb5 a6 4. Ba4 Nf6 5. 0-0');
    expect(ok).toEqual({ attached: true, placedMoves: 5 });
    expect(game.mainline().map((n) => n.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O']);

    // Mix of 1 legal variation move + illegal hallucination -> stops strictly before illegal move
    const partial = verifyAndAttachRepairedMoves(game, anchorFen, '3. Bc4 Qxh8+ 4. Kf7');
    expect(partial).toEqual({ attached: true, placedMoves: 1 });
    const afterNc6 = game.mainline()[3];
    expect(afterNc6.children.map((c) => c.san)).toEqual(['Bb5', 'Bc4']);
    expect(afterNc6.children[1].children.length).toBe(0);

    // Completely illegal move -> rejected cleanly
    const rejected = verifyAndAttachRepairedMoves(game, anchorFen, '3. Qxh8#');
    expect(rejected).toEqual({ attached: false, placedMoves: 0 });
  });

  it('parses strict JSON repair suggestions', () => {
    const repairs = parseMoveRepairsJson('{"repairs":[{"warningIdx":0,"repairedText":"3. Bb5 a6"}]}');
    expect(repairs).toEqual([{ warningIdx: 0, repairedText: '3. Bb5 a6' }]);
  });
});

describe('Phase 4 Stage 3: Mathematical Tree-Integrity Guard & Translation', () => {
  const samplePgn = [
    '[Event "Study"]',
    '[White "Smith, John"]',
    '[Black "Doe, Jane"]',
    '[BookChapter "Chapter 1: Central Control"]',
    '[BookKind "game"]',
    '',
    '{First intro paragraph.\n\nSecond intro paragraph.} 1. e4! {[%cal Ge2e4] Strong central advance.} 1... e5 ({Pre-note before c5} 1... c5 {Sharp reply.}) 2. Nf3 {Developing with tempo.} 2... Nc6 $14 *',
  ].join('\n');

  it('detects any structural change in moves, variations, NAGs, or shapes via verifyMoveTreeIdentical', () => {
    const a = parseFirstGame(samplePgn);
    const b = parseFirstGame(samplePgn);
    expect(verifyMoveTreeIdentical(a, b)).toBe(true);

    // Changing only prose comments keeps signature 100% identical
    b.root.comment = 'Translated intro';
    b.mainline()[0].comment = 'Translated move comment';
    expect(verifyMoveTreeIdentical(a, b)).toBe(true);

    // Changing a NAG breaks tree identity
    b.mainline()[0].nags.push(3);
    expect(verifyMoveTreeIdentical(a, b)).toBe(false);
  });

  it('collects comments, preComments, and chapter headers while skipping player names and sanitizing braces/dashes', () => {
    const g = parseFirstGame(samplePgn);
    const sigBefore = moveTreeSignature(g);
    const { slots, apply } = collectTranslatableSlots([g]);

    // Must not translate player names "Smith, John" or "Doe, Jane"
    expect(slots.some((s) => s.text.includes('Smith, John'))).toBe(false);
    expect(slots.some((s) => s.text.includes('Doe, Jane'))).toBe(false);
    // Must include BookChapter, root comment, move comments, variation comment, preComment
    expect(slots.some((s) => s.kind === 'header' && s.headerKey === 'BookChapter')).toBe(true);
    expect(slots.some((s) => s.kind === 'preComment')).toBe(true);
    expect(slots.length).toBeGreaterThanOrEqual(5);

    const map = new Map<string, string>();
    for (const s of slots) {
      if (s.kind === 'header') {
        map.set(s.slotId, 'Κεφάλαιο 1: Έλεγχος Κέντρου');
      } else if (s.text.includes('First intro')) {
        map.set(s.slotId, 'Πρώτη παράγραφος.\n\nΔεύτερη παράγραφος.');
      } else {
        map.set(s.slotId, `Μετάφραση {με αγκύλες} \u2014 ${s.slotId}`);
      }
    }

    const res = apply(map);
    expect(res.applied).toBe(slots.length);
    expect(res.rolledBackGames).toBe(0);
    expect(moveTreeSignature(g)).toBe(sigBefore);
    expect(g.headers.BookChapter).toBe('Κεφάλαιο 1: Έλεγχος Κέντρου');
    expect(g.root.comment).toBe('Πρώτη παράγραφος.\n\nΔεύτερη παράγραφος.');
    // Curly braces and em-dashes sanitized cleanly
    expect(g.mainline()[0].comment).not.toContain('{');
    expect(g.mainline()[0].comment).not.toContain('\u2014');
  });

  it('rolls back a game automatically if its move tree is modified before apply finishes', () => {
    const g = parseFirstGame(samplePgn);
    const origComment = g.mainline()[0].comment;
    const { slots, apply } = collectTranslatableSlots([g]);
    const targetSlot = slots.find((s) => s.text.includes('Strong central advance'))!;

    // Simulate structural corruption before apply verifies signature
    g.mainline()[0].nags.push(99);
    const res = apply(new Map([[targetSlot.slotId, 'Should roll back']]));
    expect(res.rolledBackGames).toBe(1);
    expect(res.applied).toBe(0);
    expect(g.mainline()[0].comment).toBe(origComment);
  });

  it('parses translation JSON payloads in both array and object formats', () => {
    const m1 = parseTranslationsJson('{"translations":[{"id":"s1","text":"Κείμενο 1"}]}');
    expect(m1.get('s1')).toBe('Κείμενο 1');
    const m2 = parseTranslationsJson('{"s2":"Κείμενο 2"}');
    expect(m2.get('s2')).toBe('Κείμενο 2');
  });
});

describe('Phase 4 End-to-End: 3-stage enhanceBookWithAi, translateDatabaseComments, TOC & confirm tool', () => {
  it('runs all 3 stages with mocked LLM, handles batch error gracefully, and keeps move trees identical', async () => {
    const dir = makeTempDir();
    const store = makeReadyConfigStore(dir);

    const game1 = parseFirstGame('[Event "Book"]\n[BookOrder "1"]\n[BookChapter "Chapter 1: Opening"]\n[BookKind "game"]\n\n{Opening intro.} 1. e4 e5 {Classical reply.} 2. Nf3 Nc6 *');
    const ex = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
    ex.headers = { BookOrder: '2', BookChapter: 'Exercise 1', BookKind: 'exercise', Exercise: '1', White: 'Exercise 1', Black: '?' };
    ex.root.comment = 'White to move.';

    const paragraphs: BookParagraph[] = [
      heading('Chapter 1: Opening', 1),
      heading('Exercise 1', 2),
      heading('Solutions', 10),
      para('1) 1. Rd8# mates immediately.', 10),
    ];
    const warnings = [{ page: 1, text: '3. Bb5 a6 4. Ba4' }];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ role: string; content: string }>;
      };
      const sys = body.messages?.[0]?.content ?? '';
      const usr = JSON.parse(body.messages?.[1]?.content ?? '{}') as Record<string, unknown>;

      let content = '{}';
      if (sys.includes('cross-page solution paragraphs')) {
        content = JSON.stringify({
          matches: [{ exerciseIdx: 1, solutionParaStart: 3, solutionParaEnd: 3 }],
        });
      } else if (sys.includes('repair obvious OCR')) {
        content = JSON.stringify({
          repairs: [{ warningIdx: 0, repairedText: '3. Bb5 a6 4. Ba4' }],
        });
      } else if (sys.includes('translate chess book commentary')) {
        const items = (usr.items as Array<{ id: string; text: string }>) ?? [];
        content = JSON.stringify({
          translations: items.map((it) => ({ id: it.id, text: `[EL] ${it.text}` })),
        });
      }

      return new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const stats = await enhanceBookWithAi(store, {
      games: [game1, ex],
      paragraphs,
      warnings,
      consumedIndices: new Set([0, 1]),
      enhance: true,
      translateTo: 'el',
    });

    expect(stats.aiSolvedExercises).toBe(1);
    expect(stats.aiRepairedMoves).toBe(3);
    expect(stats.aiTranslatedComments).toBeGreaterThanOrEqual(4);
    expect(ex.mainline().map((n) => n.san)).toEqual(['Rd8#']);
    expect(game1.mainline().map((n) => n.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4']);
    expect(game1.headers.BookChapter).toBe('[EL] Chapter 1: Opening');
    expect(game1.mainline()[1].comment).toBe('[EL] Classical reply.');
  });

  it('persists move-safe DB translation in SQLite .kbdb, builds ordered TOC, and emits confirm card in tool registry', async () => {
    const dir = makeTempDir();
    const store = makeReadyConfigStore(dir);
    const db = new GameDatabase(path.join(dir, 'book.kbdb'), { create: true });
    openDbs.push(db);

    const preface = new Game(START_FEN);
    preface.headers = { BookOrder: '1', BookChapter: 'Preface', BookKind: 'text', White: 'Preface', Black: '?' };
    preface.root.comment = 'First paragraph.\n\nSecond paragraph.';

    const ch1 = parseFirstGame('[BookOrder "2"]\n[BookChapter "Chapter 1"]\n[BookKind "game"]\n[White "Alpha"]\n[Black "Beta"]\n\n1. d4 d5 {Solid central claim.} 2. c4 e6 *');
    const ex1 = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
    ex1.headers = { BookOrder: '3', BookChapter: 'Exercise 1', BookKind: 'exercise', Exercise: '1', White: 'Exercise 1', Black: '?' };
    ex1.root.comment = 'Find mate in one.';

    for (const g of [ex1, preface, ch1]) {
      const enc = encodeGame(g);
      db.insertGame({
        headers: g.headers,
        tokens: enc.tokens,
        comments: enc.comments.length ? enc.comments : null,
        plies: g.plyCount(),
        flags: enc.flags,
        fen: g.isStandardStart ? null : g.startFen,
      });
    }

    const lib = makeDbFacade(db, 'book-db-1', 'My Study Book');

    // TOC must sort strictly by BookOrder (1: Preface text, 2: Chapter 1 game, 3: Exercise 1)
    const toc = getBookReaderToc(lib, 'book-db-1');
    expect(toc.title).toBe('My Study Book');
    expect(toc.items.map((it) => ({ order: it.order, kind: it.kind, chapter: it.chapter }))).toEqual([
      { order: 1, kind: 'text', chapter: 'Preface' },
      { order: 2, kind: 'game', chapter: 'Chapter 1' },
      { order: 3, kind: 'exercise', chapter: 'Exercise 1' },
    ]);

    // Confirm-tier tool `translate_database_comments` must NEVER mutate DB directly; only emit pending card
    const registry = createToolRegistry({ lib } as unknown as AssistantServices);
    const tool = registry.get('translate_database_comments');
    expect(tool).toBeDefined();
    expect(tool!.tier).toBe('confirm');
    const toolCtx: ToolRunContext = {
      lang: 'el',
      seenFens: new Set<string>(),
      confirmations: [],
      badges: [],
    };
    const toolRes = await tool!.execute({ dbId: 'book-db-1', targetLang: 'el' }, toolCtx);
    expect(toolRes.queuedForConfirmation).toBe(true);
    expect(toolCtx.confirmations).toHaveLength(1);
    expect(toolCtx.confirmations[0].kind).toBe('translate_database_comments');
    expect(toolCtx.confirmations[0].status).toBe('pending');
    expect(toolCtx.confirmations[0].payload).toMatchObject({ dbId: 'book-db-1', targetLang: 'el' });

    // Translate persisted .kbdb in place with mocked LLM
    const sigCh1Before = moveTreeSignature(ch1);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: Array<{ content: string }> };
      const usr = JSON.parse(body.messages?.[1]?.content ?? '{}') as { items?: Array<{ id: string; text: string }> };
      const content = JSON.stringify({
        translations: (usr.items ?? []).map((it) => ({ id: it.id, text: `ΕΛ: ${it.text}` })),
      });
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const tr = await translateDatabaseComments(store, lib, { dbId: 'book-db-1', targetLang: 'el' });
    expect(tr.gamesScanned).toBe(3);
    expect(tr.translatedGames).toBe(3);
    expect(tr.rolledBackGames).toBe(0);
    expect(tr.translatedComments).toBeGreaterThanOrEqual(4);

    // Reload from SQLite and verify exact move tree + preserved paragraph breaks
    const tocAfter = getBookReaderToc(lib, 'book-db-1');
    const storedPreface = db.getGame(tocAfter.items[0].id)!;
    const decPreface = decodeGame(storedPreface.tokens, storedPreface.comments, storedPreface.fen ?? START_FEN);
    expect(decPreface.root.comment).toBe('ΕΛ: First paragraph.\n\nSecond paragraph.');

    const storedCh1 = db.getGame(tocAfter.items[1].id)!;
    const decCh1 = decodeGame(storedCh1.tokens, storedCh1.comments, storedCh1.fen ?? START_FEN);
    expect(moveTreeSignature(decCh1)).toBe(sigCh1Before);
    expect(decCh1.mainline()[1].comment).toBe('ΕΛ: Solid central claim.');
  });

  it('keeps original text intact when a translation batch fails with HTTP 500', async () => {
    const dir = makeTempDir();
    const store = makeReadyConfigStore(dir);
    const g = parseFirstGame('[Event "Resilience"]\n\n1. e4 e5 {Keep me safe.} *');
    const sigBefore = moveTreeSignature(g);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('server error', { status: 500 }));

    const res = await translateGamesCommentsInPlace(store, [g], 'el');
    expect(res.applied).toBe(0);
    expect(res.rolledBackGames).toBe(0);
    expect(moveTreeSignature(g)).toBe(sigBefore);
    expect(g.mainline()[1].comment).toBe('Keep me safe.');
  });
});

describe('Phase 4 Live-Test Polish: PUA cleanup, strict fullBook filter, Exercise titles, Page Unscrambler & Auto-Skip', () => {
  it('strips PDF PUA dingbats from headers and rejects unplaced/move-number/dingbat fake text sections', () => {
    expect(sanitizePdfHeader('\uF076 Introduction')).toBe('Introduction');
    expect(sanitizePdfHeader('\uE001')).toBe('');
    expect(sanitizePdfHeader('Normal Player')).toBe('Normal Player');

    const paras: BookParagraph[] = [
      heading('\uF076 Preface', 1),
      para('Real prose preface explaining the method of study in clear paragraphs.', 1),
      heading('29.Qh8+!', 2),
      para('29. Qh8+ Kxh8 30. Rh3# unplaced middlegame moves without a diagram.', 2),
      heading('\uF076', 3),
      para('Orphan symbol heading with random fragment text that should never become a chapter.', 3),
      heading('Exercises', 4),
      diagramPara({ placement: '6k1/5ppp/8/8/8/8/5PPP/3R2K1', turn: 'w', label: '1', caption: 'Hamppe - Steinitz, Vienna 1860' }, 4),
    ];

    const res = parseBook(paras, { title: 'Clean Tactical Manual', author: '', fullBook: true });
    // PUA glyphs must never remain in any header
    for (const g of res.games) {
      for (const val of Object.values(g.headers)) {
        expect(/[\uE000-\uF8FF\uFFFD]/.test(val)).toBe(false);
      }
    }
    // Genuine Preface kept cleanly without PUA box
    expect(res.games.some((g) => g.headers.BookKind === 'text' && g.headers.BookChapter === 'Preface')).toBe(true);
    // Fake move-number / unplaced / dingbat text sections MUST be excluded
    expect(res.games.some((g) => (g.headers.BookChapter ?? '').includes('29.Qh8'))).toBe(false);
    expect(res.games.filter((g) => g.headers.BookKind === 'text')).toHaveLength(1);

    // Exercise title must include Exercise number + both players (not just Black's name!)
    const ex = res.games.find((g) => g.headers.BookKind === 'exercise');
    expect(ex).toBeDefined();
    expect(ex!.headers.BookChapter).toContain('1.');
    expect(ex!.headers.BookChapter).toContain('Hamppe');
    expect(ex!.headers.BookChapter).toContain('Steinitz');
  });

  it('strips repeated book title prefixes and PUA glyphs in getBookReaderToc', () => {
    const dir = makeTempDir();
    const db = new GameDatabase(path.join(dir, 'toc-clean.kbdb'), { create: true });
    openDbs.push(db);

    const g1 = parseFirstGame('[Event "Classic Tactics"]\n[BookOrder "1"]\n[BookChapter "Classic Tactics - \uF076 Chapter 1"]\n[BookKind "text"]\n[White "Classic Tactics"]\n[Black "?"]\n\n{Clean prose intro.} *');
    const g2 = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
    g2.headers = { Event: 'Classic Tactics', BookOrder: '2', BookKind: 'exercise', Exercise: '12', White: 'Hamppe', Black: 'Steinitz' };

    for (const g of [g1, g2]) {
      const enc = encodeGame(g);
      db.insertGame({
        headers: g.headers,
        tokens: enc.tokens,
        comments: enc.comments.length ? enc.comments : null,
        plies: g.plyCount(),
        flags: enc.flags,
        fen: g.isStandardStart ? null : g.startFen,
      });
    }

    const lib = makeDbFacade(db, 'toc-db', 'Classic Tactics');
    const toc = getBookReaderToc(lib, 'toc-db');
    expect(toc.items[0].title).toBe('Chapter 1');
    expect(toc.items[1].title).toBe('12. Hamppe - Steinitz');
  });

  it('unscrambles 2-column moveless diagrams with board verification and rejects illegal hallucinations', async () => {
    const dir = makeTempDir();
    const store = makeReadyConfigStore(dir);

    const diagGame = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
    diagGame.headers = { BookOrder: '1', BookChapter: 'Example A', BookKind: 'game', White: 'Example A', Black: '?' };
    diagGame.root.comment = 'Jumbled column fragment: ?d8#';

    const badGame = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
    badGame.headers = { BookOrder: '2', BookChapter: 'Example B', BookKind: 'game', White: 'Example B', Black: '?' };
    badGame.root.comment = 'Second diagram on same page.';

    const paragraphs: BookParagraph[] = [
      diagramPara({ placement: '6k1/5ppp/8/8/8/8/5PPP/3R2K1', turn: 'w' }, 7),
      para('Left column: 1. Rd8# checkmate on the eighth rank.', 7),
      para('Right column: unrelated commentary from another example.', 7),
    ];

    const targets = findUnscrambledDiagramTargets([diagGame, badGame], paragraphs);
    expect(targets).toHaveLength(2);
    expect(targets[0].page).toBe(7);
    expect(targets[0].pageParagraphs.length).toBeGreaterThanOrEqual(1);

    // Direct unit checks: valid vs hallucinated
    expect(parsePageUnscrambleJson('{"unscrambled":[{"gameIdx":0,"movesText":"1. Rd8#"}]}')).toHaveLength(1);
    const badCheck = verifyAndAttachUnscrambledDiagram(badGame, '1. Qa8# Qh7');
    expect(badCheck.attached).toBe(false);
    expect(badGame.root.children.length).toBe(0);

    // End-to-end inside enhanceBookWithAi: attaches legal moves for idx 0, rejects hallucinated idx 1
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  unscrambled: [
                    { gameIdx: 0, movesText: '1. Rd8#', comment: 'Clean back-rank mate.' },
                    { gameIdx: 1, movesText: '1. Qa8#', comment: 'Hallucinated queen.' },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const stats = await enhanceBookWithAi(store, {
      games: [diagGame, badGame],
      paragraphs,
      warnings: [],
      enhance: true,
    });
    expect(stats.aiRepairedMoves).toBe(1);
    expect(diagGame.mainline().map((n) => n.san)).toEqual(['Rd8#']);
    expect(diagGame.root.comment).toBe('Clean back-rank mate.');
    // Hallucinated suggestion rejected cleanly
    expect(badGame.root.children.length).toBe(0);
    expect(badGame.root.comment).toBe('Second diagram on same page.');
  });

  it('auto-skips same-language translation with 0 API calls when >85% of prose already matches targetLang', async () => {
    expect(detectTextLanguage('White controls the center with 1. e4 e5 and develops the knight to f3.')).toBe('en');
    expect(detectTextLanguage('Τα Λευκά ελέγχουν το κέντρο με 1. e4 e5 και αναπτύσσουν τον ίππο.')).toBe('el');
    expect(detectTextLanguage('Белые захватывают центр ходом 1. e4 и быстро развивают фигуры.')).toBe('ru');

    const englishSamples = [
      'White develops the knight to the center and prepares to castle kingside.',
      'After the exchange on d5, Black has a solid position with active bishops.',
      'This move wins a crucial tempo against the enemy queen on the open file.',
      'Instead of retreating, the rook enters the seventh rank with a strong attack.',
    ];
    expect(shouldSkipSameLanguageTranslation(englishSamples, 'en').skip).toBe(true);
    expect(shouldSkipSameLanguageTranslation(englishSamples, 'el').skip).toBe(false);

    const dir = makeTempDir();
    const store = makeReadyConfigStore(dir);
    const games = englishSamples.map(
      (txt, idx) => parseFirstGame(`[Event "En ${idx + 1}"]\n\n{${txt}} 1. e4 e5 *`),
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const res = await translateGamesCommentsInPlace(store, games, 'en');
    expect(res.skippedSameLanguage).toBe(true);
    expect(res.applied).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('defaults chat build_repertoire_preview depthMode to standard', () => {
    const registry = createToolRegistry({} as unknown as AssistantServices);
    const tool = registry.get('build_repertoire_preview');
    expect(tool).toBeDefined();
    const props = (tool!.schema.parameters as { properties?: Record<string, { description?: string }> }).properties;
    expect(props?.depthMode?.description).toContain('standard');
  });
});
