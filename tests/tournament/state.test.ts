import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rng } from '../../src/core/tournament/rng.ts';
import {
  addLatePlayer,
  createTournament,
  nextRound,
  parseTournament,
  setAbsent,
  setResult,
  undoRound,
  withdrawPlayer,
} from '../../src/core/tournament/state.ts';
import { placements, standings } from '../../src/core/tournament/standings.ts';
import type { Format, TournamentState } from '../../src/core/tournament/types.ts';
import { deepFreeze, must, playLastRound } from './helpers.ts';

const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` }));
const make = (format: Format, n: number, rounds?: number) =>
  must(createTournament({ name: 'x', format, seed: 42, players: names(n), ...(rounds ? { settings: { rounds } } : {}) }));

describe('tournament state', () => {
  it('round-robin from start to finish', () => {
    let s = make('rr', 6);
    expect(s.rounds).toHaveLength(5);
    s.rounds.forEach((r, i) => r.games.forEach((_, b) => (s = must(setResult(s, { round: i + 1, board: b + 1 }, b % 2 ? '1-0' : '1/2')))));
    const st = standings(s);
    expect(st.reduce((a, x) => a + x.points, 0)).toBe(15);
    expect(nextRound(s)).toEqual({ ok: false, code: 'NOT_ALLOWED' });
  });

  it('Swiss from start to finish, then FINISHED', () => {
    let s = make('swiss', 7, 3);
    const rand = rng(1, 'flow');
    for (let r = 0; r < 3; r++) {
      expect(nextRound(s).ok).toBe(true);
      s = must(nextRound(s));
      expect(nextRound(s)).toEqual(r < 2 ? { ok: false, code: 'RESULTS_MISSING', data: { round: r + 1 } } : { ok: false, code: 'FINISHED' });
      playLastRound(s, rand, 'random');
    }
    expect(nextRound(s)).toEqual({ ok: false, code: 'FINISHED' });
    expect(standings(s)).toHaveLength(7);
  });

  it('knockouts from start to finish', () => {
    for (const format of ['ko', 'dko'] as const) {
      let s = make(format, 6);
      for (let m = s.matches.find((x) => x.games.some((g) => g.result === null)); m; m = s.matches.find((x) => x.games.some((g) => g.result === null))) {
        s = must(setResult(s, { match: m.id, game: m.games.findIndex((g) => g.result === null) + 1 }, '1-0'));
      }
      expect(placements(s)[0].rank).toBe(1);
      expect(placements(s).filter((p) => p.out === null)).toHaveLength(1);
    }
  });

  it('error codes', () => {
    expect(createTournament({ name: 'x', format: 'swiss', seed: 1, players: names(1) })).toEqual({ ok: false, code: 'TOO_FEW_PLAYERS' });
    expect(createTournament({ name: 'x', format: 'swiss', seed: -1, players: names(4) })).toEqual({ ok: false, code: 'BAD_INPUT' });
    expect(createTournament({ name: 'x', format: 'xx' as Format, seed: 1, players: names(4) })).toEqual({ ok: false, code: 'BAD_INPUT' });
    expect(createTournament({ name: 'x', format: 'ko', seed: 1, players: names(4), settings: { gamesPerMatch: 3 as 1 } })).toEqual({ ok: false, code: 'BAD_INPUT' });
    expect(createTournament({ name: 'x', format: 'swiss', seed: 1, players: names(10), settings: { rounds: 8 } })).toEqual({
      ok: false,
      code: 'SWISS_TOO_MANY_ROUNDS',
      data: { max: 7 },
    });
    const rr = make('rr', 4);
    expect(setResult(rr, { round: 9, board: 1 }, '1-0')).toEqual({ ok: false, code: 'UNKNOWN_GAME' });
    expect(setResult(rr, { match: 'W1-1', game: 1 }, '1-0')).toEqual({ ok: false, code: 'NOT_ALLOWED' });
    expect(setResult(rr, { round: 1, board: 1 }, 'x' as '1-0')).toEqual({ ok: false, code: 'BAD_INPUT' });
    expect(withdrawPlayer(rr, 99)).toEqual({ ok: false, code: 'UNKNOWN_PLAYER' });
    expect(setAbsent(rr, 1, 99, 0)).toEqual({ ok: false, code: 'BAD_INPUT' });
    expect(undoRound(rr)).toEqual({ ok: false, code: 'NOT_ALLOWED' });
    const sw = must(nextRound(make('swiss', 6, 3)));
    expect(withdrawPlayer(sw, 1, 0)).toEqual({ ok: false, code: 'ROUND_PAIRED', data: { round: 1 } });
    expect(setAbsent(sw, 1, 1, 0)).toEqual({ ok: false, code: 'ROUND_PAIRED', data: { round: 1 } });
  });

  it('late entry in round-robin and knockouts only before any result', () => {
    const rr = must(addLatePlayer(make('rr', 4), { name: 'P5' }));
    expect(rr.players).toHaveLength(5);
    expect(rr.rounds).toHaveLength(5);
    const played = must(setResult(make('ko', 4), { match: 'W1-1', game: 1 }, '1-0'));
    expect(addLatePlayer(played, { name: 'P5' })).toEqual({ ok: false, code: 'NOT_ALLOWED' });
  });

  it('plain JSON: survives a round trip, the version is checked', () => {
    let s = must(nextRound(make('swiss', 5, 2)));
    s = must(setAbsent(s, 2, 2, 0.5));
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    expect(must(parseTournament(JSON.parse(JSON.stringify(s))))).toEqual(s);
    expect(parseTournament({ ...s, v: 2 })).toEqual({ ok: false, code: 'BAD_VERSION', data: { v: 2 } });
    expect(parseTournament(null)).toEqual({ ok: false, code: 'BAD_STATE' });
    expect(parseTournament({ ...s, rounds: undefined })).toEqual({ ok: false, code: 'BAD_STATE' });
  });

  it('never changes the state it is given', () => {
    const run = (s: TournamentState, ops: Array<(x: TournamentState) => unknown>) => {
      deepFreeze(s);
      for (const op of ops) op(s);
    };
    const sw = must(nextRound(make('swiss', 6, 3)));
    run(sw, [
      (x) => setResult(x, { round: 1, board: 1 }, '1-0'),
      (x) => undoRound(x),
      (x) => addLatePlayer(x, { name: 'L' }),
      (x) => withdrawPlayer(x, 1),
      (x) => setAbsent(x, 1, 2, 0),
    ]);
    const done = structuredClone(sw);
    done.rounds[0].games.forEach((g) => (g.result = '1/2'));
    run(done, [(x) => nextRound(x), (x) => standings(x)]);
    run(make('rr', 5), [(x) => setResult(x, { round: 1, board: 1 }, '1-0'), (x) => withdrawPlayer(x, 1), (x) => setAbsent(x, 2, 1, 0), (x) => addLatePlayer(x, { name: 'L' })]);
    run(make('dko', 5), [(x) => setResult(x, { match: 'W1-2', game: 1 }, '0-1'), (x) => withdrawPlayer(x, 1), (x) => setAbsent(x, 2, 1, 0), (x) => placements(x)]);
  });

  it('the core has no randomness or clock of its own', () => {
    const dir = join(import.meta.dirname, '../../src/core/tournament');
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/Math\.random|Date\.now|new Date|performance\.now/);
    }
  });
});
