import { describe, expect, it } from 'vitest';
import { applyMove, declineTakeback, newRoom, offerTakeback, requestRematch, resign, type RoomState } from '../src/core/online.ts';
const t = 1_000_000;
const room = () => ({ ...newRoom({ id: 'abcdefgh', tc: { base: 60, inc: 0 }, hostColor: 'w', hostName: 'Ana' }, t), guestJoined: true });
function play(s: RoomState, moves: string[], now: number): RoomState {
  for (const uci of moves) {
    const result = applyMove(s, s.moves.length % 2 ? 'b' : 'w', uci, s.moves.length, now);
    if (!result.ok) throw new Error(result.error);
    s = result.state;
  }
  return s;
}
describe('Online takeback', () => {
  it('rewinds one ply before the opponent replies and requires both players', () => {
    expect(offerTakeback(room(), 'w', t)).toEqual({ ok: false, error: 'early' });
    const s = play(room(), ['e2e4'], t);
    expect(offerTakeback(s, 'b', t)).toEqual({ ok: false, error: 'early' });
    const request = offerTakeback(s, 'w', t + 1000); expect(request.ok).toBe(true);
    if (!request.ok) return;
    expect(request.state.moves).toEqual(['e2e4']);
    const accepted = offerTakeback(request.state, 'b', t + 2000); expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.state.moves).toEqual([]); expect(accepted.state.sans).toEqual([]);
    expect(accepted.state.clock?.running).toBe(false); expect(accepted.state.clock?.side).toBe('w');
  });
  it('rewinds two plies after a reply and preserves elapsed clock time', () => {
    let s = play(room(), ['e2e4', 'e7e5'], t);
    s = play(s, ['g1f3'], t + 4000); s = play(s, ['b8c6'], t + 9000);
    const request = offerTakeback(s, 'w', t + 11000); if (!request.ok) throw new Error(request.error);
    const accepted = offerTakeback(request.state, 'b', t + 12000); if (!accepted.ok) throw new Error(accepted.error);
    expect(accepted.state.moves).toEqual(['e2e4', 'e7e5']);
    expect(accepted.state.clock).toMatchObject({ w: 53000, b: 55000, side: 'w', running: true });
    expect(accepted.state.takebackOffer).toBeNull();
  });
  it('clears the previous analysis handoff for a rematch while retaining chat', () => {
    const s = { ...play(room(), ['e2e4', 'e7e5'], t), analysisId: 'abcdefgh', chat: [{ by: 'host' as const, name: 'Ana', text: 'Good game', at: t }] };
    const end = resign(s, 'w', t); if (!end.ok) throw new Error(end.error);
    const first = requestRematch(end.state, 'host', t); if (!first.ok) throw new Error(first.error);
    const next = requestRematch(first.state, 'guest', t); if (!next.ok) throw new Error(next.error);
    expect(next.state.analysisId).toBeNull();
    expect(next.state.chat).toEqual(s.chat);
    expect(next.state.moves).toEqual([]);
  });
  it('allows cancellation and decline, clears requests on move or result', () => {
    const s = play(room(), ['e2e4', 'e7e5'], t);
    expect(declineTakeback(s, 'w')).toEqual({ ok: false, error: 'none' });
    const request = offerTakeback(s, 'b', t); if (!request.ok) throw new Error(request.error);
    expect(declineTakeback(request.state, 'b')).toMatchObject({ ok: true, state: { takebackOffer: null } });
    expect(declineTakeback(request.state, 'w')).toMatchObject({ ok: true, state: { takebackOffer: null } });
    expect(applyMove(request.state, 'w', 'g1f3', 2, t)).toMatchObject({ ok: true, state: { takebackOffer: null } });
    expect(resign(request.state, 'w', t)).toMatchObject({ ok: true, state: { takebackOffer: null } });
  });
});
