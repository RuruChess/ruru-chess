/**
 * Λεξικό ονομάτων παικτών της «Κεφαλίδας» (ρύθμιση `namesPath`): ένα αρχείο κειμένου του χρήστη, «Επώνυμο, Όνομα» ανά
 * γραμμή, διαβάζεται μία φορά (ξανά μόνο όταν αλλάξει) και το ευρετήριό του (nameMatch.ts) μένει στη μνήμη. Το αρχείο
 * μένει εκεί που είναι: η εφαρμογή δεν το αντιγράφει και δεν έχει δικό της.
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildNameIndex, matchName, splitPair, type NameIndex, type NameMatch } from '../core/nameMatch.ts';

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

/** Η κατάσταση του λεξικού της ρύθμισης (και το φορτώνει, για να είναι έτοιμο στην πρώτη αντιστοίχιση). */
export function namesStatus(file: string): NamesStatus {
  if (!file) return { configured: false };
  try {
    return { configured: true, name: path.basename(file), players: namesIndex(file).size };
  } catch (e) {
    return { configured: true, name: path.basename(file), error: (e as Error).message };
  }
}

/** Τα ονόματα στο λεξικό της ρύθμισης (κενή λίστα χωρίς λεξικό). */
export function matchNames(file: string, names: readonly string[]): NameMatch[] {
  if (!file) return [];
  const index = namesIndex(file);
  return names.map((n) => matchName(index, n));
}

/** Γραμμές με δύο παίκτες χωρίς διαχωριστικό (nameMatch.ts: `splitPair`), με το λεξικό του αρχείου `file`. */
export function splitPairs(file: string, lines: readonly string[]): ReturnType<typeof splitPair>[] {
  if (!file) return [];
  const index = namesIndex(file);
  return lines.map((l) => splitPair(index, l));
}
