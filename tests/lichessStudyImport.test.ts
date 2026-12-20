import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/server/paths.ts', async (original) => ({ ...(await original<object>()), APP_DIR: path.join(os.tmpdir(), `ruru-study-watch-${process.pid}`) }));

import { lichessCached, lichessNdjson, lichessStudyPath, lichessStudyPgn } from '../src/server/watch.ts';
import { registerApi } from '../src/server/api.ts';
import { GameDatabase } from '../src/server/db/store.ts';
import { importAny } from '../src/server/db/importer.ts';
import { decodeGame } from '../src/core/codec.ts';
import { writeMovetext } from '../src/core/pgn.ts';

const study = `[StudyName "Test Study"]\n[Event "Chapter 1"]\n[White "Alpha"]\n[Black "Beta"]\n[Result "*"]\n\n1. e4 {Plan [%cal Ge2e4]} e5 (1... c5) 2. Nf3 *\n\n[Event "Chapter 2"]\n[White "Gamma"]\n[Black "Delta"]\n[Result "*"]\n\n1. d4 d5 *\n`;

afterEach(() => vi.unstubAllGlobals());

describe('Lichess study import', () => {
  it('accepts only study or chapter links on lichess.org or bare IDs', () => {
    expect(lichessStudyPath(' ABCD1234 ')).toBe('/api/study/ABCD1234.pgn');
    expect(lichessStudyPath('https://lichess.org/study/ABCD1234/abcd5678?x=1')).toBe('/api/study/ABCD1234/abcd5678.pgn');
    for (const invalid of ['https://lichess.org.evil.test/study/ABCD1234', 'https://other.test/study/ABCD1234', 'https://lichess.org/study/ABCD1234/../../account', 'invalid', '']) expect(lichessStudyPath(invalid)).toBeNull();
  });

  it('requests the PGN with variations and comments and maps errors', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(study)).mockResolvedValueOnce(new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    expect(await lichessStudyPgn('/api/study/ABCD1234.pgn')).toBe(study);
    expect(fetch.mock.calls[0][0]).toBe('https://lichess.org/api/study/ABCD1234.pgn?clocks=false&comments=true&variations=true');
    expect(fetch.mock.calls[0][1].headers.Accept).toBe('*/*');
    await expect(lichessStudyPgn('/api/study/ZZZZ9999.pgn')).rejects.toMatchObject({ status: 404, message: 'notfound' });
  });

  it('retains the permission error for a PGN request while keeping JSON and NDJSON headers', async () => {
    const fetch = vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
      if (url.includes('/study/')) return new Response('', { status: init.headers.Accept === '*/*' ? 403 : 406 });
      if (url.endsWith('/fixture-json')) return Response.json({ ok: true });
      return new Response('{"ok":true}\n');
    });
    vi.stubGlobal('fetch', fetch);
    await expect(lichessStudyPgn('/api/study/PRIVATE1.pgn')).rejects.toMatchObject({ status: 401, message: 'auth' });
    expect(await lichessCached('/fixture-json')).toEqual({ ok: true });
    expect(await lichessNdjson('/fixture-ndjson')).toContain('"ok":true');
    expect(fetch.mock.calls.map((call) => call[1].headers.Accept)).toEqual(['*/*', 'application/json', 'application/x-ndjson']);
  });

  it('imports all chapters through the library route into a real SQLite database', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(study)));
    const routes = new Map<string, (req: any) => any>();
    const r = { get: () => {}, put: () => {}, del: () => {}, post: (url: string, handler: (req: any) => any) => routes.set(url, handler) };
    let source = '';
    const lib = { settings: {}, openFile(file: string, opts: { removeSource: boolean }) { expect(opts.removeSource).toBe(true); source = file; return { entry: { name: path.basename(file, '.pgn') }, job: null }; } };
    registerApi(r as never, lib as never, {} as never);
    const run = routes.get('/api/library/lichess-study')!;
    await expect(run({ body: { url: 'https://attacker.test/study/ABCD1234' } })).rejects.toMatchObject({ message: 'notstudy' });
    const result = await run({ body: { url: 'ABCD1234' } });
    expect(result.entry.name).toBe('Test Study');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-study-test-'));
    const db = new GameDatabase(path.join(dir, 'study.kbdb'), { create: true });
    try {
      const imported = await importAny(source, db, path.join(dir, 'study'));
      expect(imported.errors).toBe(0);
      expect(db.count()).toBe(2);
      const game = db.getGame(1)!;
      const movetext = writeMovetext(decodeGame(game.tokens, game.comments, game.fen ?? undefined));
      expect(movetext).toContain('e4');
      expect(movetext).toContain('Plan');
      expect(movetext).toContain('c5');
      expect(movetext).toContain('%cal');
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
      if (source) fs.rmSync(path.dirname(source), { recursive: true, force: true });
    }
  });
});
