/**
 * Phase 1 Full-Hands Ruru Assistant tools: direct, board-verified control over the open BoardWindow
 * and top-level app navigation. Every move, FEN, PGN, square, and NAG symbol is strictly verified
 * against `Position` / `parseGames` / `textToNag` before emitting any `AssistantUiAction`.
 */
import crypto from 'node:crypto';
import { Position, START_FEN } from '../../core/chess.ts';
import { textToNag } from '../../core/nag.ts';
import { parseGames } from '../../core/pgn.ts';
import type {
  AssistantAppTab,
  AssistantShapeColor,
  AssistantUiAction,
  ConfirmationCard,
} from '../../core/assistant/types.ts';
import type { RegisteredTool, ToolRunContext } from './registry.ts';

const SHAPE_COLORS: Record<string, AssistantShapeColor> = {
  r: 'R',
  red: 'R',
  κόκκινο: 'R',
  κοκκινο: 'R',
  g: 'G',
  green: 'G',
  πράσινο: 'G',
  πρασινο: 'G',
  y: 'Y',
  yellow: 'Y',
  κίτρινο: 'Y',
  κιτρινο: 'Y',
  b: 'B',
  blue: 'B',
  μπλε: 'B',
};

const NAG_ALIASES: Record<string, number> = {
  good: 1,
  great: 1,
  strong: 1,
  mistake: 2,
  brilliant: 3,
  blunder: 4,
  interesting: 5,
  dubious: 6,
  inaccuracy: 6,
  only: 7,
  onlymove: 7,
  equal: 10,
  unclear: 13,
  compensation: 44,
  novelty: 146,
  καλη: 1,
  δυνατη: 1,
  λαθος: 2,
  εξαιρετικη: 3,
  σοβαρολαθος: 4,
  ενδιαφερουσα: 5,
  αμφιβολη: 6,
  ανακριβεια: 6,
  μοναδικη: 7,
  ιση: 10,
  ασαφης: 13,
  καινοτομια: 146,
};

const APP_TABS = new Set<AssistantAppTab>([
  'library',
  'tactics',
  'bots',
  'tournaments',
  'minigames',
  'books',
  'friend',
  'share',
  'watch',
  'prep',
  'otb',
  'settings',
  'notes',
  'new_board',
]);

const ALLOWED_HEADERS = new Set([
  'White',
  'Black',
  'Event',
  'Site',
  'Date',
  'Round',
  'Result',
  'WhiteElo',
  'BlackElo',
  'ECO',
  'Annotator',
]);

function parseSquare0x88(raw: string): number {
  const s = raw.trim().toLowerCase();
  if (!/^[a-h][1-8]$/.test(s)) return -1;
  const f = s.charCodeAt(0) - 97;
  const r = s.charCodeAt(1) - 49;
  return (r << 4) | f;
}

function parseShapeColor(raw: unknown): AssistantShapeColor {
  if (typeof raw !== 'string') return 'G';
  const k = raw.trim().toLowerCase();
  return SHAPE_COLORS[k] ?? 'G';
}

export function resolveNagToken(raw: unknown): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 200) return raw;
  if (typeof raw !== 'string') return 0;
  const s = raw.trim();
  if (!s) return 0;
  if (/^\$\d{1,3}$/.test(s)) return parseInt(s.slice(1), 10);
  const direct = textToNag(s);
  if (direct) return direct;
  const norm = s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s_-]+/g, '');
  return NAG_ALIASES[norm] ?? 0;
}

/** Tokenize a SAN/UCI list or inline move sequence ("1. e4 c5 2. Nf3 d6" or ["e4", "c5", "Nf3"]). */
export function parseMoveTokens(raw: unknown): string[] {
  const pieces: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') pieces.push(item);
    }
  } else if (typeof raw === 'string') {
    pieces.push(raw);
  }
  const out: string[] = [];
  for (const chunk of pieces) {
    const cleaned = chunk
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/\b\d+\.+/g, ' ')
      .replace(/[⟨⟩]/g, ' ');
    for (const tok of cleaned.split(/[\s,;]+/)) {
      const t = tok.trim().replace(/[!?]+$/, '');
      if (!t || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)) continue;
      out.push(t);
    }
  }
  return out;
}

function currentFenOf(ctx: ToolRunContext): string {
  return ctx.virtualFen || ctx.board?.fen || START_FEN;
}

function pushUi(ctx: ToolRunContext, ...actions: AssistantUiAction[]): void {
  if (!ctx.uiActions) ctx.uiActions = [];
  ctx.uiActions.push(...actions);
}

function resolvePgnPositionAtPly(pgn: string, targetPly: number): { fen: string; ply: number; totalPlies: number } | null {
  try {
    const games = parseGames(pgn);
    const g = games[0]?.game;
    if (!g) return null;
    const main = [g.root, ...g.mainline()];
    const clamped = Math.max(0, Math.min(main.length - 1, targetPly));
    return { fen: main[clamped].fen, ply: clamped, totalPlies: main.length - 1 };
  } catch {
    return null;
  }
}

export function createBoardTools(): RegisteredTool[] {
  return [
    {
      tier: 'read',
      labelEl: 'Κινήσεις σκακιέρας',
      labelEn: 'Play moves',
      schema: {
        name: 'board_play_moves',
        description:
          'Plays one or more verified chess moves on the active board (mainline or sideline variation), with optional comment and NAG symbols on the final move. Opens a new board if none is open. Every move is strictly verified for legality.',
        parameters: {
          type: 'object',
          properties: {
            moves: {
              type: 'array',
              items: { type: 'string' },
              description: 'Ordered SAN or UCI moves from the active position (e.g. ["e4", "c5", "Nf3"])',
            },
            asVariation: {
              type: 'boolean',
              description: 'If true, adds the sequence as a variation instead of following the mainline',
            },
            comment: {
              type: 'string',
              description: 'Optional comment to attach to the last played move',
            },
            symbols: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional NAG symbols for the last played move (e.g. ["!", "+="])',
            },
          },
          required: ['moves'],
        },
      },
      execute: async (args, ctx) => {
        const tokens = parseMoveTokens(args.moves);
        if (!tokens.length) return { ok: false, error: 'No moves provided.' };
        const startFen = currentFenOf(ctx);
        const pos = Position.fromFen(startFen);
        const ucis: string[] = [];
        const sans: string[] = [];
        for (const tok of tokens.slice(0, 40)) {
          const mv = pos.parseSan(tok) || pos.parseUci(tok);
          if (!mv) {
            const sample = pos.legalMoves().slice(0, 24).map((m) => pos.san(m));
            return {
              ok: false,
              error: `Illegal move "${tok}" at ply ${ucis.length} from ${pos.fen()}.`,
              playedSoFar: sans,
              legalMovesSample: sample,
            };
          }
          sans.push(pos.san(mv));
          ucis.push(pos.moveToUci(mv));
          pos.makeMove(mv);
          ctx.seenFens.add(pos.fen());
        }
        ctx.virtualFen = pos.fen();
        const asVariation = Boolean(args.asVariation);
        const actions: AssistantUiAction[] = [{ kind: 'play_moves', ucis, ...(asVariation ? { asVariation: true } : {}) }];
        if (typeof args.comment === 'string' && args.comment.trim()) {
          actions.push({ kind: 'set_comment', text: args.comment.trim(), mode: 'replace' });
        }
        if (Array.isArray(args.symbols) && args.symbols.length) {
          const nags = args.symbols.map(resolveNagToken).filter((n) => n > 0);
          if (nags.length) actions.push({ kind: 'set_nags', nags, mode: 'add' });
        }
        pushUi(ctx, ...actions);
        return {
          ok: true,
          playedSan: sans,
          playedUci: ucis,
          resultingFen: pos.fen(),
          sideToMove: pos.turn === 0 ? 'white' : 'black',
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Πλοήγηση σκακιέρας',
      labelEn: 'Navigate board',
      schema: {
        name: 'board_navigate',
        description: 'Navigates the active game board: start, end, back, forward, or a specific mainline ply/move number.',
        parameters: {
          type: 'object',
          properties: {
            target: {
              type: 'string',
              enum: ['start', 'end', 'back', 'forward', 'ply'],
              description: 'Where to move on the game tree',
            },
            ply: {
              type: 'number',
              description: 'Half-move index when target is "ply" (0 = start, 1 = 1.White, 2 = 1...Black, etc.)',
            },
            moveNumber: {
              type: 'number',
              description: 'Optional fullmove number (converted to ply automatically if ply is omitted)',
            },
            side: {
              type: 'string',
              enum: ['white', 'black'],
              description: 'Side for moveNumber (default white)',
            },
            steps: {
              type: 'number',
              description: 'Number of half-moves for "back" or "forward" (default 1)',
            },
          },
          required: ['target'],
        },
      },
      execute: async (args, ctx) => {
        const target = String(args.target ?? '');
        if (!['start', 'end', 'back', 'forward', 'ply'].includes(target)) {
          return { ok: false, error: 'Invalid navigation target.' };
        }
        const steps = typeof args.steps === 'number' ? Math.max(1, Math.min(200, Math.round(args.steps))) : 1;
        let ply: number | undefined;
        if (target === 'ply') {
          if (typeof args.ply === 'number' && Number.isFinite(args.ply)) {
            ply = Math.max(0, Math.round(args.ply));
          } else if (typeof args.moveNumber === 'number' && Number.isFinite(args.moveNumber)) {
            const mn = Math.max(1, Math.round(args.moveNumber));
            ply = args.side === 'black' ? mn * 2 : mn * 2 - 1;
          } else {
            return { ok: false, error: 'Provide ply or moveNumber when target is "ply".' };
          }
        }

        pushUi(ctx, {
          kind: 'navigate',
          target: target as 'start' | 'end' | 'back' | 'forward' | 'ply',
          ...(ply !== undefined ? { ply } : {}),
          ...(target === 'back' || target === 'forward' ? { steps } : {}),
        });

        // Update virtualFen if we have the game PGN so follow-up tools see the navigated position
        let navResult: { fen: string; ply: number; totalPlies: number } | null = null;
        if (ctx.board?.pgn) {
          const curPly = ctx.board.ply ?? 0;
          const total = ctx.board.totalPlies ?? 0;
          const desired =
            target === 'start'
              ? 0
              : target === 'end'
                ? total
                : target === 'back'
                  ? curPly - steps
                  : target === 'forward'
                    ? curPly + steps
                    : (ply ?? curPly);
          navResult = resolvePgnPositionAtPly(ctx.board.pgn, desired);
          if (navResult) {
            ctx.virtualFen = navResult.fen;
            ctx.seenFens.add(navResult.fen);
          }
        }
        return {
          ok: true,
          target,
          ...(ply !== undefined ? { ply } : {}),
          ...(navResult ? { resultingFen: navResult.fen, currentPly: navResult.ply, totalPlies: navResult.totalPlies } : {}),
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Σχολιασμός κίνησης',
      labelEn: 'Annotate move',
      schema: {
        name: 'board_annotate',
        description:
          'Adds, appends, replaces, or clears comments and/or NAG symbols (!, !!, ?, ??, !?, ?!, □, =, +=, =+, +/-, -/+, +-, -+, ∞, N) on the current move of the active board.',
        parameters: {
          type: 'object',
          properties: {
            comment: { type: 'string', description: 'Comment text to set or append (empty string clears when commentMode is "replace")' },
            commentMode: { type: 'string', enum: ['replace', 'append'], description: 'Whether to replace or append to existing comment (default replace)' },
            beforeMove: { type: 'boolean', description: 'If true, writes a pre-move comment before the move instead of after' },
            symbols: {
              type: 'array',
              items: { type: 'string' },
              description: 'Symbols or names to apply, e.g. ["!", "+="] or ["blunder"] or ["□"]',
            },
            nagMode: {
              type: 'string',
              enum: ['add', 'replace', 'clear'],
              description: 'How to update NAG symbols (default add; use "clear" to remove all NAGs on current move)',
            },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        let didAny = false;
        const appliedNags: number[] = [];
        if (typeof args.comment === 'string') {
          const mode = args.commentMode === 'append' ? 'append' : 'replace';
          pushUi(ctx, {
            kind: 'set_comment',
            text: args.comment.trim(),
            mode,
            ...(args.beforeMove === true ? { before: true } : {}),
          });
          didAny = true;
        }
        const nagMode = args.nagMode === 'clear' || args.nagMode === 'replace' ? args.nagMode : 'add';
        if (nagMode === 'clear') {
          pushUi(ctx, { kind: 'set_nags', nags: [], mode: 'clear' });
          didAny = true;
        } else if (Array.isArray(args.symbols) && args.symbols.length) {
          for (const raw of args.symbols) {
            const n = resolveNagToken(raw);
            if (n > 0) appliedNags.push(n);
          }
          if (!appliedNags.length) {
            return { ok: false, error: 'None of the provided NAG symbols were recognized.' };
          }
          pushUi(ctx, { kind: 'set_nags', nags: appliedNags, mode: nagMode });
          didAny = true;
        }
        if (!didAny) return { ok: false, error: 'Provide comment, symbols, or nagMode="clear".' };
        return {
          ok: true,
          commentUpdated: typeof args.comment === 'string',
          nags: appliedNags,
          nagMode,
        };
      },
    },
    {
      tier: 'read',
      labelEl: 'Βέλη & τετράγωνα',
      labelEn: 'Board graphics',
      schema: {
        name: 'board_draw_shapes',
        description:
          'Draws colored arrows and/or highlighted squares on the active board, or clears existing graphics (set clearFirst: true with empty arrays).',
        parameters: {
          type: 'object',
          properties: {
            arrows: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  from: { type: 'string', description: 'Origin square (a1-h8)' },
                  to: { type: 'string', description: 'Target square (a1-h8)' },
                  color: { type: 'string', enum: ['green', 'red', 'yellow', 'blue'], description: 'Arrow color (default green)' },
                },
                required: ['from', 'to'],
              },
              description: 'Arrows to draw on the board',
            },
            squares: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  square: { type: 'string', description: 'Square to highlight (a1-h8)' },
                  color: { type: 'string', enum: ['green', 'red', 'yellow', 'blue'], description: 'Highlight color (default green)' },
                },
                required: ['square'],
              },
              description: 'Squares to highlight on the board',
            },
            clearFirst: {
              type: 'boolean',
              description: 'If true, clears existing arrows and highlights before drawing',
            },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const shapes: Array<{ color: AssistantShapeColor; from: number; to: number }> = [];
        const invalid: string[] = [];
        if (Array.isArray(args.arrows)) {
          for (const a of args.arrows.slice(0, 20)) {
            if (!a || typeof a !== 'object') continue;
            const rec = a as Record<string, unknown>;
            const from = parseSquare0x88(String(rec.from ?? ''));
            const to = parseSquare0x88(String(rec.to ?? ''));
            if (from < 0 || to < 0) {
              invalid.push(`${rec.from}->${rec.to}`);
              continue;
            }
            shapes.push({ color: parseShapeColor(rec.color), from, to });
          }
        }
        if (Array.isArray(args.squares)) {
          for (const s of args.squares.slice(0, 20)) {
            if (!s || typeof s !== 'object') continue;
            const rec = s as Record<string, unknown>;
            const sq = parseSquare0x88(String(rec.square ?? ''));
            if (sq < 0) {
              invalid.push(String(rec.square ?? ''));
              continue;
            }
            shapes.push({ color: parseShapeColor(rec.color), from: sq, to: sq });
          }
        }
        const clearFirst = Boolean(args.clearFirst);
        if (!shapes.length && !clearFirst) {
          return { ok: false, error: 'No valid arrows or squares provided.', invalid };
        }
        pushUi(ctx, { kind: 'draw_shapes', shapes, ...(clearFirst ? { clearFirst: true } : {}) });
        return { ok: true, drawn: shapes.length, clearedFirst: clearFirst, ...(invalid.length ? { invalid } : {}) };
      },
    },
    {
      tier: 'read',
      labelEl: 'Επεξεργασία παρτίδας',
      labelEn: 'Edit game',
      schema: {
        name: 'board_edit_game',
        description:
          'Edits the active game tree (promote variation, make mainline, delete variation/remaining moves, undo/redo), updates PGN headers (White, Black, Event, Result, etc.), or loads a FEN / PGN position.',
        parameters: {
          type: 'object',
          properties: {
            treeOp: {
              type: 'string',
              enum: ['promote', 'make_mainline', 'delete_variation', 'delete_remaining', 'undo', 'redo'],
              description: 'Tree edit or undo/redo operation on the active move',
            },
            headers: {
              type: 'object',
              description: 'Header fields to update (White, Black, Event, Site, Date, Round, Result, WhiteElo, BlackElo, ECO)',
            },
            loadFen: { type: 'string', description: 'Valid FEN string to set up on the board' },
            loadPgn: { type: 'string', description: 'Valid PGN game to load on the board' },
            orientation: { type: 'string', enum: ['white', 'black'], description: 'Board orientation when loading FEN/PGN' },
            newTab: { type: 'boolean', description: 'If true when loading FEN/PGN, opens in a new board tab instead of replacing the current one' },
            title: { type: 'string', description: 'Optional tab title when opening a new board tab' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        let didAny = false;
        if (typeof args.loadFen === 'string' && args.loadFen.trim()) {
          const fen = args.loadFen.trim();
          let normFen: string;
          try {
            normFen = Position.fromFen(fen).fen();
          } catch {
            return { ok: false, error: `Invalid FEN: ${fen}` };
          }
          ctx.virtualFen = normFen;
          ctx.seenFens.add(normFen);
          pushUi(ctx, {
            kind: 'load_game',
            fen: normFen,
            ...(args.orientation === 'white' || args.orientation === 'black' ? { orientation: args.orientation } : {}),
            ...(args.newTab === true ? { newTab: true } : {}),
            ...(typeof args.title === 'string' && args.title.trim() ? { title: args.title.trim() } : {}),
          });
          didAny = true;
        } else if (typeof args.loadPgn === 'string' && args.loadPgn.trim()) {
          const pgn = args.loadPgn.trim();
          const parsed = parseGames(pgn);
          const g = parsed[0]?.game;
          if (!g) return { ok: false, error: 'Could not parse any valid game from PGN.' };
          const main = g.mainline();
          const endFen = main.length ? main[main.length - 1].fen : g.root.fen;
          ctx.virtualFen = g.root.fen;
          ctx.seenFens.add(g.root.fen);
          ctx.seenFens.add(endFen);
          pushUi(ctx, {
            kind: 'load_game',
            pgn,
            ...(args.orientation === 'white' || args.orientation === 'black' ? { orientation: args.orientation } : {}),
            ...(args.newTab === true ? { newTab: true } : {}),
            ...(typeof args.title === 'string' && args.title.trim() ? { title: args.title.trim() } : {}),
          });
          didAny = true;
        }
        if (args.headers && typeof args.headers === 'object' && !Array.isArray(args.headers)) {
          const clean: Record<string, string> = {};
          for (const [k, v] of Object.entries(args.headers as Record<string, unknown>)) {
            if (ALLOWED_HEADERS.has(k) && typeof v === 'string') clean[k] = v.trim();
          }
          if (Object.keys(clean).length) {
            pushUi(ctx, { kind: 'set_headers', headers: clean });
            didAny = true;
          }
        }
        if (
          typeof args.treeOp === 'string' &&
          ['promote', 'make_mainline', 'delete_variation', 'delete_remaining', 'undo', 'redo'].includes(args.treeOp)
        ) {
          pushUi(ctx, {
            kind: 'edit_tree',
            op: args.treeOp as 'promote' | 'make_mainline' | 'delete_variation' | 'delete_remaining' | 'undo' | 'redo',
          });
          didAny = true;
        }
        if (!didAny) return { ok: false, error: 'No valid edit operation provided.' };
        return { ok: true, ...(ctx.virtualFen ? { resultingFen: ctx.virtualFen } : {}) };
      },
    },
    {
      tier: 'read',
      labelEl: 'Έλεγχος σκακιέρας',
      labelEn: 'Board controls',
      schema: {
        name: 'board_controls',
        description:
          'Controls the active board and assistant UI: flip board orientation, open/close Engine, Reference, Full Analysis, or Symbols panels, start Full Game Analysis immediately, or turn off live voice microphone mode (stopVoice: true).',
        parameters: {
          type: 'object',
          properties: {
            flip: { type: 'boolean', description: 'Toggle board orientation' },
            orientation: { type: 'string', enum: ['white', 'black'], description: 'Set explicit board orientation' },
            openEngine: { type: 'boolean', description: 'Open (true) or close (false) the local Engine panel' },
            openReference: { type: 'boolean', description: 'Open (true) or close (false) the Reference opening tree panel' },
            openFullAnalysis: { type: 'boolean', description: 'Open (true) or close (false) the Full Analysis panel' },
            openSymbols: { type: 'boolean', description: 'Open (true) or close (false) the Symbols & graphics panel' },
            startFullAnalysis: { type: 'boolean', description: 'Immediately start Full Game Analysis on the open game' },
            analysisPreset: { type: 'string', enum: ['fast', 'normal', 'deep'], description: 'Depth preset when starting Full Analysis (default fast)' },
            analysisSides: { type: 'string', enum: ['both', 'white', 'black'], description: 'Which sides to analyze (default both)' },
            stopVoice: { type: 'boolean', description: 'Set true to immediately turn off live microphone voice listening' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        const panes: Partial<Record<'engine' | 'tree' | 'review' | 'symbols', boolean>> = {};
        if (typeof args.openEngine === 'boolean') panes.engine = args.openEngine;
        if (typeof args.openReference === 'boolean') panes.tree = args.openReference;
        if (typeof args.openFullAnalysis === 'boolean') panes.review = args.openFullAnalysis;
        if (typeof args.openSymbols === 'boolean') panes.symbols = args.openSymbols;
        const startFullAnalysis =
          args.startFullAnalysis === true
            ? {
                preset:
                  args.analysisPreset === 'normal' || args.analysisPreset === 'deep'
                    ? (args.analysisPreset as 'normal' | 'deep')
                    : ('fast' as const),
                sides:
                  args.analysisSides === 'white' || args.analysisSides === 'black'
                    ? (args.analysisSides as 'white' | 'black')
                    : ('both' as const),
              }
            : undefined;
        if (startFullAnalysis) panes.review = true;
        const flip = args.flip === true;
        const stopVoice = args.stopVoice === true;
        const orientation = args.orientation === 'white' || args.orientation === 'black' ? args.orientation : undefined;
        if (!flip && !orientation && !Object.keys(panes).length && !startFullAnalysis && !stopVoice) {
          return { ok: false, error: 'No board control action specified.' };
        }
        if (flip || orientation || Object.keys(panes).length || startFullAnalysis) {
          pushUi(ctx, {
            kind: 'board_view',
            ...(flip ? { flip: true } : {}),
            ...(orientation ? { orientation } : {}),
            ...(Object.keys(panes).length ? { panes } : {}),
            ...(startFullAnalysis ? { startFullAnalysis } : {}),
          });
        }
        if (stopVoice) {
          pushUi(ctx, { kind: 'stop_voice' });
        }
        return { ok: true, flip, orientation: orientation ?? null, panes, startedFullAnalysis: Boolean(startFullAnalysis), stoppedVoice: stopVoice };
      },
    },
    {
      tier: 'read',
      labelEl: 'Άνοιγμα ενότητας',
      labelEn: 'Open section',
      schema: {
        name: 'open_app_section',
        description:
          'Opens or switches to any top-level section of Ruru Chess: Databases (library), Improve/Tactics (tactics), Play with Bots (bots), Private Tournaments & Classes (tournaments), Minigames with puzzles (minigames), Books (books), Play a Friend (friend), Shared Analysis (share), Watch Live (watch), Opponent Prep (prep), OTB Tournaments (otb), Settings (settings), Patch Notes (notes), or a fresh Board tab (new_board).',
        parameters: {
          type: 'object',
          properties: {
            section: {
              type: 'string',
              enum: ['library', 'tactics', 'bots', 'tournaments', 'minigames', 'books', 'friend', 'share', 'watch', 'prep', 'otb', 'settings', 'notes', 'new_board'],
              description: 'Target screen/tab to open',
            },
            fen: { type: 'string', description: 'Optional FEN when section is "new_board"' },
            pgn: { type: 'string', description: 'Optional PGN when section is "new_board"' },
            engine: { type: 'boolean', description: 'Start engine immediately when section is "new_board"' },
            title: { type: 'string', description: 'Optional tab title for "new_board"' },
          },
          required: ['section'],
        },
      },
      execute: async (args, ctx) => {
        const sec = String(args.section ?? '').trim() as AssistantAppTab;
        if (!APP_TABS.has(sec)) return { ok: false, error: `Unknown section: ${sec}` };
        let normFen: string | undefined;
        if (typeof args.fen === 'string' && args.fen.trim()) {
          try {
            normFen = Position.fromFen(args.fen.trim()).fen();
            ctx.virtualFen = normFen;
            ctx.seenFens.add(normFen);
          } catch {
            return { ok: false, error: `Invalid FEN: ${args.fen}` };
          }
        }
        const pgn = typeof args.pgn === 'string' && args.pgn.trim() ? args.pgn.trim() : undefined;
        if (pgn && !parseGames(pgn).length) return { ok: false, error: 'Invalid PGN.' };
        pushUi(ctx, {
          kind: 'open_app_tab',
          tab: sec,
          ...(normFen ? { fen: normFen } : {}),
          ...(pgn ? { pgn } : {}),
          ...(args.engine === true ? { engine: true } : {}),
          ...(typeof args.title === 'string' && args.title.trim() ? { title: args.title.trim() } : {}),
        });
        return { ok: true, opened: sec };
      },
    },
    {
      tier: 'confirm',
      labelEl: 'Αποθήκευση παρτίδας',
      labelEn: 'Save game',
      schema: {
        name: 'save_active_game',
        description:
          'Proposes saving the currently open game in the active board tab to its database (or opening the database picker). Never writes to disk without user confirmation.',
        parameters: {
          type: 'object',
          properties: {
            note: { type: 'string', description: 'Short label describing what is being saved' },
          },
          required: [],
        },
      },
      execute: async (args, ctx) => {
        if (!ctx.board) {
          return { ok: false, error: 'No active board tab is currently open.' };
        }
        const label =
          (typeof args.note === 'string' && args.note.trim()) ||
          [ctx.board.white, ctx.board.black].filter(Boolean).join(' vs ') ||
          (ctx.lang === 'el' ? 'Ενεργή παρτίδα' : 'Active game');
        const card: ConfirmationCard = {
          id: crypto.randomUUID().slice(0, 10),
          kind: 'save_active_game',
          titleEl: 'Αποθήκευση παρτίδας',
          titleEn: 'Save game',
          summaryEl: label,
          summaryEn: label,
          payload: { tabId: ctx.board.tabId ?? '', label },
          status: 'pending',
        };
        ctx.confirmations.push(card);
        return { queuedForConfirmation: true, cardId: card.id };
      },
    },
  ];
}
