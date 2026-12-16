/**
 * Automatic saving of friend games and shared analyses (Settings, on by default): every finished game in a room
 * and every shared analysis has one key, and the key points to one database game. Saving again (automatically or
 * with Save) updates that game instead of adding a copy. Shared by the local server and the app (no DOM).
 */

export interface AutoSaved {
  dbId: string;
  gameId: number;
  /** last save (ms) */
  at: number;
  /**
   * the saved game's White, Black and Date as the database keeps them: an update in place happens only while the
   * row still has them (SQLite gives a permanently deleted game's id to the next new game)
   */
  white: string;
  black: string;
  date: string;
}
export type AutoSaveMap = Record<string, AutoSaved>;

/** how many keys the server remembers (newest first) */
export const AUTOSAVE_KEEP = 500;

/** "game:<host>/<room>/<game number>" or "analysis:<host>/<room>" */
export const AUTOSAVE_KEY_RE = /^(?:game:[a-z0-9.:-]{1,100}\/[a-z2-9]{8}\/\d{1,4}|analysis:[a-z0-9.:-]{1,100}\/[a-z2-9]{8})$/;

/** Host of a relay address ("https://play.ruruchess.com" → "play.ruruchess.com"). */
export function hostOf(server: string): string {
  try {
    return new URL(server).host.toLowerCase() || 'local';
  } catch {
    return 'local';
  }
}

/** Key of a finished game in a room (`game` is the room's game number, a rematch is a new key). */
export const gameSaveKey = (server: string, room: string, game: number): string => `game:${hostOf(server)}/${room}/${game}`;

/** Key of a shared analysis. */
export const analysisSaveKey = (server: string, room: string): string => `analysis:${hostOf(server)}/${room}`;

/** Is the database row (its headers) still the game this key saved? */
export function sameGame(rec: AutoSaved, headers: Record<string, string> | null | undefined): boolean {
  if (!headers) return false;
  return (headers.White ?? '') === rec.white && (headers.Black ?? '') === rec.black && (headers.Date ?? '') === rec.date;
}

/** Keeps the newest `keep` entries. */
export function pruneAutoSaves(map: AutoSaveMap, keep = AUTOSAVE_KEEP): AutoSaveMap {
  const entries = Object.entries(map);
  if (entries.length <= keep) return map;
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, keep));
}

/** Reads a stored map, dropping anything malformed. */
export function cleanAutoSaves(v: unknown): AutoSaveMap {
  const out: AutoSaveMap = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, r] of Object.entries(v as Record<string, unknown>)) {
    const o = r as Partial<AutoSaved> | null;
    if (!AUTOSAVE_KEY_RE.test(k) || !o || typeof o.dbId !== 'string' || !Number.isInteger(o.gameId) || typeof o.at !== 'number') continue;
    if (typeof o.white !== 'string' || typeof o.black !== 'string' || typeof o.date !== 'string') continue;
    out[k] = { dbId: o.dbId, gameId: o.gameId as number, at: o.at, white: o.white, black: o.black, date: o.date };
  }
  return out;
}
