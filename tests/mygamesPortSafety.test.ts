import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeGame } from '../src/core/codec.ts';
import { parseGame } from '../src/core/pgn.ts';
import { GameDatabase } from '../src/server/db/store.ts';
import { historySinceMs, registerMyGames } from '../src/server/mygames.ts';

const dirs: string[] = [];
afterEach(() => { vi.unstubAllGlobals(); for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
function temp() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-history-safety-')); dirs.push(dir); return dir; }
function save(db: GameDatabase, pgn: string) {
  const { game } = parseGame(pgn); const enc = encodeGame(game);
  return db.insertGame({ headers: game.headers, tokens: enc.tokens, comments: enc.comments.length ? enc.comments : null, fen: null, flags: enc.flags, plies: game.plyCount() });
}
function router() {
  const routes = new Map<string, (req?: any) => any>();
  const r = { get: (url: string, fn: (req?: any) => any) => routes.set('GET ' + url, fn), post: (url: string, fn: (req?: any) => any) => routes.set('POST ' + url, fn), broadcast: () => {} };
  return { r, routes };
}
async function finished(routes: Map<string, (req?: any) => any>) {
  for (let i = 0; i < 100; i++) { if (!routes.get('GET /api/mygames')!().running) return; await new Promise(r => setTimeout(r, 10)); }
  throw new Error('history sync did not finish');
}

describe('History import safeguards', () => {
  it('clamps calendar month ends instead of rolling into the next month', () => {
    expect(historySinceMs(1, Date.UTC(2024, 2, 31, 10))).toBe(Date.UTC(2024, 1, 29, 10));
    expect(historySinceMs(1, Date.UTC(2025, 2, 31, 10))).toBe(Date.UTC(2025, 1, 28, 10));
  });
  it('does not treat orphaned site names of deleted games as existing games', () => {
    const db = new GameDatabase(path.join(temp(), 'games.kbdb'), { create: true });
    try {
      const pgn = '[Site "https://lichess.org/oldgame1"]\n[White "a"]\n[Black "b"]\n\n1. e4 e5 *';
      const id = save(db, pgn); expect(db.gameUrls().has('https://lichess.org/oldgame1')).toBe(true);
      db.deleteGames([id]); expect(db.gameUrls().has('https://lichess.org/oldgame1')).toBe(false);
    } finally { db.close(); }
  });
  it('deduplicates across pages and retains the regular sync cursor', async () => {
    const dir = temp(); const db = new GameDatabase(path.join(dir, 'games.kbdb'), { create: true });
    const pgn = (id: string) => `[Site "https://lichess.org/${id}"]\n[White "a"]\n[Black "b"]\n\n1. e4 e5 *`;
    save(db, pgn('existing'));
    const stateFile = path.join(dir, 'state.json'); fs.writeFileSync(stateFile, JSON.stringify({ lichess: { user: 'alice', last: 100 }, total: 0 }));
    const { r, routes } = router();
    const lib = { settings: { myGames: { lichess: 'alice' } }, entries: [{ id: 'm', kind: 'mygames', name: 'My Games' }], handle: () => ({ db }), addPgn: (_: string, text: string) => { save(db, text); return 1; } };
    registerMyGames(r as never, lib as never, { stateFile, pollMs: 0, fetchLichessPages: async (_u, since, page) => { page([pgn('existing'), pgn('newgame1')], since + 1); page([pgn('newgame1')], since + 2); } });
    try {
      await routes.get('POST /api/mygames/history')!({ body: { months: null } }); await finished(routes);
      expect(db.count()).toBe(2); expect(routes.get('GET /api/mygames')!().added).toBe(1);
      expect(JSON.parse(fs.readFileSync(stateFile, 'utf8')).lichess.last).toBe(100);
    } finally { db.close(); }
  });
  it('imports a Chess.com monthly archive through the real fetch path and skips its existing Link', async () => {
    const dir = temp(); const db = new GameDatabase(path.join(dir, 'games.kbdb'), { create: true });
    const pgn = (id: string) => `[Site "Chess.com"]\n[Link "https://www.chess.com/game/live/${id}"]\n[White "a"]\n[Black "b"]\n\n1. e4 e5 *`;
    save(db, pgn('1')); const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      if (url.endsWith('/archives')) return new Response(JSON.stringify({ archives: ['https://api.chess.com/pub/player/uniquehistory42/games/2020/01'] }));
      if (url.endsWith('/2020/01')) return new Response(JSON.stringify({ games: [
        { end_time: 1577836801, rules: 'chess', pgn: pgn('1') }, { end_time: 1577836802, rules: 'chess', pgn: pgn('2') },
        { end_time: 1577836803, rules: 'chess960', pgn: pgn('3') },
      ] }));
      return new Response('', { status: 404 });
    }));
    const stateFile = path.join(dir, 'state.json'); const { r, routes } = router();
    const lib = { settings: { myGames: { chesscom: 'uniquehistory42' } }, entries: [{ id: 'm', kind: 'mygames', name: 'My Games' }], handle: () => ({ db }), addPgn: (_: string, text: string) => { save(db, text); return 1; } };
    registerMyGames(r as never, lib as never, { stateFile, pollMs: 0 });
    try {
      await routes.get('POST /api/mygames/history')!({ body: { months: null } }); await finished(routes);
      expect(db.count()).toBe(2); expect(db.gameUrls().has('https://www.chess.com/game/live/2')).toBe(true);
      expect(urls.some(url => url.endsWith('/archives'))).toBe(true); expect(routes.get('GET /api/mygames')!().error).toBeNull();
    } finally { db.close(); }
  });
  it('waits for an active sync to stop before the database can be removed', async () => {
    const dir = temp(); const stateFile = path.join(dir, 'state.json'); const { r, routes } = router();
    let release!: () => void; let started!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const entered = new Promise<void>((resolve) => { started = resolve; });
    let writes = 0;
    const lib = { settings: { myGames: { lichess: 'alice' } }, entries: [{ id: 'm', kind: 'mygames', name: 'My Games' }], addPgn: () => { writes++; return 1; }, stopMyGamesSync: null as null | (() => Promise<void>) };
    registerMyGames(r as never, lib as never, { stateFile, pollMs: 0, fetchLichessPages: async (_user, since, page, shouldStop) => { started(); await gate; if (!shouldStop()) page(['1. e4 *'], since + 1); } });
    const sync = routes.get('POST /api/mygames/sync')!();
    await entered;
    let stopped = false;
    const stopping = lib.stopMyGamesSync!().then(() => { stopped = true; });
    await Promise.resolve();
    expect(stopped).toBe(false);
    release();
    await stopping; await sync;
    expect(stopped).toBe(true);
    expect(writes).toBe(0);
  });

  it('does not start a queued history import while removal waits for sync', async () => {
    const dir = temp(); const stateFile = path.join(dir, 'state.json'); const { r, routes } = router();
    let release!: () => void; let started!: () => void; let runs = 0;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const lib = { settings: { myGames: { lichess: 'alice' } }, entries: [{ id: 'm', kind: 'mygames', name: 'My Games' }], myGamesRemoving: false, addPgn: () => 1, stopMyGamesSync: null as null | (() => Promise<void>) };
    registerMyGames(r as never, lib as never, { stateFile, pollMs: 0, fetchLichessPages: async () => { runs++; started(); await gate; } });
    const first = routes.get('POST /api/mygames/sync')!();
    await entered;
    const history = routes.get('POST /api/mygames/history')!({ body: { months: 3 } });
    lib.myGamesRemoving = true;
    const stop = lib.stopMyGamesSync!();
    release(); await Promise.all([first, stop, history]);
    expect(runs).toBe(1);
    expect(routes.get('GET /api/mygames')!().running).toBe(false);
  });

  it('clears only the isolated sync state when files were explicitly deleted', () => {
    const dir = temp(); const stateFile = path.join(dir, 'state.json'); const { r } = router();
    fs.writeFileSync(stateFile, JSON.stringify({ lichess: { user: 'alice', last: 123 } }));
    const other = path.join(dir, 'keep.txt'); fs.writeFileSync(other, 'keep');
    const lib = { settings: { myGames: null }, entries: [], resetMyGamesSync: null as null | (() => void) };
    registerMyGames(r as never, lib as never, { stateFile, pollMs: 0 });
    lib.resetMyGamesSync!();
    expect(fs.existsSync(stateFile)).toBe(false);
    expect(fs.readFileSync(other, 'utf8')).toBe('keep');
  });

  it('does not import any games when the duplicate index cannot be read', async () => {
    const dir = temp(); const stateFile = path.join(dir, 'state.json'); const { r, routes } = router(); let calls = 0;
    const lib = { settings: { myGames: { lichess: 'alice' } }, entries: [{ id: 'm', kind: 'mygames', name: 'My Games' }], handle: () => { throw new Error('database busy'); }, addPgn: () => { calls++; return 1; } };
    registerMyGames(r as never, lib as never, { stateFile, pollMs: 0, fetchLichessPages: async (_u, since, page) => { page(['[Site "https://lichess.org/newgame1"]\n\n1. e4 *'], since + 1); } });
    await routes.get('POST /api/mygames/history')!({ body: { months: null } }); await finished(routes);
    expect(calls).toBe(0); expect(routes.get('GET /api/mygames')!().error).toBe('lichess:net');
  });
});
