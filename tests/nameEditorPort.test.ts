import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GameDatabase } from '../src/server/db/store.ts';
import { parseGame } from '../src/core/pgn.ts';
import { encodeGame, decodeGame } from '../src/core/codec.ts';

const roots: string[] = [];
afterEach(() => { for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-name-editor-'));
  roots.push(dir);
  const file = path.join(dir, 'test.kbdb');
  const db = new GameDatabase(file, { create: true });
  const add = (pgn: string) => {
    const { game } = parseGame(pgn);
    const enc = encodeGame(game);
    return db.insertGame({ headers: game.headers, tokens: enc.tokens, comments: enc.comments.length ? enc.comments : null, fen: null, flags: enc.flags, plies: game.plyCount() });
  };
  add('[White "Carlsen, Magnus"]\n[Black "Alpha"]\n[Event "Open A"]\n[Site "Αθήνα"]\n[Annotator "Editor One"]\n[Result "*"]\n\n1. e4 {[%cal Ge2e4] test} e5 (1... c5) *');
  add('[White "Alpha"]\n[Black "Carlsen, Magnus"]\n[Event "Open B"]\n[Site "Athens"]\n[Annotator "Editor Two"]\n[Result "*"]\n\n1. d4 d5 *');
  add('[White "Alpha"]\n[Black "Alpha"]\n[Event "Open B"]\n[Site "Athens"]\n[Annotator "Editor Two"]\n[Result "*"]\n\n1. Nf3 d5 *');
  return { db, file };
}

describe('Name editor integration', () => {
  it('finds an exact event, site and year beyond the 500-row list after a rename', () => {
    const { db } = fixture();
    try {
      const { game } = parseGame('[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. e4 e5 *');
      const enc = encodeGame(game);
      db.db.exec('BEGIN');
      try {
        for (let i = 0; i < 501; i++) db.insertGame({ headers: { ...game.headers, Event: 'Crowded', Site: `Ort ${String(i).padStart(3, '0')}`, Date: '2020.01.01' }, tokens: enc.tokens, comments: null, fen: null, flags: enc.flags, plies: game.plyCount() });
        db.db.exec('COMMIT');
      } catch (e) { db.db.exec('ROLLBACK'); throw e; }
      db.renameName('events', 'Crowded', 'Umbenannt');
      const visible = new Set(db.tournaments('Umbenannt', 500).map((row) => row.site));
      const hidden = Array.from({ length: 501 }, (_, i) => `Ort ${String(i).padStart(3, '0')}`).find((site) => !visible.has(site));
      expect(hidden).toBeDefined();
      expect(db.tournamentExact('Umbenannt', hidden!, 2020)).toMatchObject({ event: 'Umbenannt', site: hidden, year: 2020, games: 1 });
      expect(db.tournamentExact('Umbenannt', hidden!, 2021)).toBeNull();
      expect(db.tournamentExact('Umbenannt', 'missing', 2020)).toBeNull();
      expect(db.tournamentExact('Open A', 'Αθήνα', 0)).toMatchObject({ event: 'Open A', site: 'Αθήνα', year: 0 });
      expect(db.tournamentExact("Umbenannt' OR 1=1 --", hidden!, 2020)).toBeNull();
    } finally { db.close(); }
  });
  it('finds names and counts games without counting both player sides twice', () => {
    const { db } = fixture();
    try {
      expect(db.listNames('players', 'Magnus Carlsen', 10, { withCounts: true })[0]).toMatchObject({ name: 'Carlsen, Magnus', games: 2 });
      expect(db.listNames('players', 'Alpha', 10, { withCounts: true })[0].games).toBe(3);
      const original = db.playerIdByName('Alpha');
      expect(db.renamePlayer('Alpha', 'Beta')).toBe(3);
      expect(db.playerIdByName('Beta')).toBe(original);
      expect(db.getGame(3)?.headers).toMatchObject({ White: 'Beta', Black: 'Beta' });
      expect(db.listNames('sites', 'αθηνα', 10, { withCounts: true })[0]).toMatchObject({ name: 'Αθήνα', games: 1 });
      expect(db.listNames('events', 'Open', 10, { withCounts: true }).map(x => x.name)).toEqual(['Open A', 'Open B']);
    } finally { db.close(); }
  });

  it('renames and merges all four name types and retains moves, comments and other tags', () => {
    const { db, file } = fixture();
    try {
      expect(db.renameName('players', 'Carlsen, Magnus', 'Magnus Carlsen')).toMatchObject({ games: 2, merged: false });
      expect(db.renameName('players', 'Magnus Carlsen', 'Alpha')).toMatchObject({ games: 2, merged: true });
      expect(db.renameName('events', 'Open A', 'Open B')).toMatchObject({ games: 1, merged: true });
      expect(db.renameName('sites', 'Αθήνα', 'Athens')).toMatchObject({ games: 1, merged: true });
      expect(db.renameName('annotators', 'Editor One', 'Editor Two')).toMatchObject({ games: 1, merged: true });
      expect(() => db.renameName('players', 'Alpha', '?')).toThrow();
      const g = db.getGame(1)!;
      expect(g.headers).toMatchObject({ White: 'Alpha', Black: 'Alpha', Event: 'Open B', Site: 'Athens', Annotator: 'Editor Two' });
      const game = decodeGame(g.tokens, g.comments);
      expect(game.mainline()[0].comment).toContain('test');
      expect(game.mainline()[1].parent?.children.length).toBeGreaterThan(1);
      expect(db.listNames('players', 'Alpha', 10, { withCounts: true })[0].games).toBe(3);
    } finally { db.close(); }
    const reopened = new GameDatabase(file);
    try { expect(reopened.getGame(1)!.headers.White).toBe('Alpha'); } finally { reopened.close(); }
  });
});
