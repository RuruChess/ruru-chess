/**
 * Night Flight, the tactics race of the owls: everyone has the same number of puzzles to solve, and each solved puzzle
 * brings an owl closer to the moon. A missed one gives nothing and costs a short rest, while its solution is shown.
 */

/** Puzzles to solve on the way to the moon. */
export const FLIGHT = 12;
/** Rest after a mistake (ms). */
export const REST_MS = 5000;

export type RaceLevel = 'easy' | 'medium' | 'hard';

/** Ratings of the puzzles of a level (as many of each, from easier to harder), and the owl that sets the pace: how long it takes for a puzzle (ms). */
export const RACE_LEVELS: Record<RaceLevel, { ratings: number[]; owl: string; pace: number }> = {
  easy: { ratings: [650, 750, 850, 950], owl: 'chick', pace: 9000 },
  medium: { ratings: [1150, 1250, 1350, 1450], owl: 'student', pace: 14_000 },
  hard: { ratings: [1700, 1850, 2000, 2150], owl: 'expert', pace: 24_000 },
};

/** The level that suits a puzzle rating. */
export const raceLevelFor = (rating: number): RaceLevel => (rating < 1100 ? 'easy' : rating < 1650 ? 'medium' : 'hard');

/** When an owl with a steady pace solves each puzzle (ms from the start). */
export const steady = (pace: number): number[] => Array.from({ length: FLIGHT }, (_, i) => (i + 1) * pace);

/** Where an owl was `ms` after the start (0 to 1), from the moments it solved its puzzles; from one to the next it flies steadily. */
export function flownAt(splits: readonly number[], ms: number): number {
  const solved = splits.filter((s) => s <= ms).length;
  if (solved >= FLIGHT) return 1;
  const from = solved ? splits[solved - 1] : 0;
  const next = splits[solved];
  return (solved + (next === undefined ? 0 : (ms - from) / (next - from))) / FLIGHT;
}

/** Time of a flight: "1:05.3". */
export function flightTime(ms: number): string {
  const tenths = Math.max(0, Math.round(ms / 100));
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}
