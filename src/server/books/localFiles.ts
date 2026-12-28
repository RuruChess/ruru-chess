/**
 * Safe local PDF / EPUB book discovery for Ruru Assistant ("Study a book" beside the board).
 * Scans only standard user folders (`quickFolders()`) and non-temp parent folders of existing library entries,
 * and serves discovered files through ephemeral in-memory tokens (never accepting arbitrary client paths).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Library } from '../library.ts';
import { quickFolders } from '../paths.ts';

export interface LocalBookFile {
  path: string;
  name: string;
  folder: string;
  ext: '.pdf' | '.epub';
  size: number;
  mtimeMs: number;
  chessFolder: boolean;
}

const MAX_SCAN_FILES = 2000;
const MAX_DEPTH = 2;
const MAX_TOKENS = 80;
const CHESS_FOLDER_RE = /chess|σκακ|σκάκ|βιβλ|books?|endgame|opening|tactic|repertoire/i;
const SKIP_DIR_RE = /^(?:\.|node_modules|__pycache__|windows|appdata|program files|cache|temp|tmp)$/i;

const tokens = new Map<string, { path: string; name: string; ext: '.pdf' | '.epub' }>();

function normText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function isTempDir(dir: string): boolean {
  const low = path.resolve(dir).toLowerCase();
  const tmp = path.resolve(os.tmpdir()).toLowerCase();
  return low.startsWith(tmp) || /[\\/]temp[\\/]/i.test(low);
}

function collectRoots(lib: Library): string[] {
  const seen = new Set<string>();
  const roots: string[] = [];
  const add = (dir: string | undefined) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    const key = resolved.toLowerCase();
    if (seen.has(key) || isTempDir(resolved)) return;
    try {
      if (!fs.statSync(resolved).isDirectory()) return;
    } catch {
      return;
    }
    seen.add(key);
    roots.push(resolved);
  };

  for (const q of quickFolders()) add(q.path);
  // Also include non-temp source folders from already-imported user databases/books
  for (const e of lib.entries) {
    if (e.source?.path) add(path.dirname(e.source.path));
  }
  return roots;
}

/** Scan safe user folders (depth <= 2) for local PDF and EPUB books, prioritizing chess folders. */
export function scanLocalBookFiles(lib: Library): LocalBookFile[] {
  const roots = collectRoots(lib);
  const seenFiles = new Set<string>();
  const out: LocalBookFile[] = [];

  const walk = (dir: string, depth: number) => {
    if (out.length >= MAX_SCAN_FILES || depth > MAX_DEPTH) return;
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      if (out.length >= MAX_SCAN_FILES) break;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!SKIP_DIR_RE.test(ent.name) && depth < MAX_DEPTH) walk(full, depth + 1);
        continue;
      }
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (ext !== '.pdf' && ext !== '.epub') continue;
      const key = path.resolve(full).toLowerCase();
      if (seenFiles.has(key)) continue;
      seenFiles.add(key);
      try {
        const st = fs.statSync(full);
        if (st.size <= 0 || st.size > 512 * 1024 * 1024) continue;
        const folder = path.basename(dir);
        out.push({
          path: full,
          name: ent.name,
          folder,
          ext,
          size: st.size,
          mtimeMs: st.mtimeMs,
          chessFolder: CHESS_FOLDER_RE.test(dir) || CHESS_FOLDER_RE.test(ent.name),
        });
      } catch {
        // skip unreadable file
      }
    }
  };

  for (const r of roots) walk(r, 0);

  out.sort((a, b) => {
    if (a.chessFolder !== b.chessFolder) return a.chessFolder ? -1 : 1;
    return b.mtimeMs - a.mtimeMs;
  });
  return out;
}

const BOOK_QUERY_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'in', 'to', 'for', 'with', 'on', 'at', 'by', 'from', 'my',
  'book', 'books', 'pdf', 'epub', 'file', 'chess', 'study', 'read', 'open',
  'ενα', 'εναν', 'μια', 'το', 'τη', 'την', 'τα', 'του', 'της', 'των', 'και', 'η', 'με', 'σε', 'στο', 'στη', 'στην', 'απο', 'για', 'μου',
  'βιβλιο', 'βιβλια', 'σκακι', 'σκακιου', 'σκακιστικο', 'αρχειο', 'μελετη', 'διπλα', 'ανοιξε',
]);

/** Match a local PDF/EPUB file by optional query (accent-insensitive, stopword-aware token match). */
export function findLocalBookFile(
  lib: Library,
  query?: string,
): { match: LocalBookFile | null; candidates: LocalBookFile[] } {
  const all = scanLocalBookFiles(lib);
  const q = normText(query ?? '');
  if (!q) {
    return { match: all[0] ?? null, candidates: all.slice(0, 12) };
  }

  const allWords = q.split(/[^\p{L}\d]+/u).filter((w) => w.length >= 2);
  const distinctive = allWords.filter((w) => !BOOK_QUERY_STOPWORDS.has(w));
  // Purely generic query like "chess book pdf" -> pick the top chess folder book
  if (!distinctive.length) {
    return { match: all[0] ?? null, candidates: all.slice(0, 12) };
  }

  const minHits = distinctive.length >= 2 ? Math.ceil(distinctive.length * 0.5) : 1;
  const scored = all
    .map((f) => {
      const hay = normText(f.name);
      let score = 0;
      if (hay.includes(q)) {
        score += 100;
      } else {
        let hits = 0;
        for (const w of distinctive) if (hay.includes(w)) hits++;
        if (hits >= minHits) {
          score += hits === distinctive.length ? 75 : Math.round((hits / distinctive.length) * 55);
        }
      }
      if (score > 0 && f.chessFolder) score += 10;
      return { f, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.f.mtimeMs - a.f.mtimeMs);

  return {
    match: scored[0]?.f ?? null,
    candidates: (scored.length ? scored.map((x) => x.f) : all).slice(0, 12),
  };
}

/** Register an ephemeral read-only download token for a server-discovered PDF/EPUB file. */
export function registerLocalBookToken(file: Pick<LocalBookFile, 'path' | 'name' | 'ext'>): string {
  for (const [tok, entry] of tokens) {
    if (entry.path === file.path) return tok;
  }
  const token = crypto.randomBytes(12).toString('hex');
  tokens.set(token, { path: file.path, name: file.name, ext: file.ext });
  while (tokens.size > MAX_TOKENS) {
    const oldest = tokens.keys().next().value;
    if (oldest === undefined) break;
    tokens.delete(oldest);
  }
  return token;
}

export function resolveLocalBookToken(token: string): { path: string; name: string; ext: '.pdf' | '.epub' } | null {
  const hit = tokens.get(token);
  if (!hit) return null;
  try {
    if (!fs.statSync(hit.path).isFile()) return null;
  } catch {
    return null;
  }
  return hit;
}
