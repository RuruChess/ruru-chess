/** Tests: rules of Night Flight (the tactics race). */
import { describe, expect, it } from 'vitest';
import { owl } from '../src/core/play/owls.ts';
import { FLIGHT, RACE_LEVELS, flightTime, flownAt, raceLevelFor, steady, type RaceLevel } from '../src/core/race.ts';

describe('Νυχτερινή πτήση', () => {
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
});
