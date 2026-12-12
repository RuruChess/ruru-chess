/**
 * Λεξικό ονομάτων παικτών της «Κεφαλίδας»: «Επώνυμο, Όνομα» ανά γραμμή, διαβάζεται μία φορά (ξανά μόνο όταν αλλάξει)
 * και το ευρετήριό του (nameMatch.ts) μένει στη μνήμη. Χωρίς ρύθμιση `namesPath` το ενσωματωμένο
 * (src/data/players.txt: οι σκακιστές του Wikidata, CC0, από το scripts/players-from-wikidata.ts)· με ρύθμιση, ένα
 * αρχείο κειμένου του χρήστη, που μένει εκεί που είναι (η εφαρμογή δεν το αντιγράφει).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNameIndex, matchName, splitPair, type NameIndex, type NameMatch } from '../core/nameMatch.ts';

/** το ενσωματωμένο λεξικό */
export const BUILTIN_NAMES = fileURLToPath(new URL('../data/players.txt', import.meta.url));

/** Το αρχείο του λεξικού για τη ρύθμιση `namesPath` (κενή: το ενσωματωμένο). */
export function namesFile(setting: string): string {
  return setting || BUILTIN_NAMES;
}

/** το μεγαλύτερο αρχείο λεξικού που διαβάζεται */
const MAX_NAMES_FILE = 64 * 1024 * 1024;

/** Κείμενο από τα bytes: UTF-8 (με ή χωρίς BOM), UTF-16 με BOM, αλλιώς Windows-1252. */
export function decodeText(buf: Buffer): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

export interface NamesStatus {
  configured: boolean;
  /** το ενσωματωμένο λεξικό (χωρίς ρύθμιση) */
  builtIn?: boolean;
  /** το όνομα του αρχείου */
  name?: string;
  /** πόσοι παίκτες */
  players?: number;
  error?: string;
}

let cache: { file: string; mtime: number; size: number; index: NameIndex } | null = null;

/** Το ευρετήριο του αρχείου `file` (από τη μνήμη, αν το αρχείο δεν άλλαξε)· σφάλμα αν δεν διαβάζεται. */
export function namesIndex(file: string): NameIndex {
  const st = fs.statSync(file);
  if (!st.isFile()) throw new Error('Δεν είναι αρχείο');
  if (st.size > MAX_NAMES_FILE) throw new Error(`Το αρχείο είναι πολύ μεγάλο (το όριο είναι ${MAX_NAMES_FILE / 1024 / 1024} MB)`);
  if (cache && cache.file === file && cache.mtime === st.mtimeMs && cache.size === st.size) return cache.index;
  cache = null;
  const index = buildNameIndex(decodeText(fs.readFileSync(file)).split(/\r?\n/));
  cache = { file, mtime: st.mtimeMs, size: st.size, index };
  return index;
}

/**
 * Η κατάσταση του λεξικού της ρύθμισης `setting` (κενή: το ενσωματωμένο), και το φορτώνει, για να είναι έτοιμο στην
 * πρώτη αντιστοίχιση.
 */
export function namesStatus(setting: string): NamesStatus {
  const file = namesFile(setting);
  const which = setting ? { configured: true, name: path.basename(file) } : { configured: true, builtIn: true, name: 'Wikidata' };
  try {
    return { ...which, players: namesIndex(file).size };
  } catch (e) {
    return { ...which, error: (e as Error).message };
  }
}

/** Τα ονόματα στο λεξικό της ρύθμισης `setting` (κενή: το ενσωματωμένο). */
export function matchNames(setting: string, names: readonly string[]): NameMatch[] {
  const index = namesIndex(namesFile(setting));
  return names.map((n) => matchName(index, n));
}

/** Γραμμές με δύο παίκτες χωρίς διαχωριστικό (nameMatch.ts: `splitPair`), με το λεξικό της ρύθμισης `setting`. */
export function splitPairs(setting: string, lines: readonly string[]): ReturnType<typeof splitPair>[] {
  if (!lines.length) return [];
  const index = namesIndex(namesFile(setting));
  return lines.map((l) => splitPair(index, l));
}
