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
  const response = await fetch(`${base}/api/analysis/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Host', pgn: '[Event "Study"]\n\n1. e4 *', rules: true }) });
  assert.equal(response.status, 200); const { id, token } = await response.json();
  const socketBase = base.replace('http:', 'ws:');
  const host = await open(`${socketBase}/wa/${id}?t=${token}&name=Host`);
  assert.equal((await host.next(m => m.t === 'welcome')).pid, 'h');
  assert.deepEqual((await host.next(m => m.t === 'init')).hands, []);
  const g1 = await open(`${socketBase}/wa/${id}?name=Alice`); const w1 = await g1.next(m => m.t === 'welcome');
  const g2 = await open(`${socketBase}/wa/${id}?name=Bob`); const w2 = await g2.next(m => m.t === 'welcome');
  assert.notEqual(w1.pid, w2.pid);
  g1.send({ t: 'emote', id: 'gg' });
  const emote = await host.next(m => m.t === 'emote'); assert.equal(emote.id, 'gg'); assert.equal(emote.by, w1.pid);
  assert.equal((await g2.next(m => m.t === 'emote')).id, 'gg');
  g1.send({ t: 'hand', up: true });
  await host.next(m => m.t === 'hands' && m.hands.length === 1 && m.hands[0] === w1.pid);
  g2.send({ t: 'hand', up: true });
  const queue = await host.next(m => m.t === 'hands' && m.hands.length === 2);
  assert.deepEqual(queue.hands, [w1.pid, w2.pid]);
  g2.send({ t: 'lowerHand', pid: w1.pid });
  g2.send({ t: 'hand', up: false });
  const stillRaised = await host.next(m => m.t === 'hands' && m.hands.length === 1);
  assert.deepEqual(stillRaised.hands, [w1.pid]);
  host.send({ t: 'lowerHand', pid: w1.pid });
  await g1.next(m => m.t === 'hands' && m.hands.length === 0);
  host.send({ t: 'hideMoves', on: true });
  await g1.next(m => m.t === 'rules' && m.rules.hideMoves === true);
  g1.send({ t: 'hideMoves', on: false });
  host.send({ t: 'lock', on: false });
  const stillHidden = await g1.next(m => m.t === 'rules' && m.rules.locked === false);
  assert.equal(stillHidden.rules.hideMoves, true);
  host.send({ t: 'hideMoves', on: false });
  await g1.next(m => m.t === 'rules' && m.rules.hideMoves === false);
  host.send({ t: 'pgn', pgn: '[Event "Study"]\n\n1. d4 d5 *' });
  const pgn = await g1.next(m => m.t === 'pgn'); assert.match(pgn.pgn, /d4 d5/);
  g1.send({ t: 'chat', text: 'hello' });
  const chat = await host.next(m => m.t === 'chat'); assert.equal(chat.msg.text, 'hello');
  console.log('Local shared analysis: raise-hand queue, host-only lowering, PGN and chat passed.');
} finally { for (const ws of sockets) ws.close(); }
