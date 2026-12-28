/**
 * Phase 3+ Full-Hands Ruru Assistant tools:
 * - Training sessions (Tactics modes/themes, Coordinates, Openings Repertoire Trainer, Endgames, Strategy)
 * - Play vs Bots (any of the 16 owls with Human Play & Blindfold, Leela, Maia, or custom Elo, optionally from the current board FEN)
 * - Book Study (list imported library books and open a book directly in Book Study beside the board)
 * - Live Shared Analysis room creation + friend invites + automatic Wise Owl quiz with N auto-selected puzzles
 * - Night Flight tactics race (solo or with friends + invites, N auto-selected puzzles, level selection)
 * - Local Private Tournaments & Classes overview (read-only)
 */
import { Position, START_FEN } from '../../core/chess.ts';
import type { AssistantUiAction } from '../../core/assistant/types.ts';
import { parseGames } from '../../core/pgn.ts';
import { OWLS, owl } from '../../core/play/owls.ts';
import { clampRaceCount, type RaceLevel } from '../../core/race.ts';
import { GF_DELETED } from '../db/store.ts';
import { findLocalBookFile, registerLocalBookToken, scanLocalBookFiles } from '../books/localFiles.ts';
import type { AssistantServices, RegisteredTool, ToolRunContext } from './registry.ts';

/** Other words for an owl, besides its id and its Greek/English name. */
const OWL_WORDS: Record<string, string[]> = {
  beginner: ['αρχαριος', 'αρχάριος'],
  student: ['μαθητης', 'μαθητής'],
  attacker: ['επιθετικος', 'επιθετικός'],
  full: ['stockfish', 'engine', 'μηχανη', 'μηχανή'],
};

const VALID_TACTICS_MODES = new Set(['rated', 'review', 'storm', 'streak', 'rush', 'woodpecker', 'daily'] as const);
const VALID_TRAINING_PAGES = new Set(['tactics', 'openings', 'endgame', 'strategy', 'coordinates'] as const);
const VALID_TC = new Set(['1+0', '2+1', '3+0', '3+2', '5+0', '5+3', '10+0', '10+5', '15+10', '30+0']);

function normText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function cleanInviteNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((x) => String(x ?? '').trim()).filter((x) => x.length > 0 && x.length <= 64))].slice(0, 12);
}

function cleanRaceLevel(raw: unknown): RaceLevel {
  const v = String(raw ?? 'medium').trim().toLowerCase();
  if (v === 'easy' || v === 'εύκολο' || v === 'ευκολο') return 'easy';
  if (v === 'hard' || v === 'δύσκολο' || v === 'δυσκολο') return 'hard';
  return 'medium';
}

function pushUi(ctx: ToolRunContext, ...actions: AssistantUiAction[]): void {
  if (!ctx.uiActions) ctx.uiActions = [];
  ctx.uiActions.push(...actions);
}

/** Resolve botId/name/Elo into a clean built-in bot id (`chick`..`full` across all 16 owls, `leela`, `maia-XXXX`, or `custom`). */
export function resolveBotSelection(
  rawBot?: string,
  rawElo?: number,
): { botId: string; elo?: number } {
  const q = normText(rawBot ?? '');
  if (q === 'leela' || q === 'lc0') return { botId: 'leela' };
  const maiaMatch = /^maia[\s_-]*(\d{3,4})$/.exec(q);
  if (maiaMatch) {
    const allowed = [1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900];
    const target = Number(maiaMatch[1]);
    const closest = allowed.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
    return { botId: `maia-${closest}`, elo: closest };
  }
  if (q === 'maia') {
    const allowed = [1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900];
    const target = typeof rawElo === 'number' && Number.isFinite(rawElo) ? rawElo : 1500;
    const closest = allowed.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
    return { botId: `maia-${closest}`, elo: closest };
  }
  if (q === 'custom') {
    const elo = typeof rawElo === 'number' && Number.isFinite(rawElo) ? Math.max(1320, Math.min(3190, Math.round(rawElo))) : 1600;
    return { botId: 'custom', elo };
  }
  if (q) {
    const words = q.split(/[^\p{L}\d]+/u).filter(Boolean);
    const direct = OWLS.find((b) => {
      const names = [b.id, normText(b.name[0]), normText(b.name[1]), ...(OWL_WORDS[b.id] ?? []).map(normText)];
      return names.some((w) => w === q || words.includes(w));
    });
    if (direct) return { botId: direct.id, elo: direct.elo };
  }
  if (typeof rawElo === 'number' && Number.isFinite(rawElo)) {
    const target = Math.max(600, Math.min(3500, Math.round(rawElo)));
    const closest = OWLS.reduce((a, b) => (Math.abs(b.elo - target) < Math.abs(a.elo - target) ? b : a));
    // the engine has a level of its own for every rating from 1320 to 3190
    if (Math.abs(closest.elo - target) > 25 && target >= 1320 && target <= 3190) return { botId: 'custom', elo: target };
    return { botId: closest.id, elo: closest.elo };
  }
  return { botId: 'club', elo: owl('club').elo };
}

export function createTrainingPlayTools(services: AssistantServices): RegisteredTool[] {
  return [
    {
      tier: 'read',
      labelEl: 'Βιβλία βιβλιοθήκης',
      labelEn: 'Library books',
      schema: {
        name: 'list_books',
        description:
          'Lists both (1) chess books already imported into the user\'s local library and (2) local PDF/EPUB book files found on the user\'s computer (Chess folders, Desktop, Downloads, Documents) so you can open any of them beside the board.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
      execute: async () => {
        const books = services.lib.entries
          .filter((d) => d.origin === 'book')
          .sort((a, b) => b.created - a.created)
          .map((d) => {
            let games = 0;
            try {
              games = services.lib.handle(d.id).db.count();
            } catch {
              games = 0;
            }
            return { id: d.id, name: d.name, games, created: d.created };
          });
        const localPdfFiles = scanLocalBookFiles(services.lib)
          .slice(0, 25)
          .map((f) => ({ name: f.name, folder: f.folder, ext: f.ext, chessFolder: f.chessFolder }));
        return { ok: true, count: books.length, books, localPdfCount: localPdfFiles.length, localPdfFiles };
      },
    },
    {
      tier: 'read',
      labelEl: 'Μελέτη βιβλίου',
      labelEn: 'Open Book Study',
      schema: {
        name: 'open_book_study',
        description:
          'Opens a book right beside the chess board in one of two modes: (1) mode="pdf" finds and automatically loads a real local PDF or EPUB file from the user\'s computer into the side-by-side PDF Study panel right next to the board (match by query, or automatically picks a chess book PDF/EPUB when query is omitted); (2) mode="database" (default) opens an already-converted library book from list_books in Book Study view.',
        parameters: {
          type: 'object',
          properties: {
            mode: {
              type: 'string',
              enum: ['database', 'pdf'],
              description: 'Use "pdf" to load an actual PDF/EPUB file right beside the board; use "database" (default) to open a converted library book.',
            },
            bookId: { type: 'string', description: 'Optional exact database id of a converted book (from list_books)' },
            query: { type: 'string', description: 'Optional partial book title or filename to match (case/accent insensitive)' },
            gameIndex: { type: 'number', description: 'Optional 1-based game/chapter index inside a converted book (default 1)' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const mode = args.mode === 'pdf' ? 'pdf' : 'database';
        if (mode === 'pdf') {
          const query = typeof args.query === 'string' ? args.query.trim() : '';
          const { match, candidates } = findLocalBookFile(services.lib, query || undefined);
          if (match) {
            const token = registerLocalBookToken(match);
            const cleanTitle = match.name.replace(/\.(pdf|epub)$/i, '');
            pushUi(ctx, {
              kind: 'open_book_study',
              pdf: true,
              pdfUrl: `/api/book/local-file/${token}`,
              pdfName: match.name,
              title: cleanTitle,
            });
            return {
              ok: true,
              mode: 'pdf',
              openedPdfPanel: true,
              loadedFile: match.name,
              folder: match.folder,
            };
          }
          pushUi(ctx, { kind: 'open_book_study', pdf: true, title: query || 'Study a book' });
          return {
            ok: true,
            mode: 'pdf',
            openedPdfPanel: true,
            loadedFile: null,
            availableFiles: candidates.slice(0, 8).map((c) => c.name),
            note: 'No matching local PDF/EPUB file was found automatically, so the PDF panel was opened beside the board for manual selection.',
          };
        }

        const allBooks = services.lib.entries.filter((d) => d.origin === 'book').sort((a, b) => b.created - a.created);
        const bookId = typeof args.bookId === 'string' ? args.bookId.trim() : '';
        const query = normText(typeof args.query === 'string' ? args.query : '');

        let chosen = bookId ? services.lib.entries.find((d) => d.id === bookId) : undefined;
        if (!chosen && query) {
          chosen =
            allBooks.find((d) => normText(d.name).includes(query)) ??
            services.lib.entries.find((d) => normText(d.name).includes(query));
        }
        if (!chosen) chosen = allBooks[0];
        if (!chosen) {
          return { ok: false, error: 'No imported book was found in the library. Import a PDF or EPUB from Books first.' };
        }

        const gdb = services.lib.handle(chosen.id).db;
        const idx = Math.max(1, Math.floor(Number(args.gameIndex) || 1));
        const rows = gdb.db
          .prepare(`SELECT id FROM games WHERE (flags & ${GF_DELETED}) = 0 ORDER BY id ASC LIMIT ? OFFSET ?`)
          .all(1, idx - 1) as Array<{ id: number }>;
        let gameId: number | undefined = rows[0]?.id;
        if (!gameId) {
          const first = gdb.db
            .prepare(`SELECT id FROM games WHERE (flags & ${GF_DELETED}) = 0 ORDER BY id ASC LIMIT 1`)
            .get() as { id: number } | undefined;
          gameId = first?.id;
        }
        if (!gameId) {
          return { ok: false, error: `The book "${chosen.name}" has no games to open.` };
        }
        const resolvedGameId: number = gameId;

        pushUi(ctx, { kind: 'open_book_study', dbId: chosen.id, gameId: resolvedGameId, title: chosen.name });
        return { ok: true, dbId: chosen.id, bookName: chosen.name, gameId: resolvedGameId, openedInBookStudy: true };
      },
    },
    {
      tier: 'read',
      labelEl: 'Έναρξη προπόνησης',
      labelEn: 'Start training',
      schema: {
        name: 'start_training_session',
        description:
          'Opens the Improve tab on the requested training area: Tactics (rated, review, storm/3-min, streak, rush/3-strikes, woodpecker/cycles, daily, with optional theme & difficulty), Coordinates trainer, Openings Repertoire Trainer, Endgames (course/play/practice), or Strategy lessons.',
        parameters: {
          type: 'object',
          properties: {
            page: {
              type: 'string',
              enum: ['tactics', 'openings', 'endgame', 'strategy', 'coordinates'],
              description: 'Training section to open',
            },
            mode: {
              type: 'string',
              enum: ['rated', 'review', 'storm', 'streak', 'rush', 'woodpecker', 'daily'],
              description: 'Optional tactics mode (when page is "tactics")',
            },
            theme: {
              type: 'string',
              description: 'Optional Lichess puzzle theme key (e.g. "fork", "pin", "mateIn2", "sacrifice", "endgame", "backRankMate")',
            },
            difficulty: {
              type: 'string',
              enum: ['easier', 'normal', 'harder'],
              description: 'Optional difficulty level',
            },
            endgameView: {
              type: 'string',
              enum: ['course', 'play', 'practice'],
              description: 'Optional sub-view when page is "endgame"',
            },
          },
          required: ['page'],
        },
      },
      execute: async (args, ctx) => {
        const rawPage = String(args.page ?? 'tactics').trim().toLowerCase();
        const page = VALID_TRAINING_PAGES.has(rawPage as 'tactics')
          ? (rawPage as 'tactics' | 'openings' | 'endgame' | 'strategy' | 'coordinates')
          : 'tactics';
        const rawMode = typeof args.mode === 'string' ? args.mode.trim().toLowerCase() : undefined;
        const mode = rawMode && VALID_TACTICS_MODES.has(rawMode as 'rated')
          ? (rawMode as 'rated' | 'review' | 'storm' | 'streak' | 'rush' | 'woodpecker' | 'daily')
          : undefined;
        const theme = typeof args.theme === 'string' && args.theme.trim() ? args.theme.trim() : undefined;
        const difficulty =
          args.difficulty === 'easier' || args.difficulty === 'normal' || args.difficulty === 'harder'
            ? args.difficulty
            : undefined;
        const endgameView =
          args.endgameView === 'course' || args.endgameView === 'play' || args.endgameView === 'practice'
            ? args.endgameView
            : undefined;

        pushUi(ctx, {
          kind: 'start_training',
          page,
          ...(mode ? { mode } : {}),
          ...(theme ? { theme } : {}),
          ...(difficulty ? { difficulty } : {}),
          ...(endgameView ? { endgameView } : {}),
        });
        return { ok: true, page, mode: mode ?? null, theme: theme ?? null, difficulty: difficulty ?? null, endgameView: endgameView ?? null };
      },
    },
    {
      tier: 'read',
      labelEl: 'Παιχνίδι με bot',
      labelEn: 'Play vs bot',
      schema: {
        name: 'start_bot_game',
        description:
          `Starts a game against any of the 16 owl bots (${OWLS.map((b) => `${b.id}/${b.name[1]} ${b.id === 'full' ? 'no limits' : b.elo}`).join(', ')}), leela, maia-1100..1900, or custom Elo. Supports Human Play (Maia-2), Blindfold Chess ("empty" squares or "none" no board), and starting from the active board FEN.`,
        parameters: {
          type: 'object',
          properties: {
            bot: {
              type: 'string',
              description: 'Bot id or name in English or Greek (e.g. "club", "Ziggy", "Pip", "Oracle", "leela", "maia-1500", "custom", "full")',
            },
            elo: { type: 'number', description: 'Target Elo (600-3500); automatically chooses the closest owl or custom Elo' },
            color: { type: 'string', enum: ['white', 'black', 'random'], description: 'Side the user plays (default white)' },
            timeControl: {
              type: 'string',
              description: 'Optional clock preset: "1+0", "2+1", "3+0", "3+2", "5+0", "5+3", "10+0", "10+5", "15+10", "30+0"',
            },
            humanPlay: {
              type: 'boolean',
              description: 'Enable or disable Human Play (Maia-2) style for owls in its rating range',
            },
            blindfold: {
              type: 'string',
              enum: ['off', 'empty', 'none'],
              description: 'Blindfold Chess mode: "off" (normal), "empty" (empty squares), or "none" (no board, voice-first)',
            },
            fromCurrentPosition: {
              type: 'boolean',
              description: 'If true, starts the bot game from the currently active board position FEN',
            },
            fen: { type: 'string', description: 'Optional custom starting FEN' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const picked = resolveBotSelection(
          typeof args.bot === 'string' ? args.bot : undefined,
          typeof args.elo === 'number' && Number.isFinite(args.elo) ? args.elo : undefined,
        );
        const color: 'white' | 'black' | 'random' =
          args.color === 'black' || args.color === 'random' ? args.color : 'white';
        const rawTc = typeof args.timeControl === 'string' ? args.timeControl.trim().replace(/\s+/g, '') : '';
        const tc = VALID_TC.has(rawTc) ? rawTc : undefined;
        const humanPlay = typeof args.humanPlay === 'boolean' ? args.humanPlay : undefined;
        const rawBlind = typeof args.blindfold === 'string' ? args.blindfold.trim().toLowerCase() : '';
        const blindfold: 'off' | 'empty' | 'none' | undefined =
          rawBlind === 'empty' || rawBlind === 'board'
            ? 'empty'
            : rawBlind === 'none' || rawBlind === 'full'
              ? 'none'
              : rawBlind === 'off'
                ? 'off'
                : undefined;

        let startFen: string | undefined;
        const explicitFen = typeof args.fen === 'string' && args.fen.trim() ? args.fen.trim() : '';
        if (explicitFen) {
          try {
            startFen = Position.fromFen(explicitFen).fen();
            ctx.seenFens.add(startFen);
          } catch {
            return { ok: false, error: `Invalid FEN: ${explicitFen}` };
          }
        } else if (args.fromCurrentPosition === true) {
          const cur = ctx.virtualFen || ctx.board?.fen;
          if (cur && cur !== START_FEN) {
            try {
              startFen = Position.fromFen(cur).fen();
              ctx.seenFens.add(startFen);
            } catch {
              startFen = undefined;
            }
          }
        }

        pushUi(ctx, {
          kind: 'start_bot_game',
          botId: picked.botId,
          ...(picked.elo !== undefined ? { elo: picked.elo } : {}),
          color,
          ...(tc ? { tc } : {}),
          ...(startFen ? { fen: startFen } : {}),
          ...(humanPlay !== undefined ? { humanPlay } : {}),
          ...(blindfold ? { blindfold } : {}),
        });
        return {
          ok: true,
          botId: picked.botId,
          elo: picked.elo ?? null,
          color,
          tc: tc ?? null,
          humanPlay: humanPlay ?? null,
          blindfold: blindfold ?? 'off',
          fromCustomFen: Boolean(startFen),
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Κοινή ανάλυση',
      labelEn: 'Shared analysis',
      schema: {
        name: 'start_shared_analysis',
        description:
          'Starts a new live Shared Analysis room (play.ruruchess.com) with a shareable link, optionally pre-loaded with the active board game/FEN, inviting friends/teams by name, and optionally auto-launching a Wise Owl quiz with N auto-selected tactics puzzles.',
        parameters: {
          type: 'object',
          properties: {
            fromCurrentBoard: {
              type: 'boolean',
              description: 'If true (default), copies the current board PGN/FEN into the new Shared Analysis room',
            },
            fen: { type: 'string', description: 'Optional explicit starting FEN' },
            pgn: { type: 'string', description: 'Optional explicit starting PGN' },
            title: { type: 'string', description: 'Optional room/tab title' },
            inviteFriends: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional list of friend or study-team names to invite automatically once the room opens',
            },
            quizPuzzles: {
              type: 'number',
              description: 'Optional number of auto-selected tactics puzzles (1-50) to launch immediately as a Wise Owl quiz in the room',
            },
            quizLevel: {
              type: 'string',
              enum: ['easy', 'medium', 'hard'],
              description: 'Optional Wise Owl quiz puzzle difficulty (default medium)',
            },
            quizSeconds: {
              type: 'number',
              description: 'Optional seconds per quiz question (0 = no limit, default 30)',
            },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const useCurrent = args.fromCurrentBoard !== false;
        let fen: string | undefined;
        let pgn: string | undefined;

        if (typeof args.pgn === 'string' && args.pgn.trim()) {
          if (!parseGames(args.pgn.trim()).length) return { ok: false, error: 'Invalid PGN.' };
          pgn = args.pgn.trim();
        } else if (typeof args.fen === 'string' && args.fen.trim()) {
          try {
            fen = Position.fromFen(args.fen.trim()).fen();
            ctx.seenFens.add(fen);
          } catch {
            return { ok: false, error: `Invalid FEN: ${args.fen}` };
          }
        } else if (useCurrent && ctx.board) {
          if (ctx.board.pgn && ctx.board.pgn.trim()) pgn = ctx.board.pgn.trim();
          else if (ctx.virtualFen || ctx.board.fen) fen = ctx.virtualFen || ctx.board.fen;
        }

        const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : undefined;
        const inviteFriends = cleanInviteNames(args.inviteFriends);
        const rawQuizN = Number(args.quizPuzzles);
        const quizPuzzles = Number.isFinite(rawQuizN) && rawQuizN >= 1 ? Math.min(50, Math.round(rawQuizN)) : undefined;
        const quizLevel = quizPuzzles ? cleanRaceLevel(args.quizLevel) : undefined;
        const rawSec = Number(args.quizSeconds);
        const quizSeconds = quizPuzzles ? (Number.isFinite(rawSec) && rawSec >= 0 ? Math.min(180, Math.round(rawSec)) : 30) : undefined;

        pushUi(ctx, {
          kind: 'start_shared_analysis',
          ...(pgn ? { pgn } : fen ? { fen } : {}),
          ...(title ? { title } : {}),
          ...(inviteFriends.length ? { inviteFriends } : {}),
          ...(quizPuzzles ? { quizPuzzles, quizLevel, quizSeconds } : {}),
        });
        return {
          ok: true,
          started: true,
          preloaded: Boolean(pgn || fen),
          invited: inviteFriends,
          quizPuzzles: quizPuzzles ?? null,
          quizLevel: quizLevel ?? null,
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Κουίζ Σοφή Κουκουβάγια',
      labelEn: 'Wise Owl quiz',
      schema: {
        name: 'start_wise_owl_quiz',
        description:
          'Creates (or uses the active) Shared Analysis room, optionally invites friends/teams by name, and automatically launches a Wise Owl live chess quiz with N auto-selected tactics puzzles from the local puzzle database (no manual puzzle writing needed).',
        parameters: {
          type: 'object',
          properties: {
            count: { type: 'number', description: 'Number of auto-selected puzzles (1-50, default 5)' },
            level: { type: 'string', enum: ['easy', 'medium', 'hard'], description: 'Puzzle difficulty level (default medium)' },
            seconds: { type: 'number', description: 'Seconds per question (0 = no limit, default 30)' },
            inviteFriends: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional friend or team names to invite automatically',
            },
            title: { type: 'string', description: 'Optional quiz room title' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const rawN = Number(args.count);
        const count = Number.isFinite(rawN) && rawN >= 1 ? Math.min(50, Math.round(rawN)) : 5;
        const level = cleanRaceLevel(args.level);
        const rawSec = Number(args.seconds);
        const seconds = Number.isFinite(rawSec) && rawSec >= 0 ? Math.min(180, Math.round(rawSec)) : 30;
        const inviteFriends = cleanInviteNames(args.inviteFriends);
        const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : undefined;

        pushUi(ctx, {
          kind: 'start_wise_owl_quiz',
          count,
          level,
          seconds,
          ...(inviteFriends.length ? { inviteFriends } : {}),
          ...(title ? { title } : {}),
        });
        return { ok: true, quiz: 'wise_owl', count, level, seconds, invited: inviteFriends };
      },
    },
    {
      tier: 'read',
      labelEl: 'Νυχτερινή πτήση',
      labelEn: 'Night Flight race',
      schema: {
        name: 'start_night_flight',
        description:
          'Starts Night Flight: the minigame where owls fly and climb toward the moon solving tactics puzzles (solo or live with friends + optional friend/team invites), with N auto-selected puzzles (3-50, e.g. 20 or 30) and chosen difficulty level. ALWAYS use this tool (not Wise Owl / Shared Analysis) when the user asks for the owl-climbing tactics race minigame.',
        parameters: {
          type: 'object',
          properties: {
            mode: { type: 'string', enum: ['solo', 'friends'], description: 'Race mode: "solo" or "friends" (default solo; auto-switches to friends when inviteFriends is provided)' },
            count: { type: 'number', description: 'Number of puzzles to reach the moon (3-50, default 12)' },
            level: { type: 'string', enum: ['easy', 'medium', 'hard'], description: 'Puzzle difficulty level (default medium)' },
            inviteFriends: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional friend or team names to invite to the live Night Flight room',
            },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const inviteFriends = cleanInviteNames(args.inviteFriends);
        const mode: 'solo' | 'friends' =
          args.mode === 'friends' || inviteFriends.length > 0 ? 'friends' : 'solo';
        const count = clampRaceCount(args.count ?? 12);
        const level = cleanRaceLevel(args.level);

        pushUi(ctx, {
          kind: 'start_night_flight',
          mode,
          count,
          level,
          ...(inviteFriends.length ? { inviteFriends } : {}),
        });
        return { ok: true, minigame: 'night_flight', mode, count, level, invited: inviteFriends };
      },
    },
    {
      tier: 'read',
      labelEl: 'Ιδιωτικά τουρνουά',
      labelEn: 'Private tournaments',
      schema: {
        name: 'list_private_tournaments',
        description:
          'Lists the user\'s local private tournaments (Swiss, Round-Robin, Knockout, Double Knockout) and saved classes/rosters. Optionally opens the Play -> Tournaments screen.',
        parameters: {
          type: 'object',
          properties: {
            openTab: { type: 'boolean', description: 'If true, opens Play -> Private tournaments' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        if (args.openTab === true) {
          pushUi(ctx, { kind: 'open_app_tab', tab: 'tournaments' });
        }
        const store = services.tournaments;
        if (!store) return { ok: true, tournaments: [], classes: [] };
        const tournaments = store
          .list()
          .filter((t) => !t.broken)
          .slice(0, 20)
          .map((t) => ({
            id: t.id,
            name: t.name,
            format: t.format,
            players: t.players,
            rounds: t.rounds,
            progress: t.progress,
            updated: t.updated,
          }));
        let classes: Array<{ id: string; name: string; count: number }> = [];
        try {
          classes = store.classes().classes.map((c) => ({ id: c.id, name: c.name, count: c.kids.length }));
        } catch {
          classes = [];
        }
        return { ok: true, tournaments, classes };
      },
    },
  ];
}
