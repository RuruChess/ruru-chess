/**
 * Phase 3 Full-Hands Ruru Assistant tools:
 * - Training sessions (Tactics modes/themes, Coordinates, Openings Repertoire Trainer, Endgames, Strategy)
 * - Play vs Bots (any of the 10 personality bots, Leela, Maia, or custom Elo, optionally from the current board FEN)
 * - Live Shared Analysis room creation (optionally pre-loaded with the active board game/FEN)
 * - Local Private Tournaments & Classes overview (read-only)
 */
import { Position, START_FEN } from '../../core/chess.ts';
import type { AssistantUiAction } from '../../core/assistant/types.ts';
import { parseGames } from '../../core/pgn.ts';
import type { AssistantServices, RegisteredTool, ToolRunContext } from './registry.ts';

const BOT_LADDER: ReadonlyArray<{ id: string; elo: number; aliases: string[] }> = [
  { id: 'beginner', elo: 800, aliases: ['mark', 'beginner', 'αρχαριος', 'αρχάριος'] },
  { id: 'kid', elo: 1000, aliases: ['lily', 'kid', 'youngster', 'μικρη', 'μικρή'] },
  { id: 'cafe', elo: 1200, aliases: ['jack', 'cafe', 'καφενειο', 'καφενείου'] },
  { id: 'student', elo: 1350, aliases: ['leo', 'student', 'μαθητης', 'μαθητής'] },
  { id: 'club', elo: 1550, aliases: ['emma', 'club', 'ομιλου', 'ομίλου'] },
  { id: 'attacker', elo: 1700, aliases: ['max', 'attacker', 'επιθετικος', 'επιθετικός'] },
  { id: 'solid', elo: 2000, aliases: ['sophie', 'solid', 'σταθερη', 'σταθερή'] },
  { id: 'expert', elo: 2250, aliases: ['daniel', 'expert', 'cm', 'υποψηφιος', 'υποψήφιος'] },
  { id: 'master', elo: 2500, aliases: ['elena', 'master', 'μαστερ', 'μάστερ'] },
  { id: 'full', elo: 3500, aliases: ['full', 'stockfish', 'engine', 'φουλ', 'μηχανη', 'μηχανή'] },
];

const VALID_TACTICS_MODES = new Set(['rated', 'review', 'storm', 'streak', 'rush', 'woodpecker', 'daily'] as const);
const VALID_TRAINING_PAGES = new Set(['tactics', 'openings', 'endgame', 'strategy', 'coordinates'] as const);
const VALID_TC = new Set(['1+0', '2+1', '3+0', '3+2', '5+0', '5+3', '10+0', '10+5', '15+10', '30+0']);

function pushUi(ctx: ToolRunContext, ...actions: AssistantUiAction[]): void {
  if (!ctx.uiActions) ctx.uiActions = [];
  ctx.uiActions.push(...actions);
}

/** Resolve botId/name/Elo into a clean built-in bot id (`beginner`..`full`, `leela`, `maia-XXXX`, or `custom`). */
export function resolveBotSelection(
  rawBot?: string,
  rawElo?: number,
): { botId: string; elo?: number } {
  const q = (rawBot ?? '').trim().toLowerCase();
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
    const direct = BOT_LADDER.find((b) => b.id === q || b.aliases.some((a) => q.includes(a)));
    if (direct) return { botId: direct.id, elo: direct.elo };
  }
  if (typeof rawElo === 'number' && Number.isFinite(rawElo)) {
    const target = Math.max(600, Math.min(3500, Math.round(rawElo)));
    const closest = BOT_LADDER.reduce((a, b) => (Math.abs(b.elo - target) < Math.abs(a.elo - target) ? b : a));
    if (Math.abs(closest.elo - target) <= 90) return { botId: closest.id, elo: closest.elo };
    if (target >= 1320 && target <= 3190) return { botId: 'custom', elo: target };
    return { botId: closest.id, elo: closest.elo };
  }
  return { botId: 'club', elo: 1550 };
}

export function createTrainingPlayTools(services: AssistantServices): RegisteredTool[] {
  return [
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
          'Starts a game against a local bot (beginner/Mark 800, kid/Lily 1000, cafe/Jack 1200, student/Leo 1350, club/Emma 1550, attacker/Max 1700, solid/Sophie 2000, expert/Daniel 2250, master/Elena 2500, full Stockfish, leela, maia-1100..1900, or custom Elo). Can start from the standard position or play out the active board FEN.',
        parameters: {
          type: 'object',
          properties: {
            bot: {
              type: 'string',
              description: 'Bot id or name (e.g. "club", "attacker", "leela", "maia-1500", "custom", "full")',
            },
            elo: { type: 'number', description: 'Target Elo (600-3500); automatically chooses the closest bot or custom Elo' },
            color: { type: 'string', enum: ['white', 'black', 'random'], description: 'Side the user plays (default white)' },
            timeControl: {
              type: 'string',
              description: 'Optional clock preset: "1+0", "2+1", "3+0", "3+2", "5+0", "5+3", "10+0", "10+5", "15+10", "30+0"',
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
        });
        return { ok: true, botId: picked.botId, elo: picked.elo ?? null, color, tc: tc ?? null, fromCustomFen: Boolean(startFen) };
      },
    },
    {
      tier: 'read',
      labelEl: 'Κοινή ανάλυση',
      labelEn: 'Shared analysis',
      schema: {
        name: 'start_shared_analysis',
        description:
          'Starts a new live Shared Analysis room (play.ruruchess.com) with a shareable link, optionally pre-loaded with the currently open board game or FEN.',
        parameters: {
          type: 'object',
          properties: {
            fromCurrentBoard: {
              type: 'boolean',
              description: 'If true (default), copies the current board PGN/FEN into the new Shared Analysis room',
            },
            fen: { type: 'string', description: 'Optional explicit starting FEN' },
            pgn: { type: 'string', description: 'Optional explicit starting PGN' },
            title: { type: 'string', description: 'Optional tab title' },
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
        pushUi(ctx, {
          kind: 'start_shared_analysis',
          ...(pgn ? { pgn } : fen ? { fen } : {}),
          ...(title ? { title } : {}),
        });
        return { ok: true, started: true, preloaded: Boolean(pgn || fen) };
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
