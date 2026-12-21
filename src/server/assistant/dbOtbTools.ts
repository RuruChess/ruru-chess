/**
 * Phase 2 Full-Hands Ruru Assistant tools: Databases, Game Search, Opening Tree,
 * Player Stats, Opponent Prep, My Games Sync, and OTB Tournaments Finder.
 * - Read & safe-UI tools execute automatically.
 * - Write/destructive DB operations (create, rename, delete) ALWAYS emit a 1-click ConfirmationCard.
 */
import crypto from 'node:crypto';
import { Position, START_FEN } from '../../core/chess.ts';
import {
  DEFAULT_OTB_FILTERS,
  cardPrizeSummary,
  filterOtbTournaments,
  isTournamentPast,
  isTournamentStarted,
  localIsoDate,
  tournamentFeeRangeEur,
  type OtbAgeGroup,
  type OtbFilters,
  type OtbSort,
  type OtbTitle,
} from '../../core/otb.ts';
import { parseGames } from '../../core/pgn.ts';
import type { AssistantUiAction, ConfirmationCard } from '../../core/assistant/types.ts';
import { PositionIndex } from '../db/posindex.ts';
import { GF_DELETED, type GameRow, type SearchCriteria } from '../db/store.ts';
import { treeQuery } from '../db/treePool.ts';
import type { Library } from '../library.ts';
import { loadOtbCatalog } from '../otb.ts';
import { RESULT_TEXT } from '../text.ts';
import type { AssistantServices, RegisteredTool, ToolRunContext } from './registry.ts';

const COUNTRY_NAME_TO_ISO: Record<string, string> = {
  greece: 'GR',
  hellas: 'GR',
  ελλαδα: 'GR',
  cyprus: 'CY',
  κυπρος: 'CY',
  germany: 'DE',
  γερμανια: 'DE',
  spain: 'ES',
  ισπανια: 'ES',
  france: 'FR',
  γαλλια: 'FR',
  italy: 'IT',
  ιταλια: 'IT',
  england: 'GB',
  uk: 'GB',
  αγγλια: 'GB',
  usa: 'US',
  ηπα: 'US',
  austria: 'AT',
  αυστρια: 'AT',
  switzerland: 'CH',
  ελβετια: 'CH',
  netherlands: 'NL',
  ολλανδια: 'NL',
  poland: 'PL',
  πολωνια: 'PL',
  czechia: 'CZ',
  τσεχια: 'CZ',
  hungary: 'HU',
  ουγγαρια: 'HU',
  serbia: 'RS',
  σερβια: 'RS',
  bulgaria: 'BG',
  βουλγαρια: 'BG',
  romania: 'RO',
  ρουμανια: 'RO',
  turkey: 'TR',
  τουρκια: 'TR',
  croatia: 'HR',
  κροατια: 'HR',
  portugal: 'PT',
  πορτογαλια: 'PT',
  norway: 'NO',
  νορβηγια: 'NO',
  sweden: 'SE',
  σουηδια: 'SE',
  india: 'IN',
  ινδια: 'IN',
  brazil: 'BR',
  βραζιλια: 'BR',
  uae: 'AE',
};

const OTB_TITLES = new Set<OtbTitle>(['GM', 'IM', 'FM', 'CM', 'WGM', 'WIM', 'WFM', 'WCM']);

function pushUi(ctx: ToolRunContext, ...actions: AssistantUiAction[]): void {
  if (!ctx.uiActions) ctx.uiActions = [];
  ctx.uiActions.push(...actions);
}

function normStr(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normalizeCountryCode(raw: string): string {
  const t = raw.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  return COUNTRY_NAME_TO_ISO[normStr(t)] ?? '';
}

function formatGameYear(dateNum: number): string {
  if (!dateNum) return '';
  const y = Math.floor(dateNum / 10000);
  return y > 0 ? String(y) : '';
}

function resolveDb(
  lib: Library,
  opts: { dbId?: unknown; dbName?: unknown; preferIndexed?: boolean; preferMyGames?: boolean },
): { id: string; name: string; file: string; games: number; kind: string; origin?: string } | null {
  const all = lib.list().filter((d) => !d.busy && !d.missing);
  if (typeof opts.dbId === 'string' && opts.dbId.trim()) {
    const exact = all.find((d) => d.id === opts.dbId);
    if (exact) return exact;
  }
  if (typeof opts.dbName === 'string' && opts.dbName.trim()) {
    const q = normStr(opts.dbName);
    if (q === 'my games' || q === 'οι παρτιδες μου' || q === 'mygames') {
      const mg = all.find((d) => d.kind === 'mygames' || normStr(d.name).includes('οι παρτιδες μου') || normStr(d.name) === 'my games');
      if (mg) return mg;
    }
    const exact = all.find((d) => normStr(d.name) === q);
    if (exact) return exact;
    const partial = all.find((d) => normStr(d.name).includes(q));
    if (partial) return partial;
  }
  if (opts.preferMyGames) {
    const mg = all.find((d) => d.kind === 'mygames' || normStr(d.name).includes('οι παρτιδες μου') || normStr(d.name) === 'my games');
    if (mg) return mg;
  }
  if (opts.preferIndexed) {
    const refId = (lib.settings.ui as Record<string, unknown> | undefined)?.referenceDb;
    if (typeof refId === 'string') {
      const ref = all.find((d) => d.id === refId && d.games > 0);
      if (ref) return ref;
    }
    const indexed = all
      .filter((d) => d.games > 0 && PositionIndex.exists(d.file.replace(/\.[^.]+$/, '')))
      .sort((a, b) => b.games - a.games);
    if (indexed[0]) return indexed[0];
  }
  const bySize = [...all].sort((a, b) => b.games - a.games);
  return bySize[0] ?? null;
}

function parseResultCodes(raw: unknown): number[] | undefined {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const out: number[] = [];
  for (const item of list) {
    const s = String(item ?? '').trim().toLowerCase();
    if (s === '1-0' || s === 'white' || s === '1') out.push(1);
    else if (s === '1/2-1/2' || s === 'draw' || s === '0.5' || s === '1/2' || s === '2') out.push(2);
    else if (s === '0-1' || s === 'black' || s === '3') out.push(3);
    else if (s === '*' || s === 'ongoing' || s === '0') out.push(0);
  }
  return out.length ? [...new Set(out)] : undefined;
}

function summarizeRows(rows: GameRow[]) {
  return rows.map((r) => ({
    gameId: r.id,
    white: r.white,
    black: r.black,
    welo: r.welo || null,
    belo: r.belo || null,
    result: RESULT_TEXT[r.result] ?? '*',
    eco: r.eco || '',
    event: r.event || '',
    year: formatGameYear(r.date),
    plies: r.plies,
  }));
}

export function createDbAndOtbTools(services: AssistantServices): RegisteredTool[] {
  const { lib } = services;

  return [
    {
      tier: 'read',
      labelEl: 'Λίστα βάσεων',
      labelEn: 'List databases',
      schema: {
        name: 'list_databases',
        description: 'Lists available local chess databases (id, name, game count, origin, indexed status), optionally filtered by a text query.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Optional partial name filter' },
            origin: { type: 'string', description: 'Optional origin filter (e.g. "book", "mygames", "prep")' },
          },
          required: [],
        },
      },
      execute: async (args) => {
        const q = typeof args.query === 'string' ? normStr(args.query) : '';
        const orig = typeof args.origin === 'string' ? args.origin.trim().toLowerCase() : '';
        const list = lib
          .list()
          .filter((d) => !d.missing)
          .filter((d) => (!q || normStr(d.name).includes(q)) && (!orig || (d.origin ?? '').toLowerCase() === orig || d.kind.toLowerCase() === orig))
          .sort((a, b) => b.games - a.games);
        return {
          total: list.length,
          databases: list.slice(0, 30).map((d) => ({
            id: d.id,
            name: d.name,
            games: d.games,
            kind: d.kind,
            origin: d.origin ?? null,
            indexed: PositionIndex.exists(d.file.replace(/\.[^.]+$/, '')),
          })),
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Αναζήτηση παρτίδων',
      labelEn: 'Search games',
      schema: {
        name: 'search_games',
        description:
          'Searches games inside a local database by player, White/Black, event, ECO code, year range, Elo range, result, annotated flag, or board position FEN. Can also open the filtered database tab in the UI.',
        parameters: {
          type: 'object',
          properties: {
            dbId: { type: 'string', description: 'Exact database ID (from list_databases)' },
            dbName: { type: 'string', description: 'Database name (partial match, or "My Games" / "Οι παρτίδες μου")' },
            player: { type: 'string', description: 'Player name (either color)' },
            white: { type: 'string', description: 'White player name' },
            black: { type: 'string', description: 'Black player name' },
            event: { type: 'string', description: 'Event / tournament name' },
            ecoFrom: { type: 'string', description: 'Start ECO code (e.g. "B10")' },
            ecoTo: { type: 'string', description: 'End ECO code (e.g. "B19")' },
            yearFrom: { type: 'number', description: 'Minimum year' },
            yearTo: { type: 'number', description: 'Maximum year' },
            eloFrom: { type: 'number', description: 'Minimum Elo' },
            result: { type: 'string', description: 'Result filter: "1-0", "0-1", "1/2-1/2", or "*"' },
            annotated: { type: 'boolean', description: 'Only annotated games if true' },
            fen: { type: 'string', description: 'Optional board FEN to search games reaching this exact position (requires indexed DB)' },
            limit: { type: 'number', description: 'Max games to return (1-25, default 12)' },
            openInDbTab: { type: 'boolean', description: 'If true, opens the database tab pre-filtered with these search criteria' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const hasFen = typeof args.fen === 'string' && args.fen.trim().length > 0;
        const target = resolveDb(lib, {
          dbId: args.dbId,
          dbName: args.dbName,
          preferIndexed: hasFen,
          preferMyGames: !hasFen && !args.dbId && !args.dbName,
        });
        if (!target) return { ok: false, error: 'No matching local database found.' };
        const h = lib.handle(target.id);
        const criteria: SearchCriteria = { deleted: false };
        if (typeof args.player === 'string' && args.player.trim()) criteria.player = args.player.trim();
        if (typeof args.white === 'string' && args.white.trim()) criteria.white = args.white.trim();
        if (typeof args.black === 'string' && args.black.trim()) criteria.black = args.black.trim();
        if (typeof args.event === 'string' && args.event.trim()) criteria.event = args.event.trim();
        if (typeof args.ecoFrom === 'string' && args.ecoFrom.trim()) criteria.ecoFrom = args.ecoFrom.trim().toUpperCase();
        if (typeof args.ecoTo === 'string' && args.ecoTo.trim()) criteria.ecoTo = args.ecoTo.trim().toUpperCase();
        if (typeof args.yearFrom === 'number' && Number.isFinite(args.yearFrom)) criteria.yearFrom = Math.round(args.yearFrom);
        if (typeof args.yearTo === 'number' && Number.isFinite(args.yearTo)) criteria.yearTo = Math.round(args.yearTo);
        if (typeof args.eloFrom === 'number' && Number.isFinite(args.eloFrom)) criteria.eloFrom = Math.round(args.eloFrom);
        const results = parseResultCodes(args.result);
        if (results) criteria.results = results;
        if (args.annotated === true) criteria.annotated = true;

        let normFen: string | undefined;
        if (hasFen) {
          if (!h.index) {
            return { ok: false, error: `Database "${target.name}" does not have a position index yet. Build its index first or choose an indexed database.` };
          }
          try {
            const p = Position.fromFen(String(args.fen).trim());
            normFen = p.fen();
            ctx.seenFens.add(normFen);
            const posHits = h.index.gameIds(p.hashHi, p.hashLo, 200_000).ids;
            if (!posHits.length) {
              return { ok: true, dbId: target.id, dbName: target.name, totalMatches: 0, games: [] };
            }
            criteria.ids = Array.from(posHits);
          } catch {
            return { ok: false, error: `Invalid FEN: ${args.fen}` };
          }
        }

        const matchedIds = h.db.search(criteria);
        const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(25, Math.round(args.limit))) : 12;
        const recentFirst = Array.from(matchedIds).reverse();
        const topIds = recentFirst.slice(0, limit);
        const rows = topIds.length ? h.db.rows(topIds).filter((r) => !(r.flags & GF_DELETED)) : [];

        // Summary W/D/L over up to 500 matches
        const statIds = recentFirst.slice(0, 500);
        const statRows = statIds.length ? h.db.rows(statIds) : [];
        let wWins = 0;
        let bWins = 0;
        let draws = 0;
        for (const r of statRows) {
          if (r.result === 1) wWins++;
          else if (r.result === 2) draws++;
          else if (r.result === 3) bWins++;
        }

        if (args.openInDbTab === true) {
          const uiFilter: Record<string, unknown> = { ...criteria };
          delete uiFilter.ids;
          pushUi(ctx, {
            kind: 'open_db_tab',
            dbId: target.id,
            title: target.name,
            ...(normFen ? { fen: normFen } : {}),
            ...(Object.keys(uiFilter).length ? { filter: uiFilter } : {}),
          });
        }

        return {
          ok: true,
          dbId: target.id,
          dbName: target.name,
          totalMatches: matchedIds.length,
          summarySampled: { whiteWins: wWins, draws, blackWins: bWins, sampled: statRows.length },
          games: summarizeRows(rows),
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Άνοιγμα παρτίδας',
      labelEn: 'Open game',
      schema: {
        name: 'open_game_from_db',
        description: 'Opens a specific game from a local database directly in a Board tab so the user can view or analyze it.',
        parameters: {
          type: 'object',
          properties: {
            dbId: { type: 'string', description: 'Database ID' },
            dbName: { type: 'string', description: 'Database name (if dbId omitted)' },
            gameId: { type: 'number', description: 'Numeric game ID from search_games' },
            ply: { type: 'number', description: 'Optional starting ply to jump to on open' },
          },
          required: ['gameId'],
        },
      },
      execute: async (args, ctx) => {
        const gameId = typeof args.gameId === 'number' ? Math.round(args.gameId) : parseInt(String(args.gameId ?? ''), 10);
        if (!Number.isFinite(gameId) || gameId <= 0) return { ok: false, error: 'Invalid gameId.' };
        const target = resolveDb(lib, { dbId: args.dbId, dbName: args.dbName, preferMyGames: !args.dbId && !args.dbName });
        if (!target) return { ok: false, error: 'Database not found.' };
        const h = lib.handle(target.id);
        const stored = h.db.getGame(gameId);
        if (!stored) return { ok: false, error: `Game #${gameId} not found in ${target.name}.` };
        const w = stored.headers.White || '?';
        const b = stored.headers.Black || '?';
        const title = `${w} - ${b}`;
        const ply = typeof args.ply === 'number' && Number.isFinite(args.ply) ? Math.max(0, Math.round(args.ply)) : undefined;
        pushUi(ctx, { kind: 'open_db_game', dbId: target.id, gameId, title, ...(ply !== undefined ? { ply } : {}) });
        return {
          ok: true,
          dbId: target.id,
          dbName: target.name,
          gameId,
          title,
          result: stored.headers.Result || '*',
          eco: stored.headers.ECO || '',
          event: stored.headers.Event || '',
          date: stored.headers.Date || '',
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Δέντρο ανοιγμάτων',
      labelEn: 'Opening tree',
      schema: {
        name: 'query_opening_tree',
        description: 'Queries the local indexed database opening tree for a position FEN (defaults to active board), returning top played moves, counts, scores, and average Elo.',
        parameters: {
          type: 'object',
          properties: {
            fen: { type: 'string', description: 'Position FEN (defaults to active board)' },
            dbId: { type: 'string', description: 'Optional database ID' },
            dbName: { type: 'string', description: 'Optional database name (defaults to reference DB or largest indexed DB)' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const fenRaw = typeof args.fen === 'string' && args.fen.trim() ? args.fen.trim() : (ctx.virtualFen || ctx.board?.fen || START_FEN);
        let normFen: string;
        try {
          normFen = Position.fromFen(fenRaw).fen();
        } catch {
          return { ok: false, error: `Invalid FEN: ${fenRaw}` };
        }
        ctx.seenFens.add(normFen);
        const target = resolveDb(lib, { dbId: args.dbId, dbName: args.dbName, preferIndexed: true });
        if (!target) return { ok: false, error: 'No local database available.' };
        const res = await treeQuery(target.file, normFen, ctx.signal);
        return {
          ok: true,
          dbId: target.id,
          dbName: target.name,
          indexed: res.indexed,
          fen: normFen,
          totalGames: res.total,
          moves: res.moves.slice(0, 10).map((m) => ({
            san: m.san,
            games: m.games,
            whiteWins: m.w,
            draws: m.d,
            blackWins: m.l,
            scorePct: m.games ? Math.round(((m.w + 0.5 * m.d) / m.games) * 1000) / 10 : 0,
            avgElo: m.elo ? Math.round(m.elo) : null,
            lastYear: m.year || null,
          })),
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Στατιστικά παίκτη',
      labelEn: 'Player stats',
      schema: {
        name: 'get_player_stats',
        description: 'Computes performance statistics for a player inside a local database (White/Black win rates, top ECO openings, best and weakest openings). Defaults to "My Games".',
        parameters: {
          type: 'object',
          properties: {
            player: { type: 'string', description: 'Player name or username' },
            dbId: { type: 'string', description: 'Optional database ID' },
            dbName: { type: 'string', description: 'Optional database name (defaults to My Games)' },
          },
          required: ['player'],
        },
      },
      execute: async (args) => {
        const player = String(args.player ?? '').trim();
        if (!player) return { ok: false, error: 'Player name is required.' };
        const target = resolveDb(lib, { dbId: args.dbId, dbName: args.dbName, preferMyGames: !args.dbId && !args.dbName });
        if (!target) return { ok: false, error: 'Database not found.' };
        const h = lib.handle(target.id);
        const ids = h.db.search({ player, deleted: false });
        if (!ids.length) return { ok: true, dbName: target.name, player, totalGames: 0 };
        const sampled = Array.from(ids).reverse().slice(0, 1200);
        const rows = h.db.rows(sampled).filter((r) => !(r.flags & GF_DELETED));
        const qNorm = normStr(player);
        const isMatch = (name: string) => normStr(name).includes(qNorm) || qNorm.split(/\s+/).every((w) => normStr(name).includes(w));

        const white = { games: 0, wins: 0, draws: 0, losses: 0 };
        const black = { games: 0, wins: 0, draws: 0, losses: 0 };
        const byEco = new Map<string, { eco: string; side: 'white' | 'black'; games: number; score: number }>();

        for (const r of rows) {
          const asWhite = isMatch(r.white);
          const asBlack = !asWhite && isMatch(r.black);
          if (!asWhite && !asBlack) continue;
          const side: 'white' | 'black' = asWhite ? 'white' : 'black';
          const bucket = asWhite ? white : black;
          bucket.games++;
          let sc = 0.5;
          if (r.result === 1) {
            if (asWhite) { bucket.wins++; sc = 1; } else { bucket.losses++; sc = 0; }
          } else if (r.result === 2) {
            bucket.draws++;
            sc = 0.5;
          } else if (r.result === 3) {
            if (asBlack) { bucket.wins++; sc = 1; } else { bucket.losses++; sc = 0; }
          } else {
            continue;
          }
          if (r.eco) {
            const k = `${side}:${r.eco}`;
            const cur = byEco.get(k) ?? { eco: r.eco, side, games: 0, score: 0 };
            cur.games++;
            cur.score += sc;
            byEco.set(k, cur);
          }
        }

        const pct = (b: typeof white) => (b.games ? Math.round(((b.wins + 0.5 * b.draws) / b.games) * 1000) / 10 : 0);
        const ecos = [...byEco.values()].map((e) => ({
          eco: e.eco,
          side: e.side,
          games: e.games,
          scorePct: Math.round((e.score / e.games) * 1000) / 10,
        }));
        const topPlayed = [...ecos].sort((a, b) => b.games - a.games).slice(0, 8);
        const weakest = ecos.filter((e) => e.games >= 3).sort((a, b) => a.scorePct - b.scorePct).slice(0, 5);
        const strongest = ecos.filter((e) => e.games >= 3).sort((a, b) => b.scorePct - a.scorePct).slice(0, 5);

        return {
          ok: true,
          dbId: target.id,
          dbName: target.name,
          player,
          totalGames: ids.length,
          sampledGames: white.games + black.games,
          asWhite: { ...white, scorePct: pct(white) },
          asBlack: { ...black, scorePct: pct(black) },
          topOpenings: topPlayed,
          weakestOpenings: weakest,
          strongestOpenings: strongest,
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Τουρνουά OTB',
      labelEn: 'OTB Tournaments',
      schema: {
        name: 'search_otb_tournaments',
        description:
          'Searches the OTB Tournaments directory AND applies the requested filters directly inside the OTB Tournaments screen (by default openOtbTab is true). Supports country, city/query, dates, time control, FIDE rating, max entry fee, min prize, norms, age group, personal Elo/title/age/female offers, hotel discounts, women prizes, short weekend events, and sorting. Always remind the user to verify final details in the official tournament brochure.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'City, tournament title, or keyword' },
            countries: {
              type: 'array',
              items: { type: 'string' },
              description: 'ISO-2 codes or country names (e.g. ["GR"], ["Greece", "Cyprus"])',
            },
            timeControl: { type: 'string', enum: ['all', 'classical', 'rapid', 'blitz', 'mixed'], description: 'Time control filter' },
            openOnly: { type: 'boolean', description: 'Only open-to-public tournaments (default true; pass false to include closed/youth events)' },
            fideOnly: { type: 'boolean', description: 'Only FIDE-rated tournaments' },
            normsOnly: { type: 'boolean', description: 'Only tournaments offering IM/GM norms' },
            maxFeeEur: { type: 'number', description: 'Maximum standard entry fee in EUR' },
            minPrizeEur: { type: 'number', description: 'Minimum total prize fund in EUR' },
            dateFrom: { type: 'string', description: 'Earliest start date (YYYY-MM-DD)' },
            dateTo: { type: 'string', description: 'Latest start date (YYYY-MM-DD)' },
            myElo: { type: 'number', description: 'Player Elo for personal fee/offer matching' },
            myTitle: { type: 'string', description: 'FIDE title (GM, IM, FM, CM, WGM, WIM, WFM, WCM)' },
            myAge: { type: 'number', description: 'Player age for youth/senior fee discounts' },
            isWoman: { type: 'boolean', description: 'Whether the player is a woman (for women prizes/offers)' },
            ageGroup: { type: 'string', enum: ['all', 'adult', 'u12', 'u16', 'u18', 'u20', 's50', 's65'], description: 'Age category filter' },
            freeForMe: { type: 'boolean', description: 'Only tournaments with free entry for my profile' },
            freeAccommodationForMe: { type: 'boolean', description: 'Only tournaments with free accommodation for my profile' },
            offersForMe: { type: 'boolean', description: 'Only tournaments with free entry, free accommodation, or discounts for my profile' },
            hotelDiscountsForAll: { type: 'boolean', description: 'Only tournaments with hotel discounts for all players' },
            feeDiscounts: { type: 'boolean', description: 'Only tournaments offering entry fee discounts' },
            womenPrizes: { type: 'boolean', description: 'Only tournaments with women prizes' },
            eloCategoryPrizes: { type: 'boolean', description: 'Only tournaments with Elo rating-category prizes' },
            shortOnly: { type: 'boolean', description: 'Only short tournaments (1-3 days / weekend)' },
            sort: { type: 'string', enum: ['soonest', 'prizes', 'firstPrize', 'womenPrizes', 'fee', 'bestOffers'], description: 'Sort order for results' },
            showOngoing: { type: 'boolean', description: 'Include tournaments that have already started and are currently ongoing (default false)' },
            openOtbTab: { type: 'boolean', description: 'Apply filters live in the OTB Tournaments tab and switch to it (default true)' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const catalog = await loadOtbCatalog();
        const countries = Array.isArray(args.countries)
          ? args.countries.map((c) => normalizeCountryCode(String(c ?? ''))).filter(Boolean)
          : [];
        const rawTitle = typeof args.myTitle === 'string' ? args.myTitle.trim().toUpperCase() : '';
        const myTitle: OtbTitle | null = OTB_TITLES.has(rawTitle as OtbTitle) ? (rawTitle as OtbTitle) : null;
        const tc: OtbFilters['timeControl'] =
          args.timeControl === 'classical' || args.timeControl === 'rapid' || args.timeControl === 'blitz' || args.timeControl === 'mixed'
            ? args.timeControl
            : 'all';
        const validAgeGroups = new Set<OtbAgeGroup>(['all', 'adult', 'u12', 'u16', 'u18', 'u20', 's50', 's65']);
        const ageGroup: OtbAgeGroup =
          typeof args.ageGroup === 'string' && validAgeGroups.has(args.ageGroup as OtbAgeGroup) ? (args.ageGroup as OtbAgeGroup) : 'all';
        const validSorts = new Set<OtbSort>(['soonest', 'prizes', 'firstPrize', 'womenPrizes', 'fee', 'bestOffers']);
        const sort: OtbSort = typeof args.sort === 'string' && validSorts.has(args.sort as OtbSort) ? (args.sort as OtbSort) : 'soonest';
        const showOngoing = args.showOngoing === true;

        const filters: OtbFilters = {
          ...DEFAULT_OTB_FILTERS,
          query: typeof args.query === 'string' ? args.query.trim() : '',
          countries,
          timeControl: tc,
          openOnly: typeof args.openOnly === 'boolean' ? args.openOnly : DEFAULT_OTB_FILTERS.openOnly,
          fideOnly: args.fideOnly === true,
          normsOnly: args.normsOnly === true,
          maxFeeEur: typeof args.maxFeeEur === 'number' && Number.isFinite(args.maxFeeEur) ? args.maxFeeEur : null,
          minPrizeEur: typeof args.minPrizeEur === 'number' && Number.isFinite(args.minPrizeEur) ? args.minPrizeEur : null,
          dateFrom: typeof args.dateFrom === 'string' ? args.dateFrom.trim() : '',
          dateTo: typeof args.dateTo === 'string' ? args.dateTo.trim() : '',
          myElo: typeof args.myElo === 'number' && Number.isFinite(args.myElo) ? Math.round(args.myElo) : null,
          myTitle,
          myAge: typeof args.myAge === 'number' && Number.isFinite(args.myAge) ? Math.round(args.myAge) : null,
          isWoman: args.isWoman === true || Boolean(myTitle?.startsWith('W')),
          ageGroup,
          freeForMe: args.freeForMe === true,
          freeAccommodationForMe: args.freeAccommodationForMe === true,
          offersForMe: args.offersForMe === true,
          hotelDiscountsForAll: args.hotelDiscountsForAll === true,
          feeDiscounts: args.feeDiscounts === true,
          womenPrizes: args.womenPrizes === true,
          eloCategoryPrizes: args.eloCategoryPrizes === true,
          shortOnly: args.shortOnly === true,
          sort,
        };

        // Match the exact active/upcoming filtering shown by OtbWindow so counts match 1:1
        const today = localIsoDate();
        const visible = catalog.tournaments.filter((t) => {
          if (!t.dates.start_date || isTournamentPast(t, today)) return false;
          if (!showOngoing && isTournamentStarted(t, today)) return false;
          return true;
        });
        const matches = filterOtbTournaments(visible, filters, new Set(), today);

        if (args.openOtbTab !== false) {
          const uiFilters: Record<string, unknown> = { ...filters };
          // Keep the user's saved OTB profile (Elo/age/title/female) untouched unless explicitly passed in this query
          if (args.myElo === undefined) delete uiFilters.myElo;
          if (args.myAge === undefined) delete uiFilters.myAge;
          if (args.myTitle === undefined) delete uiFilters.myTitle;
          if (args.isWoman === undefined && !myTitle?.startsWith('W')) delete uiFilters.isWoman;
          pushUi(ctx, {
            kind: 'apply_otb_filters',
            filters: uiFilters,
            ...(matches[0] ? { selectedId: matches[0].id } : {}),
            showOngoing,
            resetFirst: true,
          });
        }
        return {
          ok: true,
          appliedInUi: args.openOtbTab !== false,
          totalMatches: matches.length,
          note: 'Always remind the user to verify final dates, fees, and rules in the official tournament announcement.',
          tournaments: matches.slice(0, 10).map((t) => {
            const fee = tournamentFeeRangeEur(t);
            const prize = cardPrizeSummary(t);
            return {
              id: t.id,
              title: t.title_en || t.title,
              country: t.location.country_code,
              city: t.location.city,
              startDate: t.dates.start_date,
              endDate: t.dates.end_date,
              rounds: t.dates.rounds,
              timeControl: t.dates.time_control_category,
              fideRated: t.rating.fide_rated,
              normsPossible: t.rating.norms_possible,
              feeEur: fee.isFree ? 0 : fee.min,
              prizeTotalEur: prize?.totalEur ?? null,
              url: t.links.official_source_url || t.links.brochure_url || null,
            };
          }),
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Προετοιμασία αντιπάλου',
      labelEn: 'Opponent Prep',
      schema: {
        name: 'start_opponent_prep',
        description: 'Opens the Opponent Prep tab pre-filled with the requested opponent name/username so the user can fetch and inspect their Lichess, Chess.com, and OTB games.',
        parameters: {
          type: 'object',
          properties: {
            opponent: { type: 'string', description: 'Opponent name or username (e.g. "Carlsen, Magnus" or "lazarosprime")' },
          },
          required: ['opponent'],
        },
      },
      execute: async (args, ctx) => {
        const name = String(args.opponent ?? '').trim();
        if (!name) return { ok: false, error: 'Opponent name is required.' };
        pushUi(ctx, { kind: 'start_prep', name });
        return { ok: true, openedPrepFor: name };
      },
    },
    {
      tier: 'read',
      labelEl: 'Συγχρονισμός παρτίδων',
      labelEn: 'Sync My Games',
      schema: {
        name: 'sync_my_games',
        description: 'Triggers a manual sync of the user\'s "My Games" database from their configured Lichess / Chess.com accounts (respects the 1-minute cooldown).',
        parameters: { type: 'object', properties: {}, required: [] },
      },
      execute: async (_args, ctx) => {
        pushUi(ctx, { kind: 'sync_my_games' });
        return { ok: true, triggered: true };
      },
    },

    // -----------------------------------------------------------------------
    // CONFIRM-TIER DB TOOLS (NEVER auto-execute -> always 1-click ConfirmationCard!)
    // -----------------------------------------------------------------------
    {
      tier: 'confirm',
      labelEl: 'Δημιουργία βάσης',
      labelEn: 'Create database',
      schema: {
        name: 'create_database',
        description: 'Proposes creating a new local database, optionally populated with PGN games. Never writes to disk without user confirmation.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Name of the new database' },
            pgn: { type: 'string', description: 'Optional initial PGN games to import into the new database' },
          },
          required: ['name'],
        },
      },
      execute: async (args, ctx) => {
        const name = String(args.name ?? '').trim();
        if (!name) return { ok: false, error: 'Database name is required.' };
        const pgn = typeof args.pgn === 'string' && args.pgn.trim() ? args.pgn.trim() : '';
        let gameCount = 0;
        if (pgn) {
          gameCount = parseGames(pgn).length;
          if (!gameCount) return { ok: false, error: 'Provided PGN could not be parsed.' };
        }
        const card: ConfirmationCard = {
          id: crypto.randomUUID().slice(0, 10),
          kind: 'create_database',
          titleEl: 'Δημιουργία νέας βάσης',
          titleEn: 'Create new database',
          summaryEl: gameCount ? `${name} (${gameCount} παρτίδες PGN)` : name,
          summaryEn: gameCount ? `${name} (${gameCount} PGN games)` : name,
          payload: { name, ...(pgn ? { pgn } : {}) },
          status: 'pending',
        };
        ctx.confirmations.push(card);
        return { queuedForConfirmation: true, cardId: card.id, name, gameCount };
      },
    },
    {
      tier: 'confirm',
      labelEl: 'Μετονομασία βάσης',
      labelEn: 'Rename database',
      schema: {
        name: 'rename_database',
        description: 'Proposes renaming an existing local database. Never modifies database metadata without user confirmation.',
        parameters: {
          type: 'object',
          properties: {
            dbId: { type: 'string', description: 'Exact database ID' },
            dbName: { type: 'string', description: 'Current database name' },
            newName: { type: 'string', description: 'Desired new database name' },
          },
          required: ['newName'],
        },
      },
      execute: async (args, ctx) => {
        const newName = String(args.newName ?? '').trim();
        if (!newName) return { ok: false, error: 'newName is required.' };
        const target = resolveDb(lib, { dbId: args.dbId, dbName: args.dbName });
        if (!target) return { ok: false, error: 'Target database not found.' };
        const card: ConfirmationCard = {
          id: crypto.randomUUID().slice(0, 10),
          kind: 'rename_database',
          titleEl: 'Μετονομασία βάσης',
          titleEn: 'Rename database',
          summaryEl: `${target.name} -> ${newName}`,
          summaryEn: `${target.name} -> ${newName}`,
          payload: { dbId: target.id, oldName: target.name, newName },
          status: 'pending',
        };
        ctx.confirmations.push(card);
        return { queuedForConfirmation: true, cardId: card.id, dbId: target.id, newName };
      },
    },
    {
      tier: 'confirm',
      labelEl: 'Διαγραφή από βάση',
      labelEn: 'Delete games/DB',
      schema: {
        name: 'delete_database_or_games',
        description:
          'Proposes deleting specific game IDs from a database, or deleting an entire database. STRICTLY requires explicit 1-click user confirmation; never auto-executes.',
        parameters: {
          type: 'object',
          properties: {
            dbId: { type: 'string', description: 'Target database ID' },
            dbName: { type: 'string', description: 'Target database name' },
            gameIds: {
              type: 'array',
              items: { type: 'number' },
              description: 'Specific numeric game IDs to delete (omit to delete the entire database)',
            },
            deleteDatabase: {
              type: 'boolean',
              description: 'Set true ONLY if the user explicitly asked to delete the entire database',
            },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const target = resolveDb(lib, { dbId: args.dbId, dbName: args.dbName });
        if (!target) return { ok: false, error: 'Target database not found.' };
        const gameIds = Array.isArray(args.gameIds)
          ? args.gameIds.map((x) => Math.round(Number(x))).filter((n) => Number.isFinite(n) && n > 0)
          : [];
        const deleteDb = args.deleteDatabase === true && gameIds.length === 0;
        if (!gameIds.length && !deleteDb) {
          return { ok: false, error: 'Specify gameIds to delete or set deleteDatabase=true.' };
        }
        const card: ConfirmationCard = {
          id: crypto.randomUUID().slice(0, 10),
          kind: 'delete_database_or_games',
          titleEl: deleteDb ? 'Διαγραφή βάσης' : 'Διαγραφή παρτίδων',
          titleEn: deleteDb ? 'Delete database' : 'Delete games',
          summaryEl: deleteDb
            ? `Οριστική διαγραφή της βάσης «${target.name}» (${target.games} παρτίδες)`
            : `Διαγραφή ${gameIds.length} παρτίδων από τη βάση «${target.name}»`,
          summaryEn: deleteDb
            ? `Permanently delete database "${target.name}" (${target.games} games)`
            : `Delete ${gameIds.length} game(s) from "${target.name}"`,
          payload: { dbId: target.id, dbName: target.name, gameIds, deleteDatabase: deleteDb },
          status: 'pending',
        };
        ctx.confirmations.push(card);
        return { queuedForConfirmation: true, cardId: card.id, dbId: target.id, deleteDatabase: deleteDb, count: gameIds.length };
      },
    },
  ];
}
