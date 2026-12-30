/** Tests: rules of Night Flight (solo and friends tactics race). */
import { describe, expect, it } from 'vitest';
import { owl } from '../src/core/play/owls.ts';
import {
  FLIGHT,
  RACE_COUNTDOWN_MS,
  RACE_LEVELS,
  RACE_MAX_PUZZLES,
  RACE_MIN_PUZZLES,
  REST_MS,
  clampRaceCount,
  cleanRacePuzzles,
  createRaceState,
  finishRace,
  flightTime,
  flownAt,
  joinRace,
  parseRaceLink,
  raceBots,
  raceLevelFor,
  raceStandings,
  raceStateView,
  raceTarget,
  recordRaceMiss,
  recordRaceSolve,
  resetRaceRound,
  settleRace,
  startRace,
  steady,
  type RaceLevel,
  type RacePuzzle,
  type RaceRoomState,
} from '../src/core/race.ts';

const SAMPLE_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
const makePuzzles = (n: number, prefix = 'p'): RacePuzzle[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i + 1}`,
    fen: SAMPLE_FEN,
    moves: ['h5f7'],
    rating: 1200 + i * 20,
    color: 'white',
  }));

describe('Νυχτερινή πτήση', () => {
  it('σόλο με 1 ως 7 κουκουβάγιες: πρώτη αυτή του επιπέδου, όλες διαφορετικές, η πιο δυνατή πιο γρήγορη', () => {
    for (const level of ['easy', 'medium', 'hard'] as RaceLevel[]) {
      expect(raceBots(level, 1)).toEqual([{ owl: RACE_LEVELS[level].owl, pace: RACE_LEVELS[level].pace }]);
      const bots = raceBots(level, 7);
      expect(new Set(bots.map((b) => b.owl)).size).toBe(7);
      const byElo = [...bots].sort((a, b) => owl(a.owl).elo - owl(b.owl).elo).map((b) => b.pace);
      expect(byElo).toEqual([...byElo].sort((a, b) => b - a));
    }
    expect(raceBots('medium', 3)).toHaveLength(3);
    expect([0, 99, 'x'].map((n) => raceBots('easy', n as number).length)).toEqual([1, 7, 1]);
  });

  it('μια κουκουβάγια με σταθερό ρυθμό προχωρά ομαλά ως το φεγγάρι και σταματά εκεί', () => {
    const splits = steady(10_000);
    expect(splits).toHaveLength(FLIGHT);
    expect(flownAt(splits, 0)).toBe(0);
    expect(flownAt(splits, 5000)).toBeCloseTo(0.5 / FLIGHT);
    expect(flownAt(splits, 10_000)).toBeCloseTo(1 / FLIGHT);
    expect(flownAt(splits, 10_000 * FLIGHT)).toBe(1);
    expect(flownAt(splits, 1e9)).toBe(1);
  });

  it('το ρεκόρ ξαναπετά όπως έγινε: γρήγορα και αργά κομμάτια', () => {
    const splits = [1000, 9000, ...Array.from({ length: FLIGHT - 2 }, (_, i) => 10_000 + i * 1000)];
    expect(flownAt(splits, 500)).toBeCloseTo(0.5 / FLIGHT);
    expect(flownAt(splits, 5000)).toBeCloseTo(1.5 / FLIGHT);
    // a flight that stopped halfway stays where it was
    expect(flownAt([1000, 2000], 60_000)).toBeCloseTo(2 / FLIGHT);
  });

  it('τα επίπεδα: ίδιο πλήθος από κάθε βαθμό, από τα εύκολα στα δύσκολα, με υπαρκτή κουκουβάγια', () => {
    const levels = Object.values(RACE_LEVELS);
    for (const l of levels) {
      expect(FLIGHT % l.ratings.length).toBe(0);
      expect([...l.ratings].sort((a, b) => a - b)).toEqual(l.ratings);
      expect(owl(l.owl).id).toBe(l.owl);
    }
    const suited = [600, 1099, 1100, 1649, 1650, 2400].map(raceLevelFor);
    expect(suited).toEqual<RaceLevel[]>(['easy', 'easy', 'medium', 'medium', 'hard', 'hard']);
  });

  it('χρόνος πτήσης', () => {
    expect(flightTime(0)).toBe('0:00.0');
    expect(flightTime(65_349)).toBe('1:05.3');
    expect(flightTime(59_960)).toBe('1:00.0');
    expect(flightTime(605_000)).toBe('10:05.0');
  });

  it('επικύρωση puzzles και link αγώνα με φίλους', () => {
    const good = makePuzzles(FLIGHT);
    expect(cleanRacePuzzles(good, FLIGHT, FLIGHT)).toHaveLength(FLIGHT);
    expect(cleanRacePuzzles(good.slice(0, FLIGHT - 1), FLIGHT, FLIGHT)).toBeNull();
    expect(cleanRacePuzzles([{ ...good[0], fen: 'bad fen' }], 1, 5)).toBeNull();
    expect(cleanRacePuzzles([{ ...good[0], moves: ['nope'] }], 1, 5)).toBeNull();
    expect(cleanRacePuzzles([{ ...good[0], color: 'red' }], 1, 5)).toBeNull();

    expect(parseRaceLink('https://play.ruruchess.com/r/abcd2345')).toBe('abcd2345');
    expect(parseRaceLink('  ABCD 2345 ')).toBe('abcd2345');
    expect(parseRaceLink('abcd-2345')).toBe('abcd2345');
    expect(parseRaceLink('bad!')).toBeNull();
  });

  it('αγώνας με φίλους: κρυφά puzzles στο lobby, rest μετά από λάθος, αυτόματος τερματισμός και κατάταξη', () => {
    const puzzles = makePuzzles(FLIGHT);
    const spare = makePuzzles(4, 's');
    let st = createRaceState('abcd2345', 'Host', 'medium', puzzles, spare);
    st.players[0].online = true;
    st.players.push({ pid: 'g1', name: 'Anna', owl: 'chick', online: true, solved: 0, splits: [], errors: 0, restUntil: 0, finishedMs: null });

    // puzzles stay hidden while in lobby
    expect(raceStateView(st).puzzles).toEqual([]);
    expect(raceStateView(st).spare).toEqual([]);

    const T0 = 1_000_000;
    st = startRace(st, T0)!;
    expect(st.phase).toBe('fly');
    expect(st.startedAt).toBe(T0 + RACE_COUNTDOWN_MS);
    expect(raceStateView(st).puzzles).toHaveLength(FLIGHT);

    // solve before countdown finishes is ignored
    expect(recordRaceSolve(st, 'h', 1, 0, T0 + 1000)).toBeNull();

    // Anna makes a mistake at +1s -> 5s rest
    const start = st.startedAt;
    st = recordRaceMiss(st, 'g1', 1, 0, start + 1000)!;
    expect(st.players[1].errors).toBe(1);
    expect(st.players[1].restUntil).toBe(1000 + REST_MS);
    // cannot solve while resting
    expect(recordRaceSolve(st, 'g1', 1, 0, start + 3000)).toBeNull();
    // can solve once rest ends
    st = recordRaceSolve(st, 'g1', 1, 0, start + 1000 + REST_MS)!;
    expect(st.players[1].solved).toBe(1);
    // wrong puzzle index is rejected
    expect(recordRaceSolve(st, 'g1', 1, 0, start + 8000)).toBeNull();
    expect(recordRaceSolve(st, 'g1', 1, 5, start + 8000)).toBeNull();

    // Host finishes all 12 puzzles first
    for (let i = 0; i < FLIGHT; i++) {
      st = recordRaceSolve(st, 'h', 1, i, start + (i + 1) * 2000)!;
    }
    expect(st.players[0].finishedMs).toBe(FLIGHT * 2000);
    // Anna is still flying so the race is still open
    expect(st.phase).toBe('fly');

    // Anna finishes the remaining 11 puzzles -> race closes automatically
    for (let i = 1; i < FLIGHT; i++) {
      st = recordRaceSolve(st, 'g1', 1, i, start + 10_000 + i * 3000)!;
    }
    expect(st.phase).toBe('over');
    expect(raceStandings(st.players).map((p) => p.pid)).toEqual(['h', 'g1']);

    // New round resets everyone and goes back to lobby
    const next = resetRaceRound(st, 'hard', makePuzzles(FLIGHT, 'n'), makePuzzles(2, 'ns'));
    expect(next.round).toBe(2);
    expect(next.phase).toBe('lobby');
    expect(next.level).toBe('hard');
    expect(next.players.every((p) => p.solved === 0 && p.finishedMs === null)).toBe(true);

    // Host can end a running race early
    const started2 = startRace(next, start + 200_000)!;
    const ended2 = finishRace(started2, start + 220_000)!;
    expect(ended2.phase).toBe('over');
  });

  it('αγώνας με φίλους: ποιοι πετούν, επιστροφή με την ίδια κουκουβάγια, τέλος χωρίς όσους έφυγαν', () => {
    const gone = (x: RaceRoomState, pid: string) => ({ ...x, players: x.players.map((p) => (p.pid === pid ? { ...p, online: false } : p)) });
    let st = joinRace(createRaceState('abcd2345', 'Host', 'easy', makePuzzles(FLIGHT), makePuzzles(4, 's')), 'h', 'Host');
    for (const [pid, name] of [['g1', 'Anna'], ['g2', 'Bill'], ['g3', 'Cleo']]) st = joinRace(st, pid, name);
    expect(new Set(st.players.map((p) => p.owl)).size).toBe(4);

    // Cleo left before the start: the others fly without her, and she can still come back
    st = startRace(gone(st, 'g3'), 0)!;
    expect(st.players.map((p) => p.pid)).toEqual(['h', 'g1', 'g2']);
    const at = st.startedAt;
    expect(joinRace(st, 'g3', 'Cleo').players.at(-1)).toMatchObject({ pid: 'g3', solved: 0, online: true });

    // a lost connection does not end the race: Bill comes back to the same owl and the same place
    st = recordRaceSolve(st, 'g2', 1, 0, at + 1000)!;
    const owlOfBill = st.players[2].owl;
    st = gone(st, 'g2');
    expect(settleRace(st, at + 2000, true).phase).toBe('fly');
    for (const pid of ['h', 'g1']) for (let i = 0; i < FLIGHT; i++) st = recordRaceSolve(st, pid, 1, i, at + (i + 2) * 1000)!;
    expect(st.phase).toBe('fly');
    expect(joinRace(st, 'g2', 'Bill').players[2]).toMatchObject({ owl: owlOfBill, solved: 1, online: true });

    // but nobody waits for him for ever
    expect(settleRace(joinRace(st, 'g2', 'Bill'), at + 60_000, true).phase).toBe('fly');
    expect(settleRace(st, at + 60_000, true)).toMatchObject({ phase: 'over', endedAt: at + 60_000 });
  });

  it('ελεύθερος αριθμός ασκήσεων (3 έως 50) και αγώνας 8 φίλων ταυτόχρονα', () => {
    expect(clampRaceCount(1)).toBe(RACE_MIN_PUZZLES);
    expect(clampRaceCount(99)).toBe(RACE_MAX_PUZZLES);
    expect(clampRaceCount(20)).toBe(20);
    expect(clampRaceCount('bad')).toBe(FLIGHT);
    expect(steady(5000, 5)).toEqual([5000, 10_000, 15_000, 20_000, 25_000]);
    expect(flownAt(steady(5000, 5), 10_000, 5)).toBeCloseTo(2 / 5);
    expect(flownAt(steady(5000, 5), 25_000, 5)).toBe(1);

    // 5-puzzle race with 8 players simultaneously
    const puzzles5 = makePuzzles(5);
    const spare = makePuzzles(6, 's');
    expect(cleanRacePuzzles(puzzles5, RACE_MIN_PUZZLES, RACE_MAX_PUZZLES)).toHaveLength(5);
    expect(cleanRacePuzzles(makePuzzles(50), RACE_MIN_PUZZLES, RACE_MAX_PUZZLES)).toHaveLength(50);

    let st = joinRace(createRaceState('race8888', 'Host', 'medium', puzzles5, spare), 'h', 'Host');
    for (let i = 1; i <= 7; i++) st = joinRace(st, `g${i}`, `Player ${i}`);
    expect(st.players).toHaveLength(8);
    expect(new Set(st.players.map((p) => p.owl)).size).toBe(8);
    // Lobby hides puzzles but exposes target = 5
    expect(raceStateView(st).puzzles).toEqual([]);
    expect(raceTarget(raceStateView(st))).toBe(5);

    const T0 = 500_000;
    st = startRace(st, T0)!;
    const start = st.startedAt;
    // g3 finishes all 5 puzzles fastest
    for (let i = 0; i < 5; i++) st = recordRaceSolve(st, 'g3', 1, i, start + (i + 1) * 1000)!;
    expect(st.players.find((p) => p.pid === 'g3')?.finishedMs).toBe(5000);
    // Solving puzzle index 5 (6th) is rejected because target is 5
    expect(recordRaceSolve(st, 'g3', 1, 5, start + 6000)).toBeNull();
    // Host solves 3, g1 solves 2
    for (let i = 0; i < 3; i++) st = recordRaceSolve(st, 'h', 1, i, start + (i + 1) * 1500)!;
    for (let i = 0; i < 2; i++) st = recordRaceSolve(st, 'g1', 1, i, start + (i + 1) * 2000)!;

    const order = raceStandings(st.players);
    expect(order[0].pid).toBe('g3');
    expect(order[1].pid).toBe('h');
    expect(order[2].pid).toBe('g1');

    // Rematch changes target from 5 to 20
    const round2 = resetRaceRound(st, 'hard', makePuzzles(20, 'r2'), spare);
    expect(round2.round).toBe(2);
    expect(raceTarget(round2)).toBe(20);
    expect(round2.players.every((p) => p.solved === 0 && p.finishedMs === null)).toBe(true);
  });
});
