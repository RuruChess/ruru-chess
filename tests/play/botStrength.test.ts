/** Limited bots play the move the engine weakened, in a game against a person and in a tournament; Leela gets time to think. */
import { afterEach, expect, it, vi } from 'vitest';
import { Position, START_FEN } from '../../src/core/chess.ts';
import { ENGINE_BOTS, LEELA_BOT, type BotSpec } from '../../src/web/play/bots.ts';
import { NO_HINTS, requestBotMove } from '../../src/web/play/session.ts';
import { createStepBotMatch, stepBotVsBotMatch } from '../../src/web/tournament/botMatch.ts';

/** An engine whose lines are the best moves, while its own (weakened) move is the last legal one. */
const requests: Array<{ fen: string; engineId?: string; movetime?: number; elo?: number; skill?: number }> = [];
const weakMove = (fen: string) => {
  const p = Position.fromFen(fen);
  return p.moveToUci(p.legalMoves().at(-1)!);
};
function fakeEngine() {
  requests.length = 0;
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const b = JSON.parse(init.body);
    requests.push(b);
    const p = Position.fromFen(b.fen);
    const lines = p.legalMoves().slice(0, 4).map((m, i) => ({ cp: 30 - i, mate: null, uci: [p.moveToUci(m)], san: [p.moveToUci(m)] }));
    return { ok: true, status: 200, text: async () => JSON.stringify({ bestmove: weakMove(b.fen), line: lines[0], lines }) };
  });
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

it('παρτίδα με άνθρωπο: το bot με Elo παίζει την κίνηση που αδυνάτισε η μηχανή', async () => {
  fakeEngine();
  vi.useFakeTimers();
  const custom: BotSpec = { ...ENGINE_BOTS.at(-1)!, id: 'custom', strength: { elo: 1500 } };
  for (const bot of [custom, ENGINE_BOTS.find((b) => b.id === 'club')!]) {
    const s = { color: 'black' as const, bot, engineId: '', clock: null, hints: NO_HINTS };
    const move = requestBotMove(s, { fen: AFTER_E4_E5, startFen: START_FEN, moves: ['e2e4', 'e7e5'], fens: [START_FEN, AFTER_E4_E5], movetime: 400, refDb: null });
    await vi.runAllTimersAsync();
    expect((await move).uci, bot.id).toBe(weakMove(AFTER_E4_E5));
  }
});

it('τουρνουά: το ίδιο, και η Leela έχει ένα δευτερόλεπτο ανά κίνηση', async () => {
  fakeEngine();
  const m = createStepBotMatch({ whiteName: 'Emma', blackName: 'Leela', whiteBot: { botId: 'club', elo: 1550 }, blackBot: { botId: 'leela', elo: LEELA_BOT.elo }, event: 'T', roundLabel: '1', date: '2026-12-24' });
  // the first four plies are opening variety
  for (let i = 0; i < 6; i++) await stepBotVsBotMatch(m, 'sf', 'lc0');
  const [emma, leela] = requests.slice(4);
  expect(emma).toMatchObject({ engineId: 'sf', elo: 1550 });
  expect(m.moves[4]).toBe(weakMove(emma.fen));
  expect(leela.engineId).toBe('lc0');
  expect(leela.elo ?? leela.skill).toBeUndefined();
  expect(leela.movetime).toBeGreaterThanOrEqual(1000);
});
