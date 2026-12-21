import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Position, START_FEN } from '../../src/core/chess.ts';
import { encodeGame } from '../../src/core/codec.ts';
import { parseGames } from '../../src/core/pgn.ts';
import type { AssistantUiAction, ConfirmationCard } from '../../src/core/assistant/types.ts';
import { tryFastPathBoardMoves } from '../../src/server/assistant/agent.ts';
import { createDbAndOtbTools } from '../../src/server/assistant/dbOtbTools.ts';
import { callLlmProvider } from '../../src/server/assistant/providers.ts';
import type { AssistantServices, ToolRunContext } from '../../src/server/assistant/registry.ts';
import { rebuildIndex } from '../../src/server/db/importer.ts';
import { PositionIndex } from '../../src/server/db/posindex.ts';
import { GameDatabase } from '../../src/server/db/store.ts';
import { shutdownTreeWorker } from '../../src/server/db/treePool.ts';
import type { Library } from '../../src/server/library.ts';

function makeCtx(overrides: Partial<ToolRunContext> = {}): ToolRunContext & { uiActions: AssistantUiAction[] } {
  return {
    lang: 'el',
    seenFens: new Set([START_FEN]),
    confirmations: [] as ConfirmationCard[],
    badges: [],
    uiActions: [] as AssistantUiAction[],
    board: {
      fen: START_FEN,
      tabId: 'game-1',
    },
    virtualFen: START_FEN,
    ...overrides,
  };
}

const SAMPLE_PGNS = [
  `[Event "Open Test"]
[Site "Athens"]
[Date "2025.05.10"]
[Round "1"]
[White "Alpha, Alex"]
[Black "Beta, Ben"]
[WhiteElo "2150"]
[BlackElo "2080"]
[ECO "B12"]
[Result "1-0"]

1. e4 c6 2. d4 d5 3. e5 Bf5 4. Nf3 e6 1-0`,
  `[Event "Open Test"]
[Site "Athens"]
[Date "2025.05.11"]
[Round "2"]
[White "Gamma, Gus"]
[Black "Alpha, Alex"]
[WhiteElo "2200"]
[BlackElo "2150"]
[ECO "C50"]
[Result "0-1"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 0-1`,
  `[Event "Club Rapid"]
[Site "Thessaloniki"]
[Date "2024.11.03"]
[Round "3"]
[White "Alpha, Alex"]
[Black "Delta, Dan"]
[WhiteElo "2140"]
[BlackElo "2120"]
[ECO "B12"]
[Result "1/2-1/2"]

1. e4 c6 2. d4 d5 3. e5 Bf5 1/2-1/2`,
];

describe('Phase 2 Full-Hands Assistant: DB, Tree, Stats, Prep, OTB, Fast-Path & Retry', () => {
  let tmpDir = '';
  let dbFile = '';
  let db: GameDatabase;
  let posIndex: PositionIndex;
  let tools: Map<string, ReturnType<typeof createDbAndOtbTools>[number]>;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-p2-tools-'));
    dbFile = path.join(tmpDir, 'MyGames.kbdb');
    db = new GameDatabase(dbFile, { create: true });
    for (const pgn of SAMPLE_PGNS) {
      const parsed = parseGames(pgn)[0]!.game;
      const enc = encodeGame(parsed);
      db.insertGame({
        headers: parsed.headers,
        tokens: enc.tokens,
        comments: enc.comments.length ? enc.comments : null,
        fen: null,
        flags: enc.flags,
        plies: parsed.plyCount(),
      });
    }
    const base = dbFile.replace(/\.kbdb$/i, '');
    await rebuildIndex(db, base, { maxPly: 20 });
    posIndex = new PositionIndex(base);

    const fakeLib = {
      settings: { language: 'en', engines: [], defaultEngine: null, ui: {} },
      list: () => [
        {
          id: 'mygames-id',
          name: 'My Games',
          file: dbFile,
          kind: 'mygames' as const,
          created: Date.now(),
          games: db.count(),
          size: 4096,
          busy: null,
          indexStale: false,
          format: 2,
        },
      ],
      handle: (id: string) => {
        if (id !== 'mygames-id') throw new Error('Not found');
        return { db, index: posIndex };
      },
    } as unknown as Library;

    const services = {
      lib: fakeLib,
      analysis: {} as AssistantServices['analysis'],
      explorer: {} as AssistantServices['explorer'],
      human: {} as AssistantServices['human'],
      previews: new Map(),
    };
    tools = new Map(createDbAndOtbTools(services).map((t) => [t.schema.name, t]));
  });

  afterAll(async () => {
    await shutdownTreeWorker();
    posIndex?.close();
    db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('list_databases reports indexed local DBs with kind and game counts', async () => {
    const ctx = makeCtx();
    const res = await tools.get('list_databases')!.execute({}, ctx);
    expect(res.total).toBe(1);
    const dbs = res.databases as Array<Record<string, unknown>>;
    expect(dbs[0].id).toBe('mygames-id');
    expect(dbs[0].games).toBe(3);
    expect(dbs[0].kind).toBe('mygames');
    expect(dbs[0].indexed).toBe(true);
  });

  it('search_games filters by ECO, player, and indexed FEN, and emits open_db_tab when requested', async () => {
    const ctx = makeCtx();
    const rEco = await tools.get('search_games')!.execute({ ecoFrom: 'B12', ecoTo: 'B12', openInDbTab: true }, ctx);
    expect(rEco.ok).toBe(true);
    expect(rEco.totalMatches).toBe(2);
    expect(ctx.uiActions).toEqual([
      {
        kind: 'open_db_tab',
        dbId: 'mygames-id',
        title: 'My Games',
        filter: { deleted: false, ecoFrom: 'B12', ecoTo: 'B12' },
      },
    ]);

    // Position search after 1. e4 c6
    const p = Position.fromFen(START_FEN);
    p.makeMove(p.parseSan('e4')!);
    p.makeMove(p.parseSan('c6')!);
    const ctxFen = makeCtx();
    const rFen = await tools.get('search_games')!.execute({ fen: p.fen() }, ctxFen);
    expect(rFen.ok).toBe(true);
    expect(rFen.totalMatches).toBe(2);
  });

  it('open_game_from_db validates game existence and emits open_db_game with optional ply', async () => {
    const ctx = makeCtx();
    const ok = await tools.get('open_game_from_db')!.execute({ gameId: 1, ply: 4 }, ctx);
    expect(ok.ok).toBe(true);
    expect(ok.title).toBe('Alpha, Alex - Beta, Ben');
    expect(ctx.uiActions).toEqual([
      { kind: 'open_db_game', dbId: 'mygames-id', gameId: 1, title: 'Alpha, Alex - Beta, Ben', ply: 4 },
    ]);

    const ctxMissing = makeCtx();
    const bad = await tools.get('open_game_from_db')!.execute({ gameId: 999 }, ctxMissing);
    expect(bad.ok).toBe(false);
    expect(ctxMissing.uiActions).toEqual([]);
  });

  it('query_opening_tree returns verified local move stats from the indexed DB', async () => {
    const ctx = makeCtx();
    const res = await tools.get('query_opening_tree')!.execute({ fen: START_FEN }, ctx);
    expect(res.ok).toBe(true);
    expect(res.totalGames).toBe(3);
    const moves = res.moves as Array<Record<string, unknown>>;
    expect(moves[0].san).toBe('e4');
    expect(moves[0].games).toBe(3);
  });

  it('get_player_stats computes White/Black score and top ECO openings', async () => {
    const ctx = makeCtx();
    const res = await tools.get('get_player_stats')!.execute({ player: 'Alpha' }, ctx);
    expect(res.ok).toBe(true);
    expect(res.totalGames).toBe(3);
    expect((res.asWhite as { games: number; wins: number; draws: number }).games).toBe(2);
    expect((res.asWhite as { wins: number }).wins).toBe(1);
    expect((res.asWhite as { draws: number }).draws).toBe(1);
    expect((res.asBlack as { games: number; wins: number }).wins).toBe(1);

    // Result filter codes: 1/2-1/2 -> 2, 0-1 -> 3
    const rDraw = await tools.get('search_games')!.execute({ result: '1/2-1/2' }, makeCtx());
    expect(rDraw.totalMatches).toBe(1);
    const rBlack = await tools.get('search_games')!.execute({ result: '0-1' }, makeCtx());
    expect(rBlack.totalMatches).toBe(1);
  });

  it('search_otb_tournaments normalizes Greek/English countries and includes official brochure reminder', async () => {
    const nextYear = new Date().getFullYear() + 1;
    const otbFile = path.join(tmpDir, 'otb-sample.json');
    fs.writeFileSync(
      otbFile,
      JSON.stringify({
        schema_version: '2.4',
        generated_at: `${nextYear - 1}-01-01T00:00:00Z`,
        tournaments: [
          {
            id: 'gr-test-1',
            title: `Athens Open ${nextYear}`,
            title_en: `Athens Open ${nextYear}`,
            eligibility: { open_to_public: true },
            location: { country_code: 'GR', city: 'Athens' },
            dates: { start_date: `${nextYear}-08-10`, end_date: `${nextYear}-08-18`, rounds: 9, time_control_category: 'classical' },
            rating: { fide_rated: true, norms_possible: true },
            entry_fee_summary: { standard_eur: 60 },
            prizes_summary: { total_eur: 5000 },
            links: { official_source_url: 'https://example.org/athens-open' },
          },
          {
            id: 'de-test-1',
            title: `Berlin Rapid ${nextYear}`,
            title_en: `Berlin Rapid ${nextYear}`,
            eligibility: { open_to_public: true },
            location: { country_code: 'DE', city: 'Berlin' },
            dates: { start_date: `${nextYear}-09-01`, end_date: `${nextYear}-09-02`, rounds: 7, time_control_category: 'rapid' },
            rating: { fide_rated: true, norms_possible: false },
            entry_fee_summary: { standard_eur: 35 },
            prizes_summary: { total_eur: 1500 },
            links: { official_source_url: 'https://example.org/berlin-rapid' },
          },
        ],
      }),
    );
    const prevEnv = process.env.RURU_OTB_INDEX_FILE;
    process.env.RURU_OTB_INDEX_FILE = otbFile;
    try {
      const ctx = makeCtx();
      const res = await tools.get('search_otb_tournaments')!.execute(
        { countries: ['Ελλάδα'], fideOnly: true, normsOnly: true, openOtbTab: true },
        ctx,
      );
      expect(res.ok).toBe(true);
      expect(res.totalMatches).toBe(1);
      expect(String(res.note)).toContain('official');
      const items = res.tournaments as Array<Record<string, unknown>>;
      expect(items[0].id).toBe('gr-test-1');
      expect(ctx.uiActions?.[0]).toMatchObject({
        kind: 'apply_otb_filters',
        selectedId: 'gr-test-1',
        resetFirst: true,
        showOngoing: false,
        filters: expect.objectContaining({
          countries: ['GR'],
          fideOnly: true,
          normsOnly: true,
        }),
      });
    } finally {
      if (prevEnv === undefined) delete process.env.RURU_OTB_INDEX_FILE;
      else process.env.RURU_OTB_INDEX_FILE = prevEnv;
    }
  });

  it('start_opponent_prep and sync_my_games emit safe UI actions immediately', async () => {
    const ctx = makeCtx();
    const rPrep = await tools.get('start_opponent_prep')!.execute({ opponent: 'Alpha, Alex' }, ctx);
    expect(rPrep.ok).toBe(true);
    const rSync = await tools.get('sync_my_games')!.execute({}, ctx);
    expect(rSync.ok).toBe(true);
    expect(ctx.uiActions).toEqual([
      { kind: 'start_prep', name: 'Alpha, Alex' },
      { kind: 'sync_my_games' },
    ]);
  });

  it('confirm-tier DB tools (create/rename/delete) NEVER auto-execute and always emit pending ConfirmationCards', async () => {
    const ctx = makeCtx();
    const rCreate = await tools.get('create_database')!.execute({ name: 'My Sicilian', pgn: '1. e4 c5 *' }, ctx);
    expect(rCreate.queuedForConfirmation).toBe(true);
    const rRename = await tools.get('rename_database')!.execute({ dbId: 'mygames-id', newName: 'Archive' }, ctx);
    expect(rRename.queuedForConfirmation).toBe(true);
    const rDelGames = await tools.get('delete_database_or_games')!.execute({ dbId: 'mygames-id', gameIds: [1, 2] }, ctx);
    expect(rDelGames.queuedForConfirmation).toBe(true);
    const rDelDb = await tools.get('delete_database_or_games')!.execute({ dbId: 'mygames-id', deleteDatabase: true }, ctx);
    expect(rDelDb.queuedForConfirmation).toBe(true);

    expect(ctx.uiActions).toEqual([]);
    expect(ctx.confirmations.map((c) => c.kind)).toEqual([
      'create_database',
      'rename_database',
      'delete_database_or_games',
      'delete_database_or_games',
    ]);
    expect(ctx.confirmations.every((c) => c.status === 'pending')).toBe(true);
    expect(db.count()).toBe(3);
  });

  it('tryFastPathBoardMoves plays bare legal chess sequences instantly and rejects questions or illegal moves', () => {
    const r1 = tryFastPathBoardMoves('e4', { fen: START_FEN }, 'en');
    expect(r1).not.toBeNull();
    expect(r1!.reply.uiActions).toEqual([{ kind: 'play_moves', ucis: ['e2e4'] }]);

    const afterE4 = Position.fromFen(START_FEN);
    afterE4.makeMove(afterE4.parseSan('e4')!);
    const r2 = tryFastPathBoardMoves('e5 nf3 Nc6!', { fen: afterE4.fen() }, 'el');
    expect(r2).not.toBeNull();
    expect(r2!.reply.uiActions).toEqual([
      { kind: 'play_moves', ucis: ['e7e5', 'g1f3', 'b8c6'] },
      { kind: 'set_nags', nags: [1], mode: 'add' },
    ]);
    expect(r2!.reply.text).toContain('e5 Nf3 Nc6!');

    // Numbered PGN snippet works too
    const r3 = tryFastPathBoardMoves('1. e4 c5 2. Nf3', { fen: START_FEN }, 'en');
    expect(r3).not.toBeNull();
    expect(r3!.reply.uiActions).toEqual([{ kind: 'play_moves', ucis: ['e2e4', 'c7c5', 'g1f3'] }]);

    // Single move with `?` (asking coach "what about e4?") MUST NOT hijack fast-path
    expect(tryFastPathBoardMoves('e4?', { fen: START_FEN }, 'en')).toBeNull();
    // Prose question or illegal move MUST fall back to LLM
    expect(tryFastPathBoardMoves('Play e4 and explain why', { fen: START_FEN }, 'en')).toBeNull();
    expect(tryFastPathBoardMoves('e4 Ke2', { fen: START_FEN }, 'en')).toBeNull();
  });

  it('callLlmProvider automatically retries transient HTTP 503 spikes before succeeding', async () => {
    let calls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      calls++;
      if (calls < 3) {
        return new Response(JSON.stringify({ error: { message: 'High demand' } }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Recovered cleanly.' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    try {
      const res = await callLlmProvider({
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'AIzaTestKey1234567890',
        messages: [{ role: 'user', content: 'Hi' }],
      });
      expect(calls).toBe(3);
      expect(res.text).toBe('Recovered cleanly.');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
