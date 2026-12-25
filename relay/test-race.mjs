// Test Night Flight with friends on local wrangler with isolated temporary storage: host + guests over real WebSockets.
//
//   node test-race.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep, startRelay, until } from './local.mjs';

let failed = 0;
let passed = 0;
const ok = (cond, text, extra) => {
  if (cond) return void passed++;
  failed++;
  console.error('✗', text, JSON.stringify(extra) ?? '');
};

const FEN = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
const makePuzzles = (n, prefix = 'p') =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, fen: FEN, moves: ['h5f7'], rating: 1200 + i * 25, color: 'white' }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruru-race-test-'));
let relay = null;

async function newRace(level = 'medium') {
  const r = await fetch(`${relay.base}/api/race/new`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Host', level, puzzles: makePuzzles(12), spare: makePuzzles(4, 's') }),
  });
  return { status: r.status, body: await r.json() };
}

async function join(id, name, token = '') {
  const ws = new WebSocket(`${relay.base.replace('http', 'ws')}/wr/${id}?t=${token}&name=${encodeURIComponent(name)}`);
  const c = { msgs: [], code: 0 };
  ws.onmessage = (e) => c.msgs.push(JSON.parse(String(e.data)));
  ws.onclose = (e) => (c.code = e.code || -1);
  await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = reject)));
  c.send = (m) => ws.send(JSON.stringify(m));
  c.close = () => ws.close(1000);
  c.state = () => c.msgs.findLast((m) => m.t === 'state')?.state;
  c.until = (fn, ms = 10_000) => until(() => c.msgs.findLast((m) => m.t === 'state' && fn(m.state)), ms);
  await until(() => c.msgs.some((m) => m.t === 'welcome') && c.state());
  const w = c.msgs.find((m) => m.t === 'welcome');
  c.pid = w.pid;
  c.role = w.role;
  c.token = w.token ?? token;
  return c;
}

async function runTests() {
  // bad payload rejected
  const bad = await fetch(`${relay.base}/api/race/new`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Host', level: 'medium', puzzles: makePuzzles(3), spare: [] }),
  });
  ok(bad.status === 400, 'απορρίπτει ελλιπή puzzles', bad.status);

  const created = await newRace('medium');
  ok(created.status === 200 && created.body.id && created.body.token, 'δημιουργία δωματίου αγώνα', created);
  const { id, token } = created.body;

  const h = await join(id, 'Host', token);
  const a = await join(id, 'Anna');
  const b = await join(id, 'Bill');
  ok(h.role === 'host' && a.role === 'guest' && b.role === 'guest', 'ρόλοι host και guests');
  ok(a.state().phase === 'lobby' && a.state().puzzles.length === 0, 'τα puzzles μένουν κρυφά στο lobby', a.state().puzzles.length);

  // guest can pick an owl in lobby, cannot start the race
  a.send({ t: 'owl', owl: 'attacker' });
  ok(await h.until((s) => s.players.find((p) => p.pid === a.pid)?.owl === 'attacker'), 'αλλαγή κουκουβάγιας στο lobby');
  a.send({ t: 'start' });
  await sleep(150);
  ok(h.state().phase === 'lobby', 'μόνο ο οικοδεσπότης ξεκινά τον αγώνα');

  // host starts the race
  h.send({ t: 'start' });
  const started = await a.until((s) => s.phase === 'fly');
  ok(started && started.state.puzzles.length === 12 && started.state.spare.length === 4, 'ο αγώνας ξεκίνησε με 12 puzzles', started?.state.puzzles.length);

  // wait for countdown to finish (2.1s)
  const waitMs = Math.max(0, started.state.startedAt - started.now) + 120;
  await sleep(waitMs);

  // Bill makes a mistake on puzzle 0 -> rest blocks immediate solve
  b.send({ t: 'miss', round: 1, idx: 0 });
  ok(await h.until((s) => s.players.find((p) => p.pid === b.pid)?.errors === 1), 'το λάθος καταγράφηκε με rest');
  b.send({ t: 'solve', round: 1, idx: 0 });
  await sleep(150);
  ok(h.state().players.find((p) => p.pid === b.pid)?.solved === 0, 'απορρίπτει solve όσο τρέχει το rest');

  // Anna and Host solve puzzles
  a.send({ t: 'solve', round: 1, idx: 0 });
  ok(await h.until((s) => s.players.find((p) => p.pid === a.pid)?.solved === 1), 'η λύση της Anna φάνηκε live');

  // Anna reconnects with her token and keeps her progress
  a.close();
  await sleep(150);
  const a2 = await join(id, 'Anna', a.token);
  ok(a2.pid === a.pid && a2.state().players.find((p) => p.pid === a.pid)?.solved === 1, 'επανασύνδεση guest με token');

  // Host finishes all 12 puzzles
  for (let i = 0; i < 12; i++) h.send({ t: 'solve', round: 1, idx: i });
  ok(await a2.until((s) => s.players.find((p) => p.pid === h.pid)?.finishedMs !== null), 'ο host έφτασε στο φεγγάρι');
  ok(a2.state().phase === 'fly', 'ο αγώνας συνεχίζεται όσο πετούν οι άλλοι');

  // Host ends the round early
  h.send({ t: 'end' });
  ok(await b.until((s) => s.phase === 'over'), 'τέλος γύρου από τον host');

  // Host starts a new round with fresh puzzles
  h.send({ t: 'again', level: 'hard', puzzles: makePuzzles(12, 'r2'), spare: makePuzzles(3, 's2') });
  const round2 = await a2.until((s) => s.round === 2 && s.phase === 'lobby');
  ok(round2 && round2.state.level === 'hard' && round2.state.puzzles.length === 0, 'νέος γύρος στο ίδιο δωμάτιο', round2?.state.round);

  // Relay restart keeps room state
  for (const x of [a2, b, h]) x.close();
  await sleep(200);
  await relay.stop();
  relay = await startRelay(dir);
  const h2 = await join(id, 'Host', token);
  ok(h2.state().round === 2 && h2.state().level === 'hard' && h2.state().players.length === 3, 'το δωμάτιο μένει μετά από επανεκκίνηση του relay');
  h2.close();
}

try {
  relay = await startRelay(dir);
  await runTests();
} catch (e) {
  failed++;
  console.error('✗', e, '\n', relay?.log().slice(-3000));
} finally {
  await relay?.stop();
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
console.log(`${passed} έλεγχοι εντάξει, ${failed} απέτυχαν`);
process.exitCode = failed ? 1 : 0;
