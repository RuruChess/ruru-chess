/**
 * Watch Live στον server (`/api/watch/live`): η ροή του Lichess δεν σταματά σιωπηλά. Ψεύτικο δίκτυο (fetch) και ψεύτικος
 * χρόνος· το SSE γράφεται σε ψεύτικη απάντηση.
 */
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// (πριν από κάθε import: όχι το token Lichess του χρήστη)
vi.mock('../src/server/paths.ts', async (original) => ({ ...(await original<object>()), APP_DIR: path.join(os.tmpdir(), `ruru-watch-${process.pid}`) }));

const { readText, registerWatch } = await import('../src/server/watch.ts');

const GAME = 'abcdefgh';
const HEAD = '[Event "Rated blitz game"]\n[White "Alpha"]\n[Black "Beta"]\n\n*';
const line = (o: unknown) => `${JSON.stringify(o)}\n`;
const INFO = line({ id: GAME, players: { white: { user: { name: 'Alpha' } }, black: { user: { name: 'Beta' } } }, status: { name: 'started' } });
const MOVES = line({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' }) + line({ fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', lm: 'e2e4' });

/** Η ροή μιας σύνδεσης: τα κομμάτια της και αν κλείνει μετά (αλλιώς μένει ανοιχτή ώσπου να κοπεί). */
let streams: Array<{ chunks: string[]; close: boolean }> = [];
let connections = 0;

function fakeFetch(url: string, init?: { signal?: AbortSignal }): Promise<Response> {
  if (url.includes('/game/export/')) return Promise.resolve(new Response(HEAD));
  if (!url.includes('/api/stream/game/')) return Promise.resolve(new Response('', { status: 404 }));
  const s = streams[Math.min(connections, streams.length - 1)];
  connections++;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const k of s.chunks) c.enqueue(new TextEncoder().encode(k));
      if (s.close) c.close();
      else init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')), { once: true });
    },
  });
  return Promise.resolve(new Response(body));
}

type Handler = (req: unknown) => unknown;
const routes = new Map<string, Handler>();
registerWatch({ get: (p: string, h: Handler) => routes.set(p, h), post: () => {}, put: () => {}, del: () => {}, broadcast: () => {} } as never, { settings: { watchLive: true } } as never);

/** Ένα παράθυρο που ανοίγει τη live σκακιέρα: τα γεγονότα του SSE και το κλείσιμό του. */
function subscribe(query = '') {
  const out: string[] = [];
  const closers: Array<() => void> = [];
  const res = { writeHead: () => {}, write: (s: string) => out.push(s), end: () => {}, on: (ev: string, fn: () => void) => ev === 'close' && closers.push(fn) };
  routes.get('/api/watch/live')!({ query: new URLSearchParams(`game=${GAME}${query}`), params: {}, res });
  const events = () => out.filter((s) => s.startsWith('event:')).map((s) => s.split('\n')[0].slice(7));
  return { events, output: () => out.join(''), close: () => closers.forEach((f) => f()) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  connections = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Watch Live: ροή που δεν παγώνει σιωπηλά', () => {
  it('uses the PGN-compatible accept header for broadcast streams and preserves permission errors', async () => {
    const fetch = vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
      if (url.includes('/api/broadcast/')) return Response.json({ games: [] });
      if (url.includes('/api/stream/broadcast/')) return new Response('', { status: init?.headers?.Accept === '*/*' ? 403 : 406 });
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetch);
    const sub = subscribe('&round=abcd1234');
    await vi.advanceTimersByTimeAsync(100);
    const stream = fetch.mock.calls.find(([url]) => url.includes('/api/stream/broadcast/'));
    expect(stream?.[1]?.headers?.Accept).toBe('*/*');
    expect(sub.events()).toContain('fail');
    expect(sub.output()).toContain('"code":"auth"');
    sub.close();
    await vi.advanceTimersByTimeAsync(60_000);
  });
  it('readText: χωρίς δεδομένα για `idleMs` τελειώνει (σύνδεση που πάγωσε)', async () => {
    vi.useRealTimers();
    const body = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode('πρώτο')) });
    const got: string[] = [];
    const t = Date.now();
    await readText(new Response(body), (s) => void got.push(s), 60);
    expect(got).toEqual(['πρώτο']);
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it('συνδέσεις που κλείνουν χωρίς τίποτα καινούργιο: «fail» στα παράθυρα (όχι «LIVE» για πάντα) και το «Ξανά» ανοίγει νέα ροή', async () => {
    streams = [{ chunks: [INFO, MOVES], close: true }];
    const a = subscribe();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(a.events()).toEqual(['game', 'fail']);
    // (παλιότερα: μετά από 4 συνδέσεις `done` χωρίς σφάλμα, και κάθε νέο παράθυρο έπαιρνε την ίδια «νεκρή» ροή)
    const before = connections;
    expect(before).toBe(5);
    const b = subscribe();
    await vi.advanceTimersByTimeAsync(100);
    expect(connections).toBeGreaterThan(before);
    expect(b.events()[0]).toBe('game');
    a.close();
    b.close();
    await vi.advanceTimersByTimeAsync(60_000);
  });

  it('σύνδεση που παγώνει: νέα σύνδεση μετά από 90″ χωρίς δεδομένα, και αμέσως με το «Ανανέωση» (fresh=1)', async () => {
    streams = [{ chunks: [INFO, MOVES], close: false }];
    const a = subscribe();
    await vi.advanceTimersByTimeAsync(1000);
    expect(connections).toBe(1);
    await vi.advanceTimersByTimeAsync(95_000);
    expect(connections).toBe(2);
    // «Ανανέωση» από άλλο παράθυρο: νέα σύνδεση για όλα, χωρίς «fail» και χωρίς διπλή ροή
    await vi.advanceTimersByTimeAsync(6000);
    const b = subscribe('&fresh=1');
    await vi.advanceTimersByTimeAsync(100);
    expect(connections).toBe(3);
    expect(a.events()).not.toContain('fail');
    expect(b.events()).toEqual(['game']);
    a.close();
    b.close();
    await vi.advanceTimersByTimeAsync(60_000);
  });

  it('παρτίδα που τελείωσε: η ροή μένει για τα νέα παράθυρα (χωρίς νέα σύνδεση)', async () => {
    const end = line({ id: GAME, players: {}, status: { name: 'mate' }, winner: 'white' });
    streams = [{ chunks: [INFO, MOVES, end], close: true }];
    const a = subscribe();
    await vi.advanceTimersByTimeAsync(1000);
    expect(connections).toBe(1);
    const b = subscribe();
    await vi.advanceTimersByTimeAsync(1000);
    expect(connections).toBe(1);
    expect(b.events()).toEqual(['game']);
    a.close();
    b.close();
    await vi.advanceTimersByTimeAsync(60_000);
  });
});
