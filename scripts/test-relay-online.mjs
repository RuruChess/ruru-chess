// Local-only integration test: start `wrangler dev --local` separately; no external service is contacted.
import assert from 'node:assert/strict';
const base = process.env.RURU_RELAY_TEST_URL ?? 'http://127.0.0.1:18787';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('test relay must be localhost');
const sockets = [];
async function open(url) {
  const ws = new WebSocket(url); sockets.push(ws);
  const queue = []; let waiter;
  ws.addEventListener('message', e => { const m = JSON.parse(String(e.data)); queue.push(m); waiter?.(); });
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  return {
    send: data => ws.send(JSON.stringify(data)),
    next: async (match, timeout = 5000) => {
      const end = Date.now() + timeout;
      for (;;) {
        const i = queue.findIndex(match); if (i >= 0) return queue.splice(i, 1)[0];
        if (Date.now() >= end) throw new Error(`timeout waiting for message; got ${JSON.stringify(queue)}`);
        await new Promise(resolve => { waiter = resolve; setTimeout(resolve, 50); });
      }
    },
    close: () => ws.close(),
  };
}
try {
  const response = await fetch(`${base}/api/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Host', color: 'white', tc: { base: 60, inc: 0 } }) });
  assert.equal(response.status, 200);
  const { id, token } = await response.json();
  const socketBase = base.replace('http:', 'ws:');
  const host = await open(`${socketBase}/ws/${id}?t=${token}&name=Host`);
  assert.equal((await host.next(m => m.t === 'welcome')).role, 'host');
  const guest = await open(`${socketBase}/ws/${id}?name=Guest`);
  const welcome = await guest.next(m => m.t === 'welcome'); assert.equal(welcome.role, 'guest');
  const spectator = await open(`${socketBase}/ws/${id}?name=Spectator`);
  assert.equal((await spectator.next(m => m.t === 'welcome')).role, 'spectator');
  await host.next(m => m.t === 'state' && m.state.guestJoined && m.state.takebackOffer === null);
  host.send({ t: 'emote', id: 'gg' });
  const emote = await guest.next(m => m.t === 'emote'); assert.equal(emote.id, 'gg'); assert.equal(emote.by, 'host');
  host.send({ t: 'emote', id: 'invalid' });
  host.send({ t: 'emote', id: 'wow' });
  let rateBlocked = false;
  try { await guest.next(m => m.t === 'emote' && m.id === 'wow', 250); } catch { rateBlocked = true; }
  assert(rateBlocked, 'emote rate limit did not block a rapid repeat');
  guest.send({ t: 'emote', id: 'clap' });
  assert.equal((await host.next(m => m.t === 'emote' && m.by === 'guest')).id, 'clap');
  const quoted = '"'.repeat(300);
  host.send({ t: 'chat', text: quoted });
  const message = await guest.next(m => m.t === 'state' && m.state.chat?.length === 1);
  assert.equal(message.state.chat[0].text, quoted);
  guest.send({ t: 'chat', text: 'hello from guest' });
  await host.next(m => m.t === 'state' && m.state.chat?.length === 2);
  host.send({ t: 'move', uci: 'e2e4', ply: 0 });
  await guest.next(m => m.t === 'state' && m.state.moves.length === 1);
  spectator.send({ t: 'takeback' });
  host.send({ t: 'takeback' });
  await guest.next(m => m.t === 'state' && m.state.takebackOffer === 'w');
  guest.send({ t: 'takeback' });
  const rewind = await host.next(m => m.t === 'state' && m.state.moves.length === 0 && m.state.takebackOffer === null);
  assert.equal(rewind.state.fen.split(' ')[0], 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');
  assert.equal(rewind.state.clock.running, false);
  host.send({ t: 'move', uci: 'd2d4', ply: 0 });
  await guest.next(m => m.t === 'state' && m.state.moves.length === 1);
  guest.send({ t: 'move', uci: 'd7d5', ply: 1 });
  await host.next(m => m.t === 'state' && m.state.moves.length === 2);
  guest.send({ t: 'takeback' });
  await host.next(m => m.t === 'state' && m.state.takebackOffer === 'b');
  host.send({ t: 'declineTakeback' });
  const declined = await guest.next(m => m.t === 'state' && m.state.moves.length === 2 && m.state.takebackOffer === null);
  assert.deepEqual(declined.state.moves, ['d2d4', 'd7d5']);
  host.send({ t: 'share', analysisId: 'abcdefgh' });
  guest.send({ t: 'resign' });
  const ended = await host.next(m => m.t === 'state' && m.state.result);
  assert.equal(ended.state.analysisId, null, 'analysis handoff accepted before game ended');
  const analysisResponse = await fetch(`${base}/api/analysis/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Host', pgn: '1. d4 d5 *', rules: true }) });
  const analysis = await analysisResponse.json();
  host.send({ t: 'share', analysisId: analysis.id });
  const announcement = await guest.next(m => m.t === 'state' && m.state.analysisId === analysis.id);
  assert.equal(announcement.state.analysisId, analysis.id);
  console.log('Local relay: takeback, clock, chat and shared-analysis handoff passed.');
} finally { for (const ws of sockets) ws.close(); }
