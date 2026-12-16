import { describe, expect, it } from 'vitest';
import { AUTOSAVE_KEY_RE, analysisSaveKey, cleanAutoSaves, gameSaveKey, hostOf, pruneAutoSaves, sameGame, type AutoSaveMap } from '../src/core/autosave.ts';

describe('autosave keys', () => {
  it('builds one key per game in a room and per shared analysis', () => {
    expect(gameSaveKey('https://play.ruruchess.com', 'abcdefgh', 0)).toBe('game:play.ruruchess.com/abcdefgh/0');
    // a rematch is a new game in the same room
    expect(gameSaveKey('https://play.ruruchess.com/', 'abcdefgh', 1)).toBe('game:play.ruruchess.com/abcdefgh/1');
    expect(analysisSaveKey('http://127.0.0.1:8787', 'zz22yy33')).toBe('analysis:127.0.0.1:8787/zz22yy33');
    for (const k of [gameSaveKey('https://play.ruruchess.com', 'abcdefgh', 12), analysisSaveKey('http://127.0.0.1:8787', 'zz22yy33')]) expect(AUTOSAVE_KEY_RE.test(k)).toBe(true);
  });

  it('rejects malformed keys', () => {
    for (const k of ['', 'game:play.ruruchess.com/abcdefgh', 'analysis:play.ruruchess.com/abcdefgh/1', 'game:x/ABCDEFGH/1', 'other:x/abcdefgh', 'game:../abcdefgh/1/2']) expect(AUTOSAVE_KEY_RE.test(k)).toBe(false);
    expect(hostOf('not a url')).toBe('local');
  });

  it('keeps only the newest entries and drops malformed ones', () => {
    const map: AutoSaveMap = {};
    for (let i = 0; i < 6; i++) map[gameSaveKey('https://p.example', 'abcdefgh', i)] = { dbId: 'db', gameId: i + 1, at: 1000 + i, white: 'Ana', black: 'Bob', date: '2026.12.16' };
    const kept = pruneAutoSaves(map, 3);
    expect(Object.values(kept).map((r) => r.gameId).sort()).toEqual([4, 5, 6]);
    expect(pruneAutoSaves(map, 10)).toBe(map);
    const cleaned = cleanAutoSaves({
      ...map,
      bad: { dbId: 'db', gameId: 1, at: 1, white: '', black: '', date: '' },
      [analysisSaveKey('https://p.example', 'abcdefgh')]: { dbId: 'db', gameId: 'x', at: 1, white: '', black: '', date: '' },
      // without the saved game's headers it could not be checked: dropped
      [analysisSaveKey('https://p.example', 'zzzzzzzz')]: { dbId: 'db', gameId: 3, at: 1 },
    });
    expect(Object.keys(cleaned)).toHaveLength(6);
    expect(cleanAutoSaves(null)).toEqual({});
  });

  it('knows its own game only by the same White, Black and Date', () => {
    const rec = { dbId: 'db', gameId: 7, at: 1, white: 'Ana', black: 'Bob', date: '2026.12.16' };
    expect(sameGame(rec, { White: 'Ana', Black: 'Bob', Date: '2026.12.16', Event: 'x' })).toBe(true);
    expect(sameGame(rec, { White: 'Carlsen', Black: 'Bob', Date: '2026.12.16' })).toBe(false);
    expect(sameGame(rec, { White: 'Ana', Black: 'Bob', Date: '2026.12.15' })).toBe(false);
    expect(sameGame(rec, null)).toBe(false);
  });
});
