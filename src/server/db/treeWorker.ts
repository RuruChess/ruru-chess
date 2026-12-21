/**
 * Dedicated read-only worker for Opening Tree (`/api/db/:id/tree`) and Reference Games
 * (`/api/db/:id/position-games`) so disk/SQLite I/O never blocks the main HTTP/WebSocket loop
 * and is isolated from long-running sorts/duplicate scans in `queryWorker.ts`.
 */
import fs from 'node:fs';
import os from 'node:os';
import { parentPort } from 'node:worker_threads';
import { Position, START_FEN } from '../../core/chess.ts';
import { replayMainline, tokenToMove } from '../../core/codec.ts';
import { PositionIndex } from './posindex.ts';
import { GameDatabase } from './store.ts';

export interface TreeMoveResult {
  san: string;
  uci: string;
  games: number;
  w: number;
  d: number;
  l: number;
  score: number;
  elo: number;
  perf: number;
  year: number;
}

export interface TreeResult {
  indexed: boolean;
  stale?: boolean;
  total: number;
  moves: TreeMoveResult[];
  maxPly?: number;
}

export interface RefGameResult {
  id: number;
  white: string;
  black: string;
  welo: number;
  belo: number;
  result: number;
  date: number;
  event: string;
  next: string[];
}

export interface PositionGamesResult {
  total: number;
  games: RefGameResult[];
  /** True when the position is deeper than index maxPly with zero indexed hits. */
  limited?: boolean;
  /** True when the DB has no valid index and the caller must supply fallback scan IDs if desired. */
  needsScan?: boolean;
}

export type WorkerMsg =
  | { id: number; op: 'tree'; file: string; fen: string }
  | { id: number; op: 'position-games'; file: string; fen: string; limit: number; candidateIds?: Int32Array; candidateTotal?: number }
  | { type: 'close'; reqId: number; file: string };

const DB_FILE_RE = /\.(kbdb|skdb)$/i;
const baseOf = (file: string) => file.replace(DB_FILE_RE, '');

/** Scale SQLite reader cache to system RAM: 64 MB on 8 GB Macs, up to 128 MB on 16+ GB systems. */
const READER_CACHE_KB = Math.min(131072, Math.max(32768, Math.floor(os.totalmem() / 1024 / 128)));

/** Pure tree computation (exported for direct unit testing as well as worker execution). */
export function computeTree(db: GameDatabase, index: PositionIndex | null, fen: string): TreeResult {
  const pos = Position.fromFen(fen || START_FEN);
  const stale = db.getMeta('indexStale') === '1';
  if (!index) return { indexed: false, total: 0, moves: [] };
  const pre = index.tree(pos.hashHi, pos.hashLo);
  let total = 0;
  let moves: Array<{ token: number; games: number; w: number; d: number; l: number; elo: number; oppElo: number; year: number }>;
  if (pre) {
    moves = pre.moves;
    total = index.count(pos.hashHi, pos.hashLo);
  } else {
    const { ids } = index.gameIds(pos.hashHi, pos.hashLo, 5000);
    const batch = db.treeFallbackBatch(ids);
    total = batch.length;
    const agg = new Map<
      number,
      { token: number; games: number; w: number; d: number; l: number; eloSum: number; eloN: number; oppSum: number; oppN: number; year: number }
    >();
    const p = new Position();
    for (const row of batch) {
      let next = -1;
      replayMainline(row.tokens, p, row.fen, (pp, _ply, nx) => {
        if (pp.hashHi === pos.hashHi && pp.hashLo === pos.hashLo) {
          next = nx;
          return true;
        }
        return false;
      });
      if (next < 0 || next === 0xffff) continue;
      let a = agg.get(next);
      if (!a) agg.set(next, (a = { token: next, games: 0, w: 0, d: 0, l: 0, eloSum: 0, eloN: 0, oppSum: 0, oppN: 0, year: 0 }));
      a.games++;
      if (row.result === 1) a.w++;
      else if (row.result === 2) a.d++;
      else if (row.result === 3) a.l++;
      const own = pos.turn === 0 ? row.welo : row.belo;
      const opp = pos.turn === 0 ? row.belo : row.welo;
      if (own) {
        a.eloSum += own;
        a.eloN++;
      }
      if (opp) {
        a.oppSum += opp;
        a.oppN++;
      }
      a.year = Math.max(a.year, Math.floor(row.date / 10000));
    }
    moves = [...agg.values()]
      .map((a) => ({
        token: a.token,
        games: a.games,
        w: a.w,
        d: a.d,
        l: a.l,
        elo: a.eloN ? Math.round(a.eloSum / a.eloN) : 0,
        oppElo: a.oppN ? Math.round(a.oppSum / a.oppN) : 0,
        year: a.year,
      }))
      .sort((x, y) => y.games - x.games);
  }
  const out = moves.map((m) => {
    const mv = tokenToMove(pos, m.token);
    const legal = pos.board[mv & 0x7f] !== 0 && pos.isLegalPseudo(mv);
    const score = m.games ? (pos.turn === 0 ? m.w + m.d / 2 : m.l + m.d / 2) / m.games : 0;
    return {
      san: legal ? pos.san(mv) : '?',
      uci: legal ? pos.moveToUci(mv) : '',
      games: m.games,
      w: m.w,
      d: m.d,
      l: m.l,
      score,
      elo: m.elo,
      perf: m.oppElo ? Math.round(m.oppElo + Math.max(-800, Math.min(800, 800 * (score - 0.5)))) : 0,
      year: m.year,
    };
  });
  return { indexed: true, stale, total, moves: out.filter((m) => m.uci), maxPly: index.maxPly };
}

/**
 * Pure position-games ranking + continuation builder (exported for unit testing).
 * Uses a two-stage query: compact numeric ranking on up to 6,000 candidates (no JOINs),
 * then a single 5-way JOIN + batched move fetch for only the top `limit` (default 40) games.
 */
export function computePositionGames(
  db: GameDatabase,
  index: PositionIndex | null,
  fen: string,
  limit: number,
  candidateIds?: Int32Array,
  candidateTotal?: number,
): PositionGamesResult {
  const pos = Position.fromFen(fen || START_FEN);
  const ply = (pos.fullmove - 1) * 2 + pos.turn;
  const fromEnd = !db.isNewestFirst();
  let ids: Int32Array;
  let total: number;
  if (candidateIds) {
    total = candidateTotal ?? candidateIds.length;
    ids = fromEnd ? candidateIds.subarray(Math.max(0, candidateIds.length - 6000)) : candidateIds.subarray(0, 6000);
  } else if (index) {
    // Use the existing index even when `indexStale === '1'` (matching `computeTree`): avoids
    // triggering a full-database move scan on every move after a single edit on large databases.
    ({ ids, total } = index.edgeGameIds(pos.hashHi, pos.hashLo, 6000, fromEnd));
    if (total === 0 && ply >= index.maxPly) {
      return { total: 0, games: [], limited: true };
    }
  } else {
    return { total: 0, games: [], needsScan: true };
  }
  if (!ids.length) return { total, games: [] };

  const strong = (g: { welo: number; belo: number }) => Math.min(g.welo, g.belo) >= 2400;
  const candidates = db.rankCandidates(ids);
  candidates.sort(
    (a, b) =>
      Number(strong(b)) - Number(strong(a)) ||
      (strong(a) ? b.date - a.date : b.welo + b.belo - (a.welo + a.belo) || b.date - a.date),
  );
  const topIds = candidates.slice(0, limit).map((c) => c.id);
  const rows = db.rows(topIds);
  const movesMap = db.moveDataBatch(topIds);
  const scratch = new Position();
  const games: RefGameResult[] = rows.map((g) => {
    const next: string[] = [];
    const md = movesMap.get(g.id);
    let found = false;
    if (md) {
      replayMainline(md.tokens, scratch, md.fen, (pp, _ply, tk) => {
        if (!found && pp.hashHi === pos.hashHi && pp.hashLo === pos.hashLo) found = true;
        if (!found) return false;
        if (tk === 0xffff || next.length >= 4) return true;
        next.push(pp.san(tokenToMove(pp, tk)));
        return false;
      });
    }
    return {
      id: g.id,
      white: g.white,
      black: g.black,
      welo: g.welo,
      belo: g.belo,
      result: g.result,
      date: g.date,
      event: g.event,
      next,
    };
  });
  return { total, games };
}

// ---------------------------------------------------------------------------
// Worker message loop (only active when running inside a Worker thread)

interface Handle {
  db: GameDatabase;
  index: PositionIndex | null;
  posMtime: number;
}

function posMtimeOf(base: string): number {
  try {
    return fs.statSync(`${base}.pos`).mtimeMs;
  } catch {
    return 0;
  }
}

if (parentPort) {
  const open = new Map<string, Handle>();

  const closeFile = (file: string) => {
    if (file === '*') {
      for (const k of [...open.keys()]) closeFile(k);
      return;
    }
    const h = open.get(file);
    if (!h) return;
    open.delete(file);
    try {
      h.index?.close();
    } catch {
      // ignore
    }
    try {
      h.db.close();
    } catch {
      // ignore
    }
  };

  const getHandle = (file: string): Handle => {
    const base = baseOf(file);
    let h = open.get(file);
    const mtime = posMtimeOf(base);
    if (h) {
      // If an index was created or rebuilt without a close notification, pick it up safely
      if (mtime !== h.posMtime) {
        try {
          h.index?.close();
        } catch {
          // ignore
        }
        h.index = null;
        if (mtime > 0 && PositionIndex.exists(base)) {
          try {
            h.index = new PositionIndex(base);
          } catch {
            h.index = null;
          }
        }
        h.posMtime = mtime;
      }
      return h;
    }
    const db = new GameDatabase(file, { reader: true, cacheKb: READER_CACHE_KB });
    let index: PositionIndex | null = null;
    if (mtime > 0 && PositionIndex.exists(base)) {
      try {
        index = new PositionIndex(base);
      } catch {
        index = null;
      }
    }
    h = { db, index, posMtime: mtime };
    open.set(file, h);
    return h;
  };

  parentPort.on('message', (m: WorkerMsg) => {
    if ('type' in m) {
      closeFile(m.file);
      parentPort!.postMessage({ type: 'closed', reqId: m.reqId });
      return;
    }
    try {
      const h = getHandle(m.file);
      if (m.op === 'tree') {
        const result = computeTree(h.db, h.index, m.fen);
        parentPort!.postMessage({ id: m.id, result });
      } else {
        const result = computePositionGames(h.db, h.index, m.fen, m.limit, m.candidateIds, m.candidateTotal);
        parentPort!.postMessage({ id: m.id, result });
      }
    } catch (e) {
      parentPort!.postMessage({ id: m.id, error: (e as Error).message });
    }
  });
}
