/**
 * Bot match helpers for Private Tournaments:
 * - Resolves any `TournamentBot` (`beginner`..`full`, `leela`, `maia-<elo>`, or `custom` at any Elo) to a `BotSpec`.
 * - Runs fast, 100% real Bot-vs-Bot chess games via `/api/engine/move` (or `/api/engine/human` for Maia),
 *   returning an official tournament result (`1-0`, `0-1`, `1/2`) and a complete valid PGN to store in Library.
 */
import { Position, START_FEN } from '../../core/chess.ts';
import { Game } from '../../core/game.ts';
import { parseGames, writeGame } from '../../core/pgn.ts';
import type { Result, TournamentBot } from '../../core/tournament/types.ts';
import { api, type PvLine } from '../api.ts';
import {
  ENGINE_BOTS,
  LEELA_BOT,
  avoidRepetition,
  chooseBotMove,
  lineScore,
  maiaBot,
  repetitionKey,
  sampleHuman,
  type BotSpec,
} from '../play/bots.ts';

/** Convert a stored `TournamentBot` descriptor into a playable `BotSpec`. */
export function botSpecFor(bot: TournamentBot, displayName?: string): BotSpec {
  const maiaMatch = /^maia-(\d+)$/i.exec(bot.botId);
  if (maiaMatch) {
    const spec = maiaBot(Number(maiaMatch[1]));
    return displayName ? { ...spec, name: [displayName, displayName] } : spec;
  }
  if (bot.botId === 'leela') {
    return displayName ? { ...LEELA_BOT, name: [displayName, displayName] } : LEELA_BOT;
  }
  const preset = ENGINE_BOTS.find((b) => b.id === bot.botId);
  if (preset) {
    return displayName ? { ...preset, name: [displayName, displayName] } : preset;
  }
  // Custom Elo bot (supports full 600..3190 range cleanly on Stockfish/UCI engines)
  const elo = Math.max(600, Math.min(3190, Math.round(bot.elo)));
  const label = displayName || `Bot ${elo}`;
  if (elo < 1320) {
    const skill = Math.max(0, Math.min(4, Math.round((elo - 750) / 140)));
    const nodes = Math.max(600, Math.min(18_000, Math.round(600 + ((elo - 600) / 720) * 16_000)));
    const blunder = elo < 950 ? 0.1 : elo < 1150 ? 0.04 : 0.015;
    const window = elo < 950 ? 350 : elo < 1150 ? 180 : 100;
    return {
      id: 'custom',
      name: [label, label],
      blurb: [`Bot επιπέδου ~${elo}`, `Bot rated ~${elo}`],
      elo,
      style: 'balanced',
      strength: { skill },
      movetime: 150,
      nodes,
      multipv: 4,
      window,
      blunder,
      book: 0,
      says: { hi: ['Έτοιμο.', 'Ready.'], won: ['Καλή παρτίδα.', 'Good game.'], lost: ['Μπράβο σου.', 'Well played.'], draw: ['Ισοπαλία.', 'Draw.'] },
    };
  }
  return {
    id: 'custom',
    name: [label, label],
    blurb: [`Bot επιπέδου ~${elo}`, `Bot rated ~${elo}`],
    elo,
    style: 'balanced',
    strength: { elo },
    movetime: 400,
    nodes: 0,
    multipv: 2,
    window: elo < 1700 ? 50 : elo < 2100 ? 25 : 10,
    blunder: 0,
    book: 0,
    says: { hi: ['Έτοιμο.', 'Ready.'], won: ['Καλή παρτίδα.', 'Good game.'], lost: ['Μπράβο σου.', 'Well played.'], draw: ['Ισοπαλία.', 'Draw.'] },
  };
}

/** Patch PGN headers of a played game so the saved tournament DB game carries exact tournament metadata. */
export function patchTournamentPgnHeaders(
  rawPgn: string,
  headers: {
    event: string;
    date: string;
    round: string;
    white: string;
    black: string;
    whiteElo?: number;
    blackElo?: number;
    result: Result;
  },
): string {
  const pgnRes = headers.result === '1/2' ? '1/2-1/2' : headers.result;
  const parsed = parseGames(rawPgn)[0]?.game;
  const game = parsed ?? new Game();
  game.headers = {
    ...game.headers,
    Event: headers.event,
    Site: 'Ruru Chess',
    Date: headers.date.replace(/-/g, '.'),
    Round: headers.round,
    White: headers.white,
    Black: headers.black,
    ...(headers.whiteElo ? { WhiteElo: String(headers.whiteElo) } : {}),
    ...(headers.blackElo ? { BlackElo: String(headers.blackElo) } : {}),
    Result: pgnRes,
  };
  return writeGame(game);
}

/** Fast engine move for Bot-vs-Bot tournament simulation (no artificial human delay, respects bot strength). */
async function fastBotMove(
  bot: BotSpec,
  pos: Position,
  moves: string[],
  fens: string[],
  engineId: string,
  leelaId: string,
  signal?: AbortSignal,
): Promise<{ uci: string | null; score: number | null }> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const fen = pos.fen();
  const whiteToMove = pos.turn === 0;
  const history = moves.length ? { startFen: START_FEN, moves } : {};

  // Slight opening variety on plies 0..3 so identical bots don't play the exact same game every round!
  if (moves.length < 4 && bot.kind !== 'maia') {
    const r = await api.post<{ bestmove?: string; line: PvLine | null; lines?: PvLine[] }>(
      '/api/engine/move',
      {
        engineId: bot.kind === 'leela' ? leelaId || undefined : engineId || undefined,
        fen,
        multipv: 5,
        movetime: 45,
        ...history,
      },
      { signal },
    );
    const lines = (r.lines ?? (r.line ? [r.line] : [])).filter((l) => l.uci.length);
    if (lines.length) {
      const topScore = lineScore(lines[0], whiteToMove);
      const near = lines.filter((l) => topScore - lineScore(l, whiteToMove) <= 45);
      const pick = near[Math.floor(Math.random() * near.length)] ?? lines[0];
      return { uci: pick.uci[0], score: lineScore(pick, whiteToMove) };
    }
  }

  if (bot.kind === 'maia') {
    const r = await api.post<{ moves: Array<{ uci: string; p: number }>; bestmove?: string }>(
      '/api/engine/human',
      { elo: bot.maiaElo, fen, ...history },
      { signal },
    );
    return { uci: sampleHuman(r.moves) ?? r.bestmove ?? null, score: null };
  }

  if (bot.blunder > 0 && Math.random() < bot.blunder) {
    const legal = pos.legalMoves();
    if (legal.length) {
      return { uci: pos.moveToUci(legal[Math.floor(Math.random() * legal.length)]), score: null };
    }
  }

  const strength = bot.strength.elo ? { elo: bot.strength.elo } : bot.strength.skill !== undefined ? { skill: bot.strength.skill } : {};
  const fastNodes = bot.nodes > 0 ? Math.min(bot.nodes, 16_000) : 0;
  const fastTime = bot.elo >= 2400 ? 85 : bot.elo >= 1800 ? 60 : 40;
  const limits = fastNodes ? { nodes: fastNodes } : { movetime: fastTime };
  const multipv = Math.max(bot.multipv, 3);

  const r = await api.post<{ bestmove?: string; line: PvLine | null; lines?: PvLine[] }>(
    '/api/engine/move',
    {
      engineId: bot.kind === 'leela' ? leelaId || undefined : engineId || undefined,
      fen,
      multipv,
      ...limits,
      ...strength,
      ...history,
      ...(bot.kind === 'leela' ? { play: true } : {}),
    },
    { signal },
  );

  const lines = (r.lines ?? (r.line ? [r.line] : [])).filter((l) => l.uci.length);
  const picked = bot.multipv > 1 ? chooseBotMove(lines, bot, whiteToMove) : null;
  let uci = picked ?? r.bestmove ?? lines[0]?.uci[0] ?? null;

  if (lines.length > 1 && fens.length > 2) {
    const seen = new Map<string, number>();
    for (const f of fens) seen.set(repetitionKey(f), (seen.get(repetitionKey(f)) ?? 0) + 1);
    const cands = lines
      .map((l) => {
        const p2 = Position.fromFen(fen);
        const mv = p2.parseUci(l.uci[0]);
        if (!mv) return null;
        p2.makeMove(mv);
        return { uci: l.uci[0], score: lineScore(l, whiteToMove), seen: seen.get(repetitionKey(p2.fen())) ?? 0, dead: false };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);
    const alt = avoidRepetition(cands, Math.max(15, Math.min(45, bot.window / 2)));
    const pickedSeen = uci ? (cands.find((c) => c.uci === uci)?.seen ?? 0) : 0;
    if (alt && (pickedSeen > 0 || bot.multipv === 1)) uci = alt;
  }

  const line = lines.find((l) => l.uci[0] === uci) ?? lines[0];
  return { uci, score: line ? lineScore(line, whiteToMove) : null };
}

export interface LiveBotSnap {
  fen: string;
  lastMove?: string;
  sans: string[];
  plies: number;
  scoreCp: number | null;
}

/**
 * Play a complete Bot-vs-Bot chess game using the user's local engine and return the verified result & PGN.
 * Supports live move-by-move callbacks (`onUpdate`) and dynamic pacing (`getDelayMs`) for Live Spectator mode.
 */
export async function playBotVsBotGame(opts: {
  whiteName: string;
  blackName: string;
  whiteBot: TournamentBot;
  blackBot: TournamentBot;
  event: string;
  roundLabel: string;
  date: string;
  engineId: string;
  leelaId?: string;
  signal?: AbortSignal;
  getDelayMs?: () => number;
  onPly?: (ply: number) => void;
  onUpdate?: (snap: LiveBotSnap) => void;
}): Promise<{ result: Result; pgn: string; plies: number }> {
  const wSpec = botSpecFor(opts.whiteBot, opts.whiteName);
  const bSpec = botSpecFor(opts.blackBot, opts.blackName);

  const pos = Position.fromFen(START_FEN);
  const game = new Game();
  let node = game.root;
  const moves: string[] = [];
  const sans: string[] = [];
  const fens: string[] = [START_FEN];
  const repCounts = new Map<string, number>([[repetitionKey(START_FEN), 1]]);

  let result: Result | null = null;
  let wLostStreak = 0;
  let bLostStreak = 0;
  let drawStreak = 0;
  const MAX_PLIES = 200;

  opts.onUpdate?.({ fen: START_FEN, sans: [], plies: 0, scoreCp: 0 });

  while (moves.length < MAX_PLIES) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const legal = pos.legalMoves();
    if (!legal.length) {
      if (pos.inCheck()) {
        result = pos.turn === 0 ? '0-1' : '1-0';
      } else {
        result = '1/2';
      }
      break;
    }
    if (pos.insufficientMaterial() || pos.halfmove >= 100) {
      result = '1/2';
      break;
    }

    const stepStart = Date.now();
    const isWhite = pos.turn === 0;
    const spec = isWhite ? wSpec : bSpec;
    const picked = await fastBotMove(spec, pos, moves, fens, opts.engineId, opts.leelaId ?? '', opts.signal);
    const mv = (picked.uci ? pos.parseUci(picked.uci) : null) ?? legal[0];
    const uci = pos.moveToUci(mv);
    node = game.addMove(node, mv, pos);
    pos.makeMove(mv);
    const nextFen = pos.fen();
    moves.push(uci);
    sans.push(node.san);
    fens.push(nextFen);
    opts.onPly?.(moves.length);
    const whiteCp = picked.score === null ? null : isWhite ? picked.score : -picked.score;
    opts.onUpdate?.({ fen: nextFen, lastMove: uci, sans: [...sans], plies: moves.length, scoreCp: whiteCp });

    const rk = repetitionKey(nextFen);
    const cnt = (repCounts.get(rk) ?? 0) + 1;
    repCounts.set(rk, cnt);
    if (cnt >= 3) {
      result = '1/2';
      break;
    }

    // Clean resignation / dead-draw adjudication (same spirit as TCEC/engine tournaments)
    if (picked.score !== null) {
      if (isWhite) {
        wLostStreak = picked.score <= -900 ? wLostStreak + 1 : 0;
      } else {
        bLostStreak = picked.score <= -900 ? bLostStreak + 1 : 0;
      }
      if (moves.length >= 30 && wLostStreak >= 4) {
        result = '0-1';
        break;
      }
      if (moves.length >= 30 && bLostStreak >= 4) {
        result = '1-0';
        break;
      }
      if (moves.length >= 90 && Math.abs(picked.score) <= 18) {
        drawStreak++;
        if (drawStreak >= 14) {
          result = '1/2';
          break;
        }
      } else {
        drawStreak = 0;
      }
    }

    const delay = opts.getDelayMs ? opts.getDelayMs() : 0;
    if (delay > 0) {
      const rem = delay - (Date.now() - stepStart);
      if (rem > 15) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, rem);
          opts.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              resolve();
            },
            { once: true },
          );
        });
      }
    }
  }

  if (!result) result = '1/2';
  const pgnRes = result === '1/2' ? '1/2-1/2' : result;
  game.headers = {
    Event: opts.event,
    Site: 'Ruru Chess',
    Date: opts.date.replace(/-/g, '.'),
    Round: opts.roundLabel,
    White: opts.whiteName,
    Black: opts.blackName,
    WhiteElo: String(opts.whiteBot.elo),
    BlackElo: String(opts.blackBot.elo),
    Result: pgnRes,
  };
  return { result, pgn: writeGame(game), plies: moves.length };
}

/** Single-ply stepper state so multiple Bot-vs-Bot boards can progress simultaneously in Live Grid View. */
export interface StepBotMatch {
  whiteName: string;
  blackName: string;
  whiteBot: TournamentBot;
  blackBot: TournamentBot;
  event: string;
  roundLabel: string;
  date: string;
  wSpec: BotSpec;
  bSpec: BotSpec;
  pos: Position;
  game: Game;
  node: ReturnType<Game['addMove']>;
  moves: string[];
  sans: string[];
  fens: string[];
  repCounts: Map<string, number>;
  wLostStreak: number;
  bLostStreak: number;
  drawStreak: number;
  scoreCp: number | null;
  lastMove?: string;
  result: Result | null;
  pgn: string | null;
}

export function createStepBotMatch(opts: {
  whiteName: string;
  blackName: string;
  whiteBot: TournamentBot;
  blackBot: TournamentBot;
  event: string;
  roundLabel: string;
  date: string;
}): StepBotMatch {
  const game = new Game();
  return {
    ...opts,
    wSpec: botSpecFor(opts.whiteBot, opts.whiteName),
    bSpec: botSpecFor(opts.blackBot, opts.blackName),
    pos: Position.fromFen(START_FEN),
    game,
    node: game.root,
    moves: [],
    sans: [],
    fens: [START_FEN],
    repCounts: new Map([[repetitionKey(START_FEN), 1]]),
    wLostStreak: 0,
    bLostStreak: 0,
    drawStreak: 0,
    scoreCp: 0,
    result: null,
    pgn: null,
  };
}

function finalizeStepMatch(m: StepBotMatch, result: Result): void {
  m.result = result;
  const pgnRes = result === '1/2' ? '1/2-1/2' : result;
  m.game.headers = {
    Event: m.event,
    Site: 'Ruru Chess',
    Date: m.date.replace(/-/g, '.'),
    Round: m.roundLabel,
    White: m.whiteName,
    Black: m.blackName,
    WhiteElo: String(m.whiteBot.elo),
    BlackElo: String(m.blackBot.elo),
    Result: pgnRes,
  };
  m.pgn = writeGame(m.game);
}

/** Advance a live Bot-vs-Bot match by 1 ply; returns true if the match just finished. */
export async function stepBotVsBotMatch(
  m: StepBotMatch,
  engineId: string,
  leelaId = '',
  signal?: AbortSignal,
): Promise<boolean> {
  if (m.result) return true;
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const legal = m.pos.legalMoves();
  if (!legal.length) {
    finalizeStepMatch(m, m.pos.inCheck() ? (m.pos.turn === 0 ? '0-1' : '1-0') : '1/2');
    return true;
  }
  if (m.pos.insufficientMaterial() || m.pos.halfmove >= 100 || m.moves.length >= 200) {
    finalizeStepMatch(m, '1/2');
    return true;
  }

  const isWhite = m.pos.turn === 0;
  const spec = isWhite ? m.wSpec : m.bSpec;
  const picked = await fastBotMove(spec, m.pos, m.moves, m.fens, engineId, leelaId, signal);
  const mv = (picked.uci ? m.pos.parseUci(picked.uci) : null) ?? legal[0];
  const uci = m.pos.moveToUci(mv);
  m.node = m.game.addMove(m.node, mv, m.pos);
  m.pos.makeMove(mv);
  const nextFen = m.pos.fen();
  m.moves.push(uci);
  m.sans.push(m.node.san);
  m.fens.push(nextFen);
  m.lastMove = uci;
  m.scoreCp = picked.score === null ? null : isWhite ? picked.score : -picked.score;

  const rk = repetitionKey(nextFen);
  const cnt = (m.repCounts.get(rk) ?? 0) + 1;
  m.repCounts.set(rk, cnt);
  if (cnt >= 3) {
    finalizeStepMatch(m, '1/2');
    return true;
  }

  if (picked.score !== null) {
    if (isWhite) m.wLostStreak = picked.score <= -900 ? m.wLostStreak + 1 : 0;
    else m.bLostStreak = picked.score <= -900 ? m.bLostStreak + 1 : 0;
    if (m.moves.length >= 30 && m.wLostStreak >= 4) {
      finalizeStepMatch(m, '0-1');
      return true;
    }
    if (m.moves.length >= 30 && m.bLostStreak >= 4) {
      finalizeStepMatch(m, '1-0');
      return true;
    }
    if (m.moves.length >= 90 && Math.abs(picked.score) <= 18) {
      m.drawStreak++;
      if (m.drawStreak >= 14) {
        finalizeStepMatch(m, '1/2');
        return true;
      }
    } else {
      m.drawStreak = 0;
    }
  }

  // Check if the move just delivered checkmate / stalemate
  if (!m.pos.legalMoves().length) {
    finalizeStepMatch(m, m.pos.inCheck() ? (m.pos.turn === 0 ? '0-1' : '1-0') : '1/2');
    return true;
  }
  return false;
}
