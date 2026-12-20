// Έλεγχοι των οθονών (e2e) πριν από κάθε έκδοση: `npm run e2e` (πρώτα `vite build`, μετά αυτό).
// Όπως το smoke.mjs: δικός του server σε ελεύθερη θύρα με προσωρινό «σπίτι» (USERPROFILE / APPDATA /
// LOCALAPPDATA στα Windows, HOME / XDG_DATA_HOME / XDG_CONFIG_HOME σε Linux / macOS), άρα δεν αγγίζει τον
// server του χρήστη (4747), τις βάσεις ή τις ρυθμίσεις του.
// Το UI (dist/web) ανοίγει χωρίς παράθυρο, μέσω του playwright-core, σε εγκατεστημένο browser (καμία λήψη):
// Microsoft Edge, αλλιώς Google Chrome, αλλιώς ό,τι βρίσκει το findChromium (Chromium σε Linux, κ.λπ.).
// Όλα σε καρτέλες, χωρίς οδηγό και χωρίς κίνηση κομματιών· καμία τυφλή αναμονή:
// κάθε βήμα περιμένει μια συνθήκη (στοιχείο, FEN της σκακιέρας, απάντηση του server).
// Στο τέλος σταματά τον server και σβήνει τον προσωρινό φάκελο.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { parseOtbCatalog } from '../src/core/otb.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'knightbase-e2e-'));
const docs = path.join(home, 'Documents');
fs.mkdirSync(docs, { recursive: true });

const DB_NAME = 'Δοκιμή e2e';
const PREP_FIXTURE_AT = Date.UTC(2026, 11, 17, 15, 42);
const PGN = `[Event "Smoke"]
[Site "Moscow"]
[Date "1985.10.15"]
[Round "1"]
[White "Kasparov, Garry"]
[Black "Karpov, Anatoly"]
[Result "1-0"]

1. e4 e5 2. Nf3 (2. f4 exf4) 2... Nc6 {σχόλιο} 3. Bb5 a6! 1-0

[Event "Smoke"]
[Site "Moscow"]
[Date "1985.10.16"]
[Round "2"]
[White "Karpov, Anatoly"]
[Black "Kasparov, Garry"]
[Result "1/2-1/2"]

1. d4 d5 2. c4 1/2-1/2

[Event "Πρωτάθλημα"]
[Site "Αθήνα"]
[Date "2020.01.01"]
[Round "1"]
[White "Μπανίκας, Χρήστος"]
[Black "Kasparov, Garry"]
[Result "*"]
[SetUp "1"]
[FEN "4k3/8/8/8/8/8/8/4K2R w K - 0 1"]

1. O-O Kd7 *

[Event "Ανοιχτό"]
[Site "Θεσσαλονίκη"]
[Date "2021.05.05"]
[Round "3"]
[White "Anand, Viswanathan"]
[Black "Μπανίκας, Χρήστος"]
[Result "1/2-1/2"]

1. e4 e5 2. Nf3 Nf6 1/2-1/2
`;

const FEN = {
  start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  e4e5: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
  nf3: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
  f4: 'rnbqkbnr/pppp1ppp/8/4p3/4PP2/8/PPPP2PP/RNBQKBNR b KQkq - 0 2',
  exf4: 'rnbqkbnr/pppp1ppp/8/8/4Pp2/8/PPPP2PP/RNBQKBNR w KQkq - 0 3',
  nc6: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
  end: 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4',
  ba4: 'r1bqkbnr/1ppp1ppp/p1n5/4p3/B3P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 1 4',
  nf6: 'r1bqkb1r/1ppp1ppp/p1n2n2/4p3/B3P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 5',
  nc3: 'r1bqkb1r/1ppp1ppp/p1n2n2/4p3/B3P3/2N2N2/PPPP1PPP/R1BQK2R b KQkq - 3 5',
};

const results = [];
/** σφάλματα της σελίδας (κονσόλα, εξαιρέσεις, απαντήσεις 5xx) και του server, για τον τελευταίο έλεγχο */
const errors = [];
let base = '';
let server = null;
let serverLog = '';
let serverErr = '';
let browser = null;
let page = null;
let prepFixtureHandler = null;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ok(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (res.status !== 200) throw new Error(`${method} ${url} → ${res.status} ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function check(name, fn) {
  const t = Date.now();
  try {
    const note = await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}${note ? ` — ${note}` : ''} (${Date.now() - t} ms)`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`  ✗ ${name}: ${e.message.split('\n').slice(0, 4).join('\n    ')}`);
    if (page) {
      const shot = path.join(os.tmpdir(), `knightbase-e2e-fail-${results.length}.png`);
      await page.screenshot({ path: shot }).then(() => console.log(`    (εικόνα: ${shot})`)).catch(() => {});
    }
  }
}

/** Περιμένει να τελειώσουν όλες οι εργασίες (εισαγωγή, ευρετήριο) της βάσης. */
async function waitJobs(dbId, timeoutMs = 30_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const jobs = await ok('GET', '/api/jobs');
    const mine = jobs.filter((j) => j.dbId === dbId);
    const failed = mine.find((j) => j.status === 'error');
    if (failed) throw new Error(`η εργασία «${failed.title}» απέτυχε: ${failed.error ?? failed.message ?? ''}`);
    if (!mine.some((j) => j.status === 'running')) return;
    if (Date.now() > until) throw new Error('οι εργασίες δεν τελείωσαν εγκαίρως');
    await sleep(100);
  }
}

async function startServer() {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    KNIGHTBASE_PORT: String(port),
    USERPROFILE: home,
    HOME: home,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    // Linux: τοπικά δεδομένα και user-dirs.dirs μόνο μέσα στο προσωρινό «σπίτι» (στα Windows / macOS αγνοούνται)
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
  };
  server = spawn(process.execPath, [path.join(root, 'src', 'server', 'main.ts')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => {
    serverLog += d;
    serverErr += d;
  });
  const until = Date.now() + 30_000;
  for (;;) {
    if (server.exitCode !== null) throw new Error(`ο server σταμάτησε (κωδικός ${server.exitCode}):\n${serverLog}`);
    try {
      return await (await fetch(`${base}/api/version`, { signal: AbortSignal.timeout(1000) })).json();
    } catch {
      if (Date.now() > until) throw new Error(`ο server δεν απάντησε σε 30″:\n${serverLog}`);
      await sleep(250);
    }
  }
}

/** Browser χωρίς παράθυρο, χωρίς λήψη: Edge, αλλιώς Chrome, αλλιώς ο browser τύπου Chromium του συστήματος (desktop.ts). */
async function launchBrowser() {
  const tried = [];
  const first = (e) => e.message.split('\n')[0];
  for (const [channel, name] of [['msedge', 'Microsoft Edge'], ['chrome', 'Google Chrome']]) {
    try {
      return { browser: await chromium.launch({ channel }), name };
    } catch (e) {
      tried.push(`${name} (channel ${channel}): ${first(e)}`);
    }
  }
  const { findChromium } = await import('../src/server/desktop.ts');
  const exe = findChromium();
  if (exe) {
    try {
      return { browser: await chromium.launch({ executablePath: exe }), name: exe };
    } catch (e) {
      tried.push(`${exe}: ${first(e)}`);
    }
  } else tried.push('findChromium: δεν βρέθηκε browser τύπου Chromium');
  throw new Error(`δεν άνοιξε κανένας browser (Edge, Chrome ή Chromium):\n    ${tried.join('\n    ')}`);
}

// ---------------------------------------------------------------------------
// βοηθητικά για τη σελίδα

/** το ενεργό παράθυρο (οι άλλες καρτέλες μένουν στο DOM, κρυφές) */
const win = () => page.locator('section.window.active');
const board = () => win().locator('svg.board');
const tabClose = () => page.locator('.tab.active .tab-close');

/** η σκακιέρα του ενεργού παραθύρου δείχνει αυτή τη θέση (το aria-label της έχει το FEN) */
async function waitFen(fen) {
  try {
    await win().locator(`svg.board[aria-label="Σκακιέρα: ${fen}"]`).waitFor();
  } catch {
    throw new Error(`η σκακιέρα δείχνει «${(await board().getAttribute('aria-label').catch(() => null)) ?? '—'}», όχι «${fen}»`);
  }
}

/** οι Λευκοί των γραμμών της λίστας παρτίδων στο ενεργό παράθυρο */
const listWhites = () => page.evaluate(() => [...document.querySelectorAll('section.window.active .gl-row')].map((r) => r.children[1]?.textContent ?? ''));

/** η λίστα δείχνει αυτούς τους Λευκούς (με αυτή τη σειρά ή, με `anyOrder`, σε οποιαδήποτε) */
async function waitWhites(want, anyOrder = false) {
  const norm = (a) => JSON.stringify(anyOrder ? [...a].sort() : a);
  try {
    await page.waitForFunction(
      ([w, any]) => {
        const got = [...document.querySelectorAll('section.window.active .gl-row')].map((r) => r.children[1]?.textContent ?? '');
        return JSON.stringify(any ? got.sort() : got) === w;
      },
      [norm(want), anyOrder],
    );
  } catch {
    throw new Error(`η λίστα δείχνει [${(await listWhites()).join(' | ')}], όχι [${want.join(' | ')}]`);
  }
}

/** σύρσιμο κομματιού (λευκά κάτω· viewBox 0 0 8 8) */
async function drag(from, to) {
  const box = await board().boundingBox();
  const at = (sq) => ({ x: box.x + ('abcdefgh'.indexOf(sq[0]) + 0.5) * (box.width / 8), y: box.y + (8.5 - Number(sq[1])) * (box.height / 8) });
  const a = at(from);
  const b = at(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

/** κίνηση με δύο κλικ: κομμάτι και προορισμός */
async function clickMove(from, to) {
  const box = await board().boundingBox();
  for (const sq of [from, to]) await page.mouse.click(box.x + ('abcdefgh'.indexOf(sq[0]) + 0.5) * (box.width / 8), box.y + (8.5 - Number(sq[1])) * (box.height / 8));
}

/** τα πλήκτρα πάνε στο window (όχι σε κρυφή λίστα που κράτησε την εστίαση) */
async function keys(...list) {
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  for (const k of list) await page.keyboard.press(k);
}

/** η καρτέλα της παρτίδας δείχνει (ή όχι) «• » για αλλαγές που δεν αποθηκεύτηκαν */
async function waitDirty(dirty) {
  await page.waitForFunction((d) => (document.querySelector('.tab.active .tab-title')?.textContent ?? '').startsWith('• ') === d, dirty);
}

const isGamePut = (dbId, gid) => (r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/db/${dbId}/game/${gid}`);

// ---------------------------------------------------------------------------

async function main() {
  console.log(`KnightBase e2e (προσωρινός φάκελος ${home})`);
  if (!fs.existsSync(path.join(root, 'dist', 'web', 'index.html'))) throw new Error('λείπει το dist/web: τρέξε πρώτα `npx vite build` (το `npm run e2e` το κάνει μόνο του)');
  const version = await startServer();
  // καρτέλες αντί για παράθυρα, χωρίς οδηγό / «Καλώς ήρθες», χωρίς κίνηση κομματιών και χωρίς Lichess
  await ok('PUT', '/api/settings', {
    language: 'el',
    animationMs: 0,
    onlineLookups: false,
    watchLive: false,
    updateCheck: false,
    ui: { windows: 'tabs', guide: { off: true }, library: { welcomeOff: true }, releaseNotesOff: true },
  });
  const launched = await launchBrowser();
  browser = launched.browser;
  console.log(`  server ${version.version} στη ${base} · ${launched.name} ${browser.version()}`);
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  page = await context.newPage();
  page.setDefaultTimeout(5000);
  // τα «Failed to load resource» της κονσόλας τα πιάνει, με τη διεύθυνση, ο έλεγχος των απαντήσεων
  page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && errors.push(`κονσόλα: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`σελίδα: ${e.message}`));
  // εξαίρεση: 410 στις γραμμές λίστας που έληξε με μια αποθήκευση (η λίστα παίρνει νέο κλειδί και ξαναγεμίζει)
  page.on('response', (r) => {
    const url = r.url().replace(base, '');
    if (r.status() >= 400 && !(r.status() === 400 && url === '/api/library/lichess-study') && !(r.status() === 410 && /^\/api\/db\/[^/]+\/rows\?/.test(url))) errors.push(`${r.status()} ${r.request().method()} ${url}`);
  });

  const pgnFile = path.join(docs, `${DB_NAME}.pgn`);
  fs.writeFileSync(pgnFile, PGN, 'utf8');
  let dbId = '';
  let gid = 0;
  const pgnOf = async () => (await ok('GET', `/api/db/${dbId}/game/${gid}`)).pgn;
  const openGame = async () => {
    await win().locator('.gl-row').filter({ hasText: 'Kasparov, Garry' }).filter({ hasText: '1-0' }).dblclick();
    await page.locator('.tab.active', { hasText: 'Kasparov – Karpov' }).waitFor();
    await waitFen(FEN.start);
  };

  await check('Εισαγωγή PGN: η βάση φαίνεται στη Βιβλιοθήκη χωρίς ανανέωση', async () => {
    await page.goto(base + '/');
    await win().getByRole('button', { name: 'Νέα βάση' }).waitFor();
    dbId = (await ok('POST', '/api/library/open', { path: pgnFile })).opened[0].entry.id;
    await waitJobs(dbId);
    await win().locator('.db-card').filter({ hasText: DB_NAME }).filter({ hasText: '4 παρτίδες' }).waitFor();
    const v = await ok('POST', `/api/db/${dbId}/view`, {});
    const rows = await ok('GET', `/api/db/${dbId}/rows?key=${encodeURIComponent(v.key)}&offset=0&limit=10`);
    gid = rows.rows.find((r) => r.white === 'Kasparov, Garry').id;
  });

  await check('Private 4.2 release notes match the installed version', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    await p.route('**/api/settings', route => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', ui: { ...settings.ui, guide: { off: true } } } }) : route.continue());
    try {
      await p.goto(base + '/');
      await p.locator('[data-guide="tab-notes"]').click();
      await p.locator('.rn-versions').getByRole('tab', { name: 'v4.2.0', exact: true }).waitFor();
      assert(await p.locator('.rn-versions').getByRole('tab', { name: 'v4.2.0', exact: true }).getAttribute('aria-selected') === 'true', 'installed version not selected');
      await p.getByRole('heading', { name: 'Ruru Chess 4.2: privater Integrationsstand (Vorschau)' }).waitFor();
      await p.getByText('Privater Integrationsstand; die Paketversion ist 4.2.0.').waitFor();
      await p.getByText(/Die 4.2-Änderungen an OCR, Buchparser/).waitFor();
      assert((await ok('GET', '/api/version')).version === '4.2.0-private', 'package version changed');
    } finally { await isolated.close(); await page.bringToFront(); }
  });

  await check('Lichess study: invalid link is rejected and the Greek dialog remains usable', async () => {
    await win().getByRole('button', { name: 'Μελέτη Lichess' }).click();
    const dialog = page.getByRole('dialog', { name: 'Μελέτη Lichess' });
    await dialog.locator('input').fill('https://example.com/study/ABCD1234');
    await dialog.getByRole('button', { name: 'Εισαγωγή' }).click();
    await dialog.getByText('Δεν είναι link μελέτης Lichess.').waitFor();
    await dialog.getByRole('button', { name: 'Άκυρο' }).click();
  });

  await check('Coordinate trainer: opens without puzzle packs and accepts a board answer', async () => {
    await page.locator('[data-guide="tab-tactics"]').click();
    await page.locator('.imp-modes > .imp-vr').waitFor();
    await page.locator('[data-guide="nav-coords"]').click();
    await page.locator('.coords-page').getByRole('button', { name: 'Ξεκίνα' }).click();
    const target = await page.locator('.coords-target').innerText();
    assert(/^[a-h][1-8]$/.test(target), `invalid target: ${target}`);
    const board = page.locator('.coords-page .tx-board svg').first();
    const box = await board.boundingBox();
    assert(box && box.width > 0, 'board missing');
    await page.mouse.click(box.x + ('abcdefgh'.indexOf(target[0]) + 0.5) * box.width / 8, box.y + (8.5 - Number(target[1])) * box.height / 8);
    await page.waitForFunction((previous) => document.querySelector('.coords-target')?.textContent?.trim() !== previous, target);
    await page.locator('.coords-page').getByRole('button', { name: 'Τέλος' }).waitFor();
    await page.locator('[data-guide="tab-library"]').click();
  });

  await check('Openings: train a repertoire and retain the strategy lessons', async () => {
    await page.locator('[data-guide="tab-tactics"]').click();
    await page.locator('[data-guide="nav-openings"]').click();
    const card = page.locator('.op-rep-card').filter({ hasText: DB_NAME });
    await card.getByRole('button', { name: 'Προπόνηση Λευκά' }).click();
    const modes = page.locator('.trainer-modes');
    const branches = modes.getByRole('button', { name: /Βαριάντες/ });
    await branches.waitFor();
    assert(await branches.getAttribute('aria-pressed') === 'true', 'branches should be the initial mode');
    await modes.getByRole('button', { name: /Τυχαία/ }).click();
    await modes.getByRole('button', { name: /Επανάληψη/ }).click();
    await branches.click();
    await page.locator('.trainer-actions').getByRole('button', { name: 'Υπόδειξη', exact: true }).waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('.trainer-actions button')?.disabled);
    const b = await page.locator('[data-guide="page-openings"] svg.board').boundingBox();
    for (const sq of ['e2', 'e4']) await page.mouse.click(b.x + ('abcdefgh'.indexOf(sq[0]) + 0.5) * b.width / 8, b.y + (8.5 - Number(sq[1])) * b.height / 8);
    await page.locator('.trainer-line').getByText(/e4/).waitFor();
    const strategySaved = page.waitForResponse((response) =>
      response.url().endsWith('/api/settings/ui') && response.request().method() === 'PUT' &&
      response.request().postDataJSON().improvePage === 'strategy');
    await page.locator('[data-guide="nav-strategy"]').click();
    await page.locator('[data-guide="page-strategy"] .sl').waitFor();
    assert((await strategySaved).ok(), 'strategy preference was not saved');
    await page.locator('[data-guide="tab-library"]').click();
  });

  await check('German opening trainer translates move feedback and reset confirmation', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', ui: { ...settings.ui, guide: { off: true } } } }) : route.continue());
    await p.route('**/api/training/stats**', (route) => route.fulfill({ json: route.request().method() === 'GET' ? { stats: {} } : { ok: true } }));
    try {
      await p.goto(base + '/');
      await p.locator('[data-guide="tab-tactics"]').click();
      await p.locator('[data-guide="nav-openings"]').click();
      await p.locator('.op-rep-card').filter({ hasText: DB_NAME }).getByRole('button', { name: 'Weiß trainieren' }).click();
      await p.waitForFunction(() => !document.querySelector('.trainer-actions button')?.disabled);
      let resetMessage = '';
      p.once('dialog', (dialog) => { resetMessage = dialog.message(); void dialog.dismiss(); });
      await p.locator('.trainer-actions button[title="Fortschritt zurücksetzen"]').click();
      assert(resetMessage === 'Den Fortschritt für Weiß in dieser Datenbank zurücksetzen?', 'reset confirmation was not translated');
      const board = p.locator('[data-guide="page-openings"] svg.board').first();
      const play = async (from, to) => {
        const box = await board.boundingBox(); assert(box, 'opening board missing');
        for (const sq of [from, to]) await p.mouse.click(box.x + ('abcdefgh'.indexOf(sq[0]) + 0.5) * box.width / 8, box.y + (8.5 - Number(sq[1])) * box.height / 8);
      };
      await play('g1', 'f3');
      await p.locator('.trainer-msg').getByText('Nf3: nicht im Repertoire · nochmal versuchen').waitFor();
      await play('g1', 'f3');
      await p.locator('.trainer-msg').getByText(/Nf3: nicht im Repertoire · spiele (e4|d4) \(Pfeil\)/).waitFor();
      await play('e2', 'e4');
      await p.locator('.trainer-msg').getByText(/Richtig \(mit Hilfe\) · ebenfalls gespielt: d4/).waitFor();
    } finally { await isolated.close(); }
  });

  await check('Άνοιγμα βάσης: λίστα, ελληνικά ονόματα, ταξινόμηση', async () => {
    await win().locator('.db-card').filter({ hasText: DB_NAME }).getByRole('button', { name: 'Άνοιγμα' }).click();
    await page.locator('.tab.active', { hasText: DB_NAME }).waitFor();
    await waitWhites(['Kasparov, Garry', 'Karpov, Anatoly', 'Μπανίκας, Χρήστος', 'Anand, Viswanathan']);
    const head = win().locator('.gl-head .gl-cell', { hasText: 'Λευκά' });
    await head.click();
    await waitWhites(['Anand, Viswanathan', 'Karpov, Anatoly', 'Kasparov, Garry', 'Μπανίκας, Χρήστος']);
    await head.click();
    await waitWhites(['Μπανίκας, Χρήστος', 'Kasparov, Garry', 'Karpov, Anatoly', 'Anand, Viswanathan']);
  });

  await check('Name editor: rename a player in a temporary database and restore it', async () => {
    await win().getByRole('button', { name: 'Ονόματα', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /Επεξεργασία ονομάτων/ });
    await dialog.getByRole('option', { name: /Karpov, Anatoly/ }).click();
    await dialog.getByRole('combobox', { name: 'Νέο όνομα' }).fill('Karpov, Test');
    const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/names/rename'));
    await dialog.getByRole('button', { name: 'Μετονομασία' }).click();
    assert((await saved).status() === 200, 'rename failed');
    await dialog.getByText('Karpov, Test', { exact: true }).first().waitFor();
    await ok('POST', `/api/db/${dbId}/names/rename`, { kind: 'players', from: 'Karpov, Test', to: 'Karpov, Anatoly' });
    await dialog.getByRole('button', { name: 'Κλείσιμο' }).last().click();
  });

  await check('Context name editor keeps the correct player, event, site and year', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const fixtureName = 'Context names fixture';
    const fixtureFile = path.join(docs, `${fixtureName}.pgn`);
    const one = (event, site, white, black) => `[Event "${event}"]\n[Site "${site}"]\n[Date "2020.01.01"]\n[White "${white}"]\n[Black "${black}"]\n[Result "*"]\n\n1. e4 e5 *\n`;
    fs.writeFileSync(fixtureFile, [one('Shared', 'Alpha', 'Alice, Test', 'Bob, Test'), one('Shared', 'Beta', 'Alice, Test', 'Carol, Test'), one('Other', 'Alpha', 'Dan, Test', 'Bob, Test')].join('\n'));
    const fixtureId = (await ok('POST', '/api/library/open', { path: fixtureFile })).opened[0].entry.id;
    await waitJobs(fixtureId);
    let writes = 0;
    let hidePlayerOnce = false, hideTournamentResponses = 0, exactTournamentRequests = 0;
    for (const kind of ['players', 'tournaments']) {
      await p.route((url) => url.pathname === `/api/db/${fixtureId}/${kind}`, async (route) => {
        const response = await route.fetch();
        const rows = await response.json();
        const unfiltered = !new URL(route.request().url()).searchParams.get('prefix');
        if (unfiltered && kind === 'players' && hidePlayerOnce) {
          hidePlayerOnce = false;
          return route.fulfill({ response, json: rows.filter((row) => row.name !== 'Renamed, Alice') });
        }
        if (kind === 'tournaments' && hideTournamentResponses > 0 && (unfiltered || new URL(route.request().url()).searchParams.get('prefix') === 'Rebranded')) {
          hideTournamentResponses--;
          return route.fulfill({ response, json: rows.filter((row) => !(row.event === 'Rebranded' && row.site === 'Alpha' && row.year === 2020)) });
        }
        return route.fulfill({ response, json: rows });
      });
    }
    p.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith(`/api/db/${fixtureId}/names/rename`)) writes++;
      if (request.method() === 'GET' && new URL(request.url()).pathname === `/api/db/${fixtureId}/tournament`) exactTournamentRequests++;
    });
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'el', ui: { ...settings.ui, windows: 'tabs', guide: { off: true } } } }) : route.continue());
    try {
      await p.goto(base + '/');
      await p.locator('.db-card').filter({ hasText: fixtureName }).dblclick();
      const active = p.locator('section.window.active');
      await active.getByRole('button', { name: 'Παίκτες', exact: true }).click();
      await active.getByPlaceholder('Επώνυμο παίκτη…').fill('Alice');
      await active.locator('.simple-list .sl-row').filter({ hasText: 'Alice, Test' }).click();
      await active.locator('.dossier').getByRole('button', { name: 'Μετονομασία…' }).click();
      const editor = p.getByRole('dialog', { name: /Επεξεργασία ονομάτων/ });
      await editor.locator('.ne-cur-name').getByText('Alice, Test', { exact: true }).waitFor();
      await editor.getByRole('button', { name: 'Κλείσιμο' }).last().click();
      assert(writes === 0, 'cancelled player rename wrote to the database');
      await active.locator('.dossier').getByRole('button', { name: 'Μετονομασία…' }).click();
      await editor.getByRole('combobox', { name: 'Νέο όνομα' }).fill('Bob, Test');
      await editor.getByRole('alert').getByText(/υπάρχει ήδη σε αυτή τη βάση/).waitFor();
      assert(writes === 0, 'merge warning wrote to the database');
      await editor.getByRole('combobox', { name: 'Νέο όνομα' }).fill('Renamed, Alice');
      hidePlayerOnce = true;
      let saved = p.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/api/db/${fixtureId}/names/rename`));
      await editor.getByRole('button', { name: 'Μετονομασία', exact: true }).click();
      assert((await saved).ok(), 'context player rename failed');
      await editor.locator('.ne-cur-name').getByText('Renamed, Alice', { exact: true }).waitFor();
      await editor.getByRole('button', { name: 'Κλείσιμο' }).last().click();
      await active.locator('.dossier h2').getByText('Renamed, Alice', { exact: true }).waitFor();
      await p.waitForFunction(() => document.querySelector('input[placeholder="Επώνυμο παίκτη…"]')?.value === 'Renamed, Alice');
      assert(!hidePlayerOnce, 'truncated player list was not exercised');
      await active.getByRole('button', { name: 'Τουρνουά', exact: true }).click();
      await active.getByPlaceholder('Όνομα τουρνουά…').fill('Shared');
      await active.locator('.simple-list .sl-row').filter({ hasText: 'Shared' }).filter({ hasText: 'Alpha' }).click();
      const table = active.locator('.crosstable-wrap');
      await table.getByRole('button', { name: 'Μετονομασία τουρνουά…' }).click();
      await editor.locator('.ne-cur-name').getByText('Shared', { exact: true }).waitFor();
      await editor.getByRole('combobox', { name: 'Νέο όνομα' }).fill('Rebranded');
      hideTournamentResponses = 2;
      saved = p.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/api/db/${fixtureId}/names/rename`));
      await editor.getByRole('button', { name: 'Μετονομασία', exact: true }).click();
      assert((await saved).ok(), 'context event rename failed');
      await editor.locator('.ne-cur-name').getByText('Rebranded', { exact: true }).waitFor();
      await editor.getByRole('button', { name: 'Κλείσιμο' }).last().click();
      await table.getByRole('heading', { name: /Rebranded.*Alpha.*2020/ }).waitFor();
      assert(hideTournamentResponses === 0 && exactTournamentRequests === 1 && await active.getByPlaceholder('Όνομα τουρνουά…').inputValue() === 'Rebranded', 'truncated tournament list was not recovered through exact lookup');
      await table.getByRole('button', { name: 'Μετονομασία τόπου…' }).click();
      await editor.locator('.ne-cur-name').getByText('Alpha', { exact: true }).waitFor();
      await editor.getByRole('combobox', { name: 'Νέο όνομα' }).fill('Gamma');
      saved = p.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/api/db/${fixtureId}/names/rename`));
      await editor.getByRole('button', { name: 'Μετονομασία', exact: true }).click();
      assert((await saved).ok(), 'context site rename failed');
      await editor.locator('.ne-cur-name').getByText('Gamma', { exact: true }).waitFor();
      await editor.getByRole('button', { name: 'Κλείσιμο' }).last().click();
      await table.getByRole('heading', { name: /Rebranded.*Gamma.*2020/ }).waitFor();
      const rows = await ok('GET', `/api/db/${fixtureId}/tournaments?prefix=&limit=500`);
      assert(rows.some((row) => row.event === 'Rebranded' && row.site === 'Beta' && row.year === 2020), 'other site was lost or changed');
      assert(rows.some((row) => row.event === 'Other' && row.site === 'Gamma' && row.year === 2020), 'site rename did not update its other event');
      await table.getByRole('button', { name: 'Μετονομασία τόπου…' }).click();
      await editor.getByRole('combobox', { name: 'Νέο όνομα' }).fill('Beta');
      await editor.getByRole('alert').getByText(/υπάρχει ήδη σε αυτή τη βάση/).waitFor();
      const merged = p.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/api/db/${fixtureId}/names/rename`));
      await editor.getByRole('button', { name: 'Συγχώνευση', exact: true }).click();
      assert((await (await merged).json()).merged === true, 'site merge was not reported');
      await editor.locator('.ne-cur-name').getByText('Beta', { exact: true }).waitFor();
      await editor.getByRole('button', { name: 'Κλείσιμο' }).last().click();
      await table.getByRole('heading', { name: /Rebranded.*Beta.*2020/ }).waitFor();
      const mergedRows = await ok('GET', `/api/db/${fixtureId}/tournaments?prefix=&limit=500`);
      assert(mergedRows.some((row) => row.event === 'Rebranded' && row.site === 'Beta' && row.year === 2020 && row.games === 2), 'merged tournament did not retain both games');
      assert(mergedRows.some((row) => row.event === 'Other' && row.site === 'Beta' && row.year === 2020), 'merged site lost its other event');
      const exactQuery = new URLSearchParams({ event: 'Rebranded', site: 'Beta', year: '2020' });
      const exact = await ok('GET', `/api/db/${fixtureId}/tournament?${exactQuery}`);
      assert(exact.tournament?.games === 2, 'exact lookup did not return the merged tournament');
      exactQuery.set('year', '2021');
      assert((await ok('GET', `/api/db/${fixtureId}/tournament?${exactQuery}`)).tournament === null, 'exact lookup matched the wrong year');
    } finally { await isolated.close(); await ok('POST', `/api/library/${fixtureId}/remove`, { deleteFiles: true }).catch(() => {}); }
  });

  await check('Άνοιγμα παρτίδας: σημειογραφία, βελάκια, επιλογή βαριάντας', async () => {
    await openGame();
    const notation = win().locator('.notation');
    await notation.locator('.variation', { hasText: '2.f4' }).waitFor();
    await notation.locator('.comment', { hasText: 'σχόλιο' }).waitFor();
    await notation.locator('.nag', { hasText: '!' }).waitFor();
    await keys('ArrowRight', 'ArrowRight');
    await waitFen(FEN.e4e5);
    // → σε διακλάδωση: παράθυρο επιλογής, ↓ στη βαριάντα, Enter
    await keys('ArrowRight');
    await win().getByRole('listbox', { name: 'Επιλογή βαριάντας' }).waitFor();
    await keys('ArrowDown', 'Enter');
    await waitFen(FEN.f4);
    await notation.locator('.move.current', { hasText: '2.f4' }).waitFor();
    await keys('ArrowRight');
    await waitFen(FEN.exf4);
    // ↑ / ↓: οπτική πλοήγηση ακριβώς στην από πάνω / από κάτω κίνηση της σημειογραφίας (Home / End για αρχή / τέλος)
    await keys('ArrowUp');
    await waitFen(FEN.nf3);
    await keys('ArrowUp');
    await waitFen(FEN.nf3);
    await keys('ArrowDown');
    await waitFen(FEN.exf4);
    await keys('ArrowLeft');
    await waitFen(FEN.f4);
    await keys('ArrowDown');
    await waitFen(FEN.nc6);
    await keys('ArrowDown');
    await waitFen(FEN.nc6);
    await keys('ArrowUp');
    await waitFen(FEN.f4);
    await keys('Home');
    await waitFen(FEN.start);
    await keys('End');
    await waitFen(FEN.end);
  });

  await check('Moves below board: normal and PDF-stacked layouts preserve the game', async () => {
    const view = () => win().locator('.bw-ptabs').getByRole('button', { name: 'Προβολή', exact: true });
    const toggle = win().locator('.bw-ptabs button[title="Κινήσεις κάτω από τη σκακιέρα"]');
    await toggle.click();
    await win().locator('.bw-below-notes .notation').waitFor();
    await toggle.click();
    await win().locator('.layout-full .notation').waitFor();
    await view().click();
    await page.locator('.menu-label', { hasText: 'Κινήσεις κάτω από τη σκακιέρα' }).click();
    await win().locator('.layout-below .bw-below-notes .notation').waitFor();
    const board1 = await win().locator('.bw-board').boundingBox();
    const notes1 = await win().locator('.bw-below-notes').boundingBox();
    assert(board1 && notes1 && notes1.y >= board1.y + board1.height - 2, 'moves are not below board');
    assert((await ok('GET', '/api/settings')).ui.boardLayout.mode === 'below', 'layout mode not persisted');
    await win().getByRole('button', { name: 'Βιβλίο PDF δίπλα στη σκακιέρα (ψηφιακό ή σκαναρισμένο)' }).click();
    await win().locator('.board-window.pdf-stack .bw-stack-board svg.board').waitFor();
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
      '<< /Length 44 >>\nstream\nBT /F1 16 Tf 30 350 Td (1. e4 e5) Tj ET\nendstream',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    let pdf = '%PDF-1.4\n'; const offsets = [0];
    objects.forEach((v, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${v}\nendobj\n`; });
    const xref = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const n of offsets.slice(1)) pdf += `${String(n).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    await win().locator('.pdf-panel input[type=file]').setInputFiles(process.env.RURU_LAYOUT_TEST_PDF || { name: 'layout-test.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
    await win().locator('.pdf-panel canvas').waitFor();
    await page.waitForFunction(() => { const c = document.querySelector('section.window.active .pdf-panel canvas'); return c && c.width > 0 && c.height > 0; });
    const pdfBox = await win().locator('.bw-pdf').boundingBox();
    const board2 = await win().locator('.bw-stack-board svg.board').boundingBox();
    const notes2 = await win().locator('.bw-panes .notation').boundingBox();
    assert(pdfBox && board2 && notes2 && pdfBox.x < board2.x && notes2.y > board2.y, 'PDF, board and moves not arranged as expected');
    const splitter = await win().locator('.bw-pdf-stack > .splitter.horizontal').boundingBox();
    assert(splitter, 'board-height splitter missing');
    await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + splitter.height / 2);
    await page.mouse.down();
    await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + splitter.height / 2 + 55, { steps: 4 });
    const layoutSaved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/api/settings/ui'));
    await page.mouse.up();
    await layoutSaved;
    await page.waitForFunction((initial) => document.querySelector('section.window.active .bw-stack-board svg.board')?.getBoundingClientRect().width > initial + 15, board2.width);
    assert(Number((await ok('GET', '/api/settings')).ui.boardLayout.boardH) > 0, 'board height not persisted');
    for (const size of [{ width: 1100, height: 780 }, { width: 850, height: 720 }]) {
      await page.setViewportSize(size);
      await win().locator('.bw-stack-board svg.board').waitFor();
      await win().locator('.bw-panes .notation').waitFor();
      const b = await win().locator('.bw-stack-board svg.board').boundingBox();
      assert(b && b.width >= 180 && b.width <= size.width, 'board has invalid size');
    }
    await page.setViewportSize({ width: 1400, height: 900 });
    await win().getByRole('button', { name: 'Κλείσιμο του βιβλίου' }).click();
    await win().locator('.bw-below-notes .notation').waitFor();
    await view().click();
    await page.getByRole('button', { name: 'Κινήσεις και καρτέλες σε μία στήλη' }).click();
    await win().locator('.layout-full .notation').waitFor();
    await win().locator('.notation .comment', { hasText: 'σχόλιο' }).waitFor();
    await waitFen(FEN.end);
  });

  await check('Board wheel navigation and header visibility preserve training', async () => {
    await keys('Home'); await waitFen(FEN.start);
    const area = win().locator('.bw-board'); const box = await area.boundingBox(); assert(box, 'board missing');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 100);
    await waitFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    await page.mouse.wheel(0, -100); await waitFen(FEN.start);
    await win().getByRole('button', { name: /Εκπαίδευση: κρύβει/ }).click();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 100);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await waitFen(FEN.start);
    await win().getByRole('button', { name: /Εκπαίδευση: κρύβει/ }).click();
    await win().getByRole('button', { name: 'Απόκρυψη κεφαλίδας' }).click();
    await win().locator('.game-head').waitFor({ state: 'detached' });
    assert((await ok('GET', '/api/settings')).ui.gameHeader === false, 'header preference not saved');
    await win().getByRole('button', { name: 'Εμφάνιση κεφαλίδας' }).click();
    await win().locator('.game-head').waitFor();
    assert((await ok('GET', '/api/settings')).ui.gameHeader === true, 'header restore not saved');
    await keys('End'); await waitFen(FEN.end);
  });

  await check('Delete one comment and undo', async () => {
    const comment = win().locator('.notation .comment', { hasText: 'σχόλιο' });
    await win().locator('.notation .move.main').nth(3).click({ button: 'right' });
    await page.locator('.menu-label', { hasText: /^Διαγραφή$/ }).click();
    await page.locator('.menu-label', { hasText: /^Σχόλιο κίνησης$/ }).click();
    await comment.waitFor({ state: 'detached' });
    await win().getByRole('button', { name: 'Αναίρεση (Ctrl+Z)' }).click();
    await keys('End'); await waitFen(FEN.end);
    await comment.dblclick();
    const dialog = win().getByRole('dialog', { name: /Σχόλιο μετά/ });
    await dialog.getByRole('button', { name: 'Διαγραφή', exact: true }).click();
    await comment.waitFor({ state: 'detached' });
    await win().getByRole('button', { name: 'Αναίρεση (Ctrl+Z)' }).click();
    await win().locator('.notation .comment', { hasText: 'σχόλιο' }).waitFor();
  });

  await check('Clear analysis removes symbols and Undo restores them', async () => {
    await win().getByRole('button', { name: 'Πλήρης ανάλυση', exact: true }).click();
    const panel = win().locator('.review-panel');
    await panel.getByRole('checkbox', { name: 'Σύμβολα (!, ?, ??) στην παρτιτούρα' }).waitFor();
    await panel.getByRole('button', { name: 'Καθαρισμός ανάλυσης' }).click();
    assert(await win().locator('.notation .nag').count() === 0, 'analysis symbol still present');
    await win().getByRole('button', { name: 'Αναίρεση (Ctrl+Z)' }).click();
    await win().locator('.notation .nag', { hasText: '!' }).waitFor();
    await win().locator('.notation .comment', { hasText: 'σχόλιο' }).waitFor();
  });

  await check('Game data: today uses local date and Cancel preserves the original', async () => {
    await win().getByRole('button', { name: 'Στοιχεία παρτίδας', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Στοιχεία παρτίδας' });
    await dialog.getByRole('button', { name: 'Σήμερα' }).click();
    const actual = await dialog.locator('.date-input-row input').inputValue();
    const d = new Date();
    const expected = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
    assert(actual === expected, `date ${actual} != ${expected}`);
    await dialog.getByRole('combobox', { name: 'Λευκά' }).fill('Karp');
    await page.getByRole('option', { name: 'Karpov, Anatoly' }).click();
    assert(await dialog.getByRole('combobox', { name: 'Λευκά' }).inputValue() === 'Karpov, Anatoly', 'autocomplete selection failed');
    await dialog.getByRole('button', { name: 'Άκυρο' }).click();
    assert((await pgnOf()).includes('[Date "1985.10.15"]'), 'cancel changed the game date');
  });

  await check('Settings reference counts follow app language and credits include Scid 5', async () => {
    const settings = await ok('GET', '/api/settings');
    const library = await ok('GET', '/api/library');
    const mocked = { ...library, databases: library.databases.map((d) => d.id === dbId ? { ...d, games: 1234567 } : d) };
    for (const [language, locale, settingsName] of [['en', 'en-US', 'Settings'], ['fr', 'fr-FR', 'Paramètres'], ['el', 'el-GR', 'Ρυθμίσεις']]) {
      const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const p = await isolated.newPage(); p.setDefaultTimeout(7000);
      await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language, ui: { ...settings.ui, windows: 'tabs', guide: { off: true } } } }) : route.continue());
      await p.route('**/api/library', (route) => route.fulfill({ json: mocked }));
      try {
        await p.goto(base + '/');
        await p.getByRole('button', { name: settingsName, exact: true }).first().click();
        const option = p.locator('#set-online select').first().locator(`option[value="${dbId}"]`);
        await option.waitFor({ state: 'attached' });
        const expected = await p.evaluate((l) => new Intl.NumberFormat(l).format(1234567), locale);
        assert((await option.textContent()).includes(`(${expected})`), `reference count format wrong for ${language}`);
        if (language === 'en') await p.locator('#set-about').getByText(/Reading \.si4\/\.si5:/).waitFor();
        if (language === 'el') await p.locator('#set-about').getByText(/Ανάγνωση \.si4\/\.si5:/).waitFor();
      } finally { await isolated.close(); }
    }
  });

  await check('Game data medals and annotation palette follow the selected language', async () => {
    const settings = await ok('GET', '/api/settings');
    for (const [language, header, cancel, medal, symbols, nag] of [
      ['de', 'Partiedaten', 'Abbrechen', 'Entschied die Platzierung', 'Symbole & Grafiken', 'Guter Zug'],
      ['fr', 'Données de la partie', 'Annuler', 'Partie remarquable', 'Symboles et graphiques', 'Bon coup'],
      ['el', 'Στοιχεία παρτίδας', 'Άκυρο', 'Έκρινε την κατάταξη', 'Σύμβολα & γραφικά', 'Καλή κίνηση'],
    ]) {
      const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const p = await isolated.newPage(); p.setDefaultTimeout(7000);
      await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language, ui: { ...settings.ui, windows: 'tabs', guide: { off: true } } } }) : route.continue());
      try {
        await p.goto(base + '/');
        await p.locator('.db-card').filter({ hasText: DB_NAME }).dblclick();
        await p.locator('section.window.active .gl-row').filter({ hasText: 'Kasparov, Garry' }).first().dblclick();
        const active = p.locator('section.window.active');
        await active.getByRole('button', { name: header, exact: true }).first().click();
        const dialog = p.getByRole('dialog', { name: header });
        await dialog.getByLabel(medal, { exact: true }).waitFor();
        await dialog.getByRole('button', { name: cancel }).click();
        await active.getByRole('button', { name: symbols, exact: true }).click();
        await active.locator('.nag-palette button').filter({ hasText: '!' }).first().waitFor();
        assert(await active.locator('.nag-palette button').first().getAttribute('title') === nag, `incorrect annotation title for ${language}`);
      } finally { await isolated.close(); }
    }
  });

  await check('Κίνηση στη σκακιέρα (σύρσιμο και κλικ) και Ctrl+S', async () => {
    await drag('b5', 'a4');
    await waitFen(FEN.ba4);
    await waitDirty(true);
    await clickMove('g8', 'f6');
    await waitFen(FEN.nf6);
    const saved = page.waitForResponse(isGamePut(dbId, gid));
    await keys('Control+s');
    assert((await saved).status() === 200, 'η αποθήκευση απέτυχε');
    await waitDirty(false);
    const pgn = await pgnOf();
    assert(pgn.includes('4. Ba4 Nf6') && pgn.includes('(2. f4 exf4)') && pgn.includes('{σχόλιο}'), `στο PGN λείπει η κίνηση, η βαριάντα ή το σχόλιο:\n${pgn}`);
  });

  await check('Κλείσιμο παρτίδας με αλλαγές: «Αποθήκευση;» Άκυρο / Όχι / Ναι', async () => {
    const prompt = win().getByRole('dialog', { name: 'Παρτίδα' });
    await drag('b1', 'c3');
    await waitFen(FEN.nc3);
    await waitDirty(true);
    await tabClose().click();
    await prompt.filter({ hasText: 'Αποθήκευση;' }).waitFor();
    // Άκυρο: η παρτίδα μένει ανοιχτή με την αλλαγή της
    await prompt.getByRole('button', { name: 'Άκυρο' }).click();
    await prompt.waitFor({ state: 'detached' });
    await waitFen(FEN.nc3);
    await waitDirty(true);
    // Όχι: κλείνει χωρίς αποθήκευση
    await tabClose().click();
    await prompt.getByRole('button', { name: 'Όχι' }).click();
    await page.locator('.tab', { hasText: 'Kasparov – Karpov' }).waitFor({ state: 'detached' });
    assert(!(await pgnOf()).includes('Nc3'), 'το «Όχι» αποθήκευσε την παρτίδα');
    // Ναι: αποθηκεύει και κλείνει
    await page.locator('.tab.active', { hasText: DB_NAME }).waitFor();
    await openGame();
    await keys('End');
    await waitFen(FEN.nf6);
    await drag('b1', 'c3');
    await waitFen(FEN.nc3);
    await tabClose().click();
    const saved = page.waitForResponse(isGamePut(dbId, gid));
    await prompt.getByRole('button', { name: 'Ναι' }).click();
    assert((await saved).status() === 200, 'η αποθήκευση απέτυχε');
    await page.locator('.tab', { hasText: 'Kasparov – Karpov' }).waitFor({ state: 'detached' });
    assert((await pgnOf()).includes('4. Ba4 Nf6 5. Nc3'), 'το «Ναι» δεν αποθήκευσε την κίνηση');
  });

  await check('Γρήγορη αναζήτηση: παίκτης και θέση (FEN)', async () => {
    await page.locator('[data-guide="tab-library"]').click();
    const q = win().getByRole('textbox', { name: 'Αναζήτηση παρτίδων (παίκτης ή θέση)' });
    await q.fill('Karpov');
    await win().getByRole('option', { name: /Karpov, Anatoly/ }).waitFor();
    await q.press('Enter');
    await page.locator('.tab.active', { hasText: DB_NAME }).waitFor();
    await win().getByText('Παίκτης: Karpov, Anatoly').waitFor();
    await waitWhites(['Kasparov, Garry', 'Karpov, Anatoly'], true);
    await page.locator('[data-guide="tab-library"]').click();
    await q.fill(FEN.e4e5);
    await win().getByRole('button', { name: /Παρτίδες με αυτή τη θέση/ }).click();
    await page.locator('.tab.active', { hasText: DB_NAME }).waitFor();
    await waitWhites(['Kasparov, Garry', 'Anand, Viswanathan'], true);
  });

  await check('Ρυθμίσεις: Εφαρμογή χωρίς αποθήκευση, Ακύρωση αλλαγών, Αποθήκευση', async () => {
    // μια νέα παρτίδα σε άλλη καρτέλα, για να φανεί ότι η «Εφαρμογή» φτάνει και εκεί
    await page.getByRole('button', { name: 'Νέα παρτίδα (Ctrl+N)' }).click();
    await waitFen(FEN.start);
    /** οι συντεταγμένες στη σκακιέρα της νέας παρτίδας (16 ή 0)· μετά ξανά στις Ρυθμίσεις */
    const waitCoords = async (n) => {
      await page.locator('.tab', { hasText: 'Νέα παρτίδα' }).click();
      try {
        await page.waitForFunction((want) => document.querySelectorAll('section.window.active svg.board text').length === want, n);
      } catch {
        throw new Error(`η σκακιέρα της παρτίδας έχει ${await win().locator('svg.board text').count()} συντεταγμένες, όχι ${n}`);
      }
      await page.locator('.tab', { hasText: 'Ρυθμίσεις' }).click();
    };
    await page.getByRole('button', { name: 'Ρυθμίσεις', exact: true }).click();
    const box = win().getByRole('checkbox', { name: 'Συντεταγμένες' });
    const status = (text) => win().locator('.settings-actions', { hasText: text }).waitFor();
    await waitCoords(16);
    await box.uncheck();
    await status('Υπάρχουν αλλαγές που δεν εφαρμόστηκαν');
    await win().getByRole('button', { name: 'Εφαρμογή' }).click();
    await status('Εφαρμόστηκαν χωρίς αποθήκευση');
    await waitCoords(0);
    assert((await ok('GET', '/api/settings')).showCoordinates === true, 'η «Εφαρμογή» αποθήκευσε τη ρύθμιση');
    await win().getByRole('button', { name: 'Ακύρωση αλλαγών' }).click();
    await status('Όλα αποθηκευμένα');
    await waitCoords(16);
    assert(await box.isChecked(), 'το κουτάκι δεν γύρισε πίσω');
    await box.uncheck();
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/api/settings'));
    await win().getByRole('button', { name: 'Αποθήκευση', exact: true }).click();
    assert((await saved).status() === 200, 'η αποθήκευση απέτυχε');
    await status('Όλα αποθηκευμένα');
    await waitCoords(0);
    assert((await ok('GET', '/api/settings')).showCoordinates === false, 'η «Αποθήκευση» δεν κράτησε τη ρύθμιση');
  });

  await check('8 παράθυρα μαζί: όλα ανοίγουν και παίρνουν τα γεγονότα', async () => {
    // ως τις 28/11 κάθε παράθυρο κρατούσε μία σύνδεση SSE, και ο browser ανοίγει ως 6 ανά server: από το 6ο παράθυρο
    // και μετά κάθε αίτημα περίμενε για πάντα (το παράθυρο έμενε στο «Ruru…»)
    const extra = [];
    try {
      for (let i = 0; i < 7; i++) {
        const p = await context.newPage();
        p.setDefaultTimeout(8000);
        await p.goto(base + '/');
        extra.push(p);
      }
      const last = extra.at(-1);
      await last.getByRole('button', { name: 'Νέα βάση' }).waitFor();
      const name = 'e2e οκτώ παράθυρα';
      const file = path.join(docs, `${name}.pgn`);
      fs.writeFileSync(file, PGN, 'utf8');
      const id = (await ok('POST', '/api/library/open', { path: file })).opened[0].entry.id;
      await waitJobs(id);
      await last.locator('.db-card').filter({ hasText: name }).filter({ hasText: '4 παρτίδες' }).waitFor();
    } finally {
      for (const p of extra) await p.close();
    }
  });

  await check('History import dialog: period selection, progress and stop with simulated accounts', async () => {
    const p = await context.newPage();
    const payloads = [];
    await p.route('**/api/settings', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      body.myGames = { lichess: 'testuser' };
      await route.fulfill({ response, json: body });
    });
    await p.route('**/api/mygames', (route) => route.fulfill({ json: { on: true, at: null, added: 0, total: 0, error: null, running: false } }));
    await p.route('**/api/mygames/history', async (route) => {
      payloads.push(route.request().postDataJSON());
      await route.fulfill({ json: { on: true, at: null, added: 2, total: 2, error: null, running: true, importingHistory: true } });
    });
    await p.route('**/api/mygames/stop', async (route) => {
      payloads.push('stop');
      await route.fulfill({ json: { on: true, at: null, added: 2, total: 2, error: null, running: false, importingHistory: false } });
    });
    try {
      await p.goto(base + '/');
      await p.getByRole('button', { name: 'Ρυθμίσεις', exact: true }).click();
      await p.getByRole('button', { name: 'Εισαγωγή ιστορικού…' }).click();
      const dialog = p.getByRole('dialog', { name: 'Εισαγωγή παλιών παρτίδων' });
      await dialog.getByRole('button', { name: '6 μήνες' }).click();
      await dialog.getByRole('button', { name: 'Έναρξη εισαγωγής' }).click();
      await dialog.getByRole('button', { name: 'Κλείσιμο' }).last().click();
      const status = p.locator('.mygames-status');
      await status.getByRole('button', { name: 'Εισαγωγή… 2' }).waitFor();
      await status.getByRole('button', { name: 'Διακοπή', exact: true }).click();
      await status.getByRole('button', { name: 'Εισαγωγή ιστορικού…' }).waitFor();
      assert(payloads[0]?.months === 6 && payloads[1] === 'stop', 'wrong history or stop request');
    } finally { await p.close(); }
  });

  await check('Missing My Games shows a restore hint and hides unavailable history controls', async () => {
    const settings = await ok('GET', '/api/settings');
    const library = await ok('GET', '/api/library');
    for (const [language, settingsName, hint] of [
      ['el', 'Ρυθμίσεις', 'Με την αποθήκευση θα ξαναδημιουργηθεί η βάση «Οι παρτίδες μου» στη Βιβλιοθήκη.'],
      ['de', 'Einstellungen', 'Beim Speichern wird die Datenbank „Meine Partien“ in der Bibliothek wiederhergestellt.'],
    ]) {
      const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const p = await isolated.newPage(); p.setDefaultTimeout(7000);
      await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language, myGames: { lichess: 'testuser' }, ui: { ...settings.ui, windows: 'tabs', guide: { off: true } } } }) : route.continue());
      await p.route('**/api/library', (route) => route.fulfill({ json: { ...library, databases: library.databases.filter((d) => d.kind !== 'mygames') } }));
      await p.route('**/api/mygames', (route) => route.fulfill({ json: { on: true, at: null, added: 0, total: 0, error: null, running: false } }));
      try {
        await p.goto(base + '/');
        await p.getByRole('button', { name: settingsName, exact: true }).first().click();
        await p.locator('.mygames-set').getByText(hint, { exact: true }).waitFor();
        assert(await p.locator('.mygames-status').count() === 0, 'missing database exposed history controls');
      } finally { await isolated.close(); }
    }
  });

  await check('My Games status translates dynamic values in Greek and German', async () => {
    const settings = await ok('GET', '/api/settings');
    for (const language of ['el', 'de']) {
      const p = await context.newPage(); p.setDefaultTimeout(7000);
      await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language, myGames: { lichess: 'testuser' } } }) : route.continue());
      await p.route('**/api/mygames', (route) => route.fulfill({ json: { on: true, at: 1760000000000, added: 2, total: 12, error: 'test-rate', running: false } }));
      try {
        await p.goto(base + '/');
        await p.getByRole('button', { name: language === 'el' ? 'Ρυθμίσεις' : 'Einstellungen', exact: true }).click();
        const status = p.locator('.mygames-status');
        await status.getByText(language === 'el' ? /Τελευταίος έλεγχος/ : /Zuletzt geprüft um/).waitFor();
        const text = await status.innerText();
        assert(text.includes(language === 'el' ? '2 νέες (σύνολο 12)' : '2 neu (insgesamt 12)'), 'dynamic game counts were not translated');
        assert(text.includes(language === 'el' ? 'Σφάλμα (test-rate)' : 'Fehler (test-rate)'), 'error text was not translated');
      } finally { await p.close(); }
    }
  });

  await check('Opponent preparation: retain, navigate and branch a repertoire line', async () => {
    const prep = { id: 'test-prep', name: 'Test opponent', dbId: 'test-db', at: PREP_FIXTURE_AT, counts: { lichess: 0, chesscom: 0, local: 4 }, opts: { speeds: ['rapid'], months: 6, max: 250, rated: false, color: 'both' } };
    const node = (m, c = []) => ({ m, n: 4, w: 2, d: 1, l: 1, last: 20250101, c });
    const report = { games: 4, first: 20250101, last: 20250101, score: { white: [2, 1, 1], black: [0, 0, 0] }, speeds: [], ratings: [], opponents: [], recent: [], tree: { white: node('', [node('e4', [node('e5', [node('Nf3')]), node('c5')])]), black: { ...node(''), n: 0 } } };
    const handler = (route) => route.fulfill({ json: route.request().url().endsWith('/report') ? report : { preps: [prep], running: [] } });
    prepFixtureHandler = handler;
    await page.route('**/api/prep**', handler);
    {
      await page.locator('[data-guide="tab-prep"]').click();
      const explorer = page.locator('.prep-explorer');
      const board = explorer.locator('svg.board');
      await explorer.locator('.prep-tree tbody tr', { hasText: 'e4' }).click();
      await explorer.locator('.prep-tree tbody tr', { hasText: 'e5' }).click();
      await explorer.locator('.prep-tree tbody tr', { hasText: '♘f3' }).click();
      await board.waitFor();
      assert((await board.getAttribute('aria-label')).includes(FEN.nf3), 'wrong position at end of line');
      await explorer.getByRole('button', { name: 'Προηγούμενη κίνηση' }).click();
      assert((await board.getAttribute('aria-label')).includes(FEN.e4e5), 'previous move did not update position');
      assert(await explorer.locator('.prep-crumb.is-future').count() === 1, 'continuation was lost');
      await explorer.getByRole('button', { name: 'Επόμενη κίνηση' }).click();
      assert((await board.getAttribute('aria-label')).includes(FEN.nf3), 'forward move did not restore position');
      await board.dispatchEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
      await board.waitFor({ state: 'visible' });
      await page.waitForFunction((fen) => document.querySelector('.prep-explorer svg.board')?.getAttribute('aria-label')?.includes(fen), FEN.e4e5);
      await explorer.getByRole('button', { name: 'Αρχή γραμμής' }).click();
      await explorer.getByRole('button', { name: 'Επόμενη κίνηση' }).click();
      await explorer.locator('.prep-tree tbody tr', { hasText: 'c5' }).click();
      assert(await explorer.locator('.prep-crumb.is-future').count() === 0, 'old continuation survived branching');
      assert(await explorer.locator('.prep-crumb').count() === 3, 'wrong branched line');
      const flip = explorer.getByRole('button', { name: 'Αναστροφή σκακιέρας' });
      await flip.click();
      assert(await flip.getAttribute('aria-pressed') === 'true', 'board flip not applied');
    }
  });

  await check('Language: switch Greek to German and back, preserving strategy lessons', async () => {
    if (!(await page.locator('.tab.active', { hasText: 'Ρυθμίσεις' }).count())) await page.locator('.tab', { hasText: 'Ρυθμίσεις' }).click();
    await win().locator('#set-appearance select').first().selectOption('de');
    await page.locator('[data-guide="tab-library"]', { hasText: 'Datenbanken' }).waitFor();
    assert(await page.locator('[data-guide="tab-library"]').getAttribute('title') === 'Datenbanken', 'German tab tooltip did not follow language');
    await page.locator('[data-guide="tab-library"]').click();
    const dbSearch = page.getByRole('textbox', { name: 'Datenbanken suchen' });
    await dbSearch.fill('Unbekannt {count}');
    await page.getByText('Keine Datenbank mit „Unbekannt {count}“.').waitFor();
    await dbSearch.fill('');
    assert((await ok('GET', '/api/settings')).language === 'de', 'German setting not persisted');
    await page.locator('[data-guide="tab-prep"]').click();
    await page.getByRole('toolbar', { name: 'Brettsteuerung' }).waitFor();
    await page.getByText('letzte 6 Monate · bis zu 250 Partien · Rapid', { exact: true }).waitFor();
    await page.getByText('Was Test opponent hier spielt', { exact: false }).waitFor();
    const dePrepDate = await page.evaluate((at) => new Date(at).toLocaleString('de-DE'), PREP_FIXTURE_AT);
    await page.getByText(`Aktualisiert ${dePrepDate}`, { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Anfang der Variante' }).waitFor();
    await page.getByRole('button', { name: 'Neuer Gegner' }).click();
    await page.getByText('Spielerprofile').waitFor();
    await page.getByText('Umfang der Vorbereitung').waitFor();
    await page.getByRole('option', { name: 'Die 250 neuesten' }).waitFor({ state: 'attached' });
    await page.getByRole('option', { name: 'Letzte 6 Monate' }).waitFor({ state: 'attached' });
    if (prepFixtureHandler) await page.unroute('**/api/prep**', prepFixtureHandler);
    await page.locator('[data-guide="tab-tactics"]').click();
    await page.locator('[data-guide="nav-strategy"]').click();
    await page.locator('[data-guide="page-strategy"] .sl').waitFor();
    await page.getByText('Capablanca – Teichmann, Berlin 1913: the isolated pawn', { exact: true }).waitFor();
    await page.locator('[data-guide="nav-endgame"]').click();
    await page.locator('.eg-course .bots-progress').getByText(/0 von \d+ angesehen/).waitFor();
    await page.locator('.eg-group h2').first().getByText(/Stufe 1/).waitFor();
    await page.locator('.eg-card').first().click();
    await page.getByText(/Lektion 1 von \d+ ·/).waitFor();
    const germanBoardLabel = await page.locator('[data-guide="page-endgame"] svg.board').first().getAttribute('aria-label');
    assert(germanBoardLabel?.startsWith('Brett: ') && germanBoardLabel.includes('/'), 'German board label or FEN missing');
    await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
    await win().locator('#set-appearance select').first().selectOption('el');
    await page.locator('[data-guide="tab-library"]', { hasText: 'Βάσεις' }).waitFor();
    assert(await page.locator('[data-guide="tab-library"]').getAttribute('title') === 'Βάσεις', 'Greek tab tooltip did not follow language');
    assert((await ok('GET', '/api/settings')).language === 'el', 'Greek setting not persisted');
    await page.locator('[data-guide="tab-tactics"]').click();
    await page.locator('[data-guide="nav-strategy"]').click();
    await page.getByText('Capablanca – Teichmann, Βερολίνο 1913: το απομονωμένο πιόνι', { exact: true }).waitFor();
    await page.locator('[data-guide="nav-endgame"]').click();
    await page.locator('.eg-card').first().click();
    const greekBoard = page.locator('[data-guide="page-endgame"] svg.board').first();
    await greekBoard.waitFor();
    const greekBoardLabel = await greekBoard.getAttribute('aria-label');
    assert(greekBoardLabel?.startsWith('Σκακιέρα: ') && greekBoardLabel.includes('/'), 'Greek board label or FEN missing');
  });

  await check('Live event notification translates while preserving event names', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', watchLive: true, ui: { ...settings.ui, guide: { off: true } } } }) : route.continue());
    await p.route('**/api/watch/broadcasts', (route) => route.fulfill({ json: { active: [{ tour: { id: 'test-live', name: 'Turnier {events}', tier: 5 }, round: { ongoing: true } }] } }));
    try {
      await p.bringToFront();
      await p.goto(base + '/');
      const dot = p.locator('[data-guide="tab-watch"] .tab-dot');
      await dot.waitFor();
      assert(await dot.getAttribute('title') === 'Jetzt live: Turnier {events}', 'event tooltip not translated or event name changed');
      assert(await dot.getAttribute('aria-label') === 'Jetzt live: Turnier {events}', 'event accessible label not translated');
    } finally { await isolated.close(); await page.bringToFront(); }
  });

  if (process.env.RURU_RELAY_TEST_URL) await check('Friend game: save and shared-analysis handoff with local relay', async () => {
    const relay = process.env.RURU_RELAY_TEST_URL;
    assert(/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(relay), 'relay must be local');
    const created = await fetch(`${relay}/api/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Host', color: 'white' }) });
    assert(created.ok, 'cannot create local friend game');
    const room = await created.json();
    await page.evaluate((r) => localStorage.setItem('kb.friend.room', JSON.stringify(r)), { server: relay, id: room.id, token: room.token, name: 'Host' });
    await page.locator('[data-guide="tab-friend"]').click();
    const guestContext = await browser.newContext({ locale: 'en-US', viewport: { width: 1200, height: 900 } });
    const guest = await guestContext.newPage(); guest.setDefaultTimeout(7000);
    try {
      await guest.addInitScript(() => localStorage.setItem('kb.online.lang', 'en'));
      await guest.goto(`${relay}/g/${room.id}`);
      await guest.getByRole('textbox', { name: 'Your name' }).fill('Guest');
      await guest.getByRole('button', { name: 'Join the game' }).click();
      const hostBoard = win().locator('svg.board'); await hostBoard.waitFor();
      await win().getByText('Σειρά σου', { exact: true }).waitFor();
      const doMove = async (p, board, from, to, black = false) => {
        const box = await board.boundingBox(); assert(box, 'friend board missing');
        for (const sq of [from, to]) {
          const x = 'abcdefgh'.indexOf(sq[0]); const y = Number(sq[1]) - 1;
          await p.mouse.click(box.x + (black ? 7.5 - x : x + 0.5) * box.width / 8, box.y + (black ? y + 0.5 : 7.5 - y) * box.height / 8);
        }
      };
      await doMove(page, hostBoard, 'e2', 'e4');
      await guest.locator('.bots-moves').getByText('e4').waitFor();
      await doMove(guest, guest.locator('svg.board'), 'e7', 'e5', true);
      await win().locator('.bots-moves').getByText('e5').waitFor();
      guest.once('dialog', d => d.accept());
      await guest.getByRole('button', { name: 'Resign', exact: true }).click();
      await win().getByRole('button', { name: 'Αποθήκευση σε βάση' }).waitFor();
      const before = (await ok('GET', '/api/library')).databases.find((d) => d.id === dbId).games;
      await win().getByRole('button', { name: 'Αποθήκευση σε βάση' }).click();
      const saveDialog = page.getByRole('dialog', { name: 'Αποθήκευση σε βάση' });
      await saveDialog.locator('select').selectOption(dbId);
      const saved = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/api/db/${dbId}/games`));
      await saveDialog.getByRole('button', { name: 'Αποθήκευση', exact: true }).click();
      const savedResponse = await saved;
      assert(savedResponse.ok(), 'game save failed');
      const savedGame = await savedResponse.json();
      assert(savedGame.ids?.length === 1, 'game save did not return one game');
      const stored = await ok('GET', `/api/db/${dbId}/game/${savedGame.ids[0]}`);
      assert(stored.pgn.includes('e4 e5'), 'saved game moves missing');
      await saveDialog.waitFor({ state: 'detached' });
      assert((await ok('GET', '/api/library')).databases.find((d) => d.id === dbId).games === before + 1, 'saved game count did not increase');
      await win().locator('.play-over-actions').getByRole('button', { name: 'Κοινή ανάλυση', exact: true }).click();
      await page.locator('.window.active .sa-head').waitFor();
      await guest.getByText('Shared analysis ready').waitFor();
      await guest.getByRole('button', { name: 'Join together' }).click();
      await guest.waitForURL(/\/a\/[a-z2-9]{8}$/);
      await guest.locator('.sa-notes .notation').waitFor();
      await guest.locator('.sa-notes .notation').getByText('e4', { exact: true }).waitFor();
      await page.locator('.window.active .sa-head').getByRole('button', { name: 'Απόκρυψη παρτιτούρας' }).click();
      const hidden = guest.getByText('The host has hidden the notation (board only).');
      await hidden.waitFor();
      assert((await hidden.boundingBox())?.height >= 140, 'hidden-notation message has no layout space');
      await page.locator('.window.active .sa-head').getByRole('button', { name: 'Εμφάνιση παρτιτούρας' }).click();
      await guest.locator('.sa-notes .notation').getByText('e4', { exact: true }).waitFor();
    } finally { await guestContext.close(); }
  });

  await check('Library removal synchronizes open windows', async () => {
    const testName = 'Temporary synchronization fixture';
    const created = await ok('POST', '/api/library/new', { name: testName });
    const first = await context.newPage();
    const second = await context.newPage();
    first.setDefaultTimeout(7000); second.setDefaultTimeout(7000);
    let removed = false;
    try {
      const connected = second.waitForEvent('websocket', { predicate: (ws) => ws.url().includes('/api/events') });
      await first.goto(base + '/');
      await second.goto(base + '/');
      const socket = await connected;
      const firstCard = first.locator('.db-card').filter({ hasText: testName });
      const secondCard = second.locator('.db-card').filter({ hasText: testName });
      await firstCard.waitFor(); await secondCard.waitFor();
      await firstCard.dblclick();
      const dbTab = first.locator('.tab').filter({ hasText: testName });
      await dbTab.waitFor();
      const event = socket.waitForEvent('framereceived', { predicate: ({ payload }) => {
        try { const msg = JSON.parse(String(payload)); return msg.type === 'library' && Array.isArray(msg.data) && !msg.data.some((d) => d.id === created.entry.id); } catch { return false; }
      } });
      await ok('POST', `/api/library/${created.entry.id}/remove`, { deleteFiles: false });
      removed = true;
      await event;
      await dbTab.waitFor({ state: 'detached' });
      await firstCard.waitFor({ state: 'detached' });
      await secondCard.waitFor({ state: 'detached' });
    } finally {
      if (!removed) await ok('POST', `/api/library/${created.entry.id}/remove`, { deleteFiles: false }).catch(() => {});
      await first.close(); await second.close();
    }
  });

  await check('Update progress display uses simulated state without downloading', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const version = await ok('GET', '/api/version');
    let downloads = 0;
    await p.addInitScript(() => {
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        constructor(...args) { super(...args); if (String(args[0]).includes('/api/events')) window.__updateTestSocket = this; }
        addEventListener(type, listener, options) {
          if (type !== 'message' || typeof listener !== 'function') return super.addEventListener(type, listener, options);
          return super.addEventListener(type, (event) => {
            try { if (JSON.parse(event.data).type === 'settings') return; } catch {}
            listener.call(this, event);
          }, options);
        }
      };
    });
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', updateCheck: true, autoUpdate: false } }) : route.continue());
    await p.route('**/api/version', (route) => route.fulfill({ json: { ...version, links: { ...version.links, releases: 'https://example.invalid/releases' } } }));
    await p.route('**/api/update', (route) => route.fulfill({ json: { current: '4.1.0', latest: '4.2.0', newer: true, url: 'https://example.invalid/releases', checkedAt: 0, setup: { url: 'https://example.invalid/setup', bytes: 1048576, sha256: '0'.repeat(64) }, installed: true } }));
    await p.route('**/api/update/state', (route) => route.fulfill({ json: { status: 'downloading', version: '4.2.0', got: 524288, total: 1048576 } }));
    await p.route('**/api/update/download', (route) => { downloads++; return route.fulfill({ json: {} }); });
    try {
      await p.goto(base + '/');
      const progress = p.getByRole('progressbar', { name: 'Update wird heruntergeladen' });
      await progress.waitFor();
      assert(await progress.getAttribute('aria-valuenow') === '50', 'update percentage wrong');
      await p.locator('.upd-prog').getByText(/512 KB \/ 1\.0 MB/).waitFor();
      await p.locator('.update-banner').getByText('Ruru 4.2.0 ist verfügbar (installiert: 4.1.0).').waitFor();
      await p.evaluate(() => window.__updateTestSocket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'update', data: null }) })));
      const updateButton = p.getByRole('button', { name: 'Aktualisieren', exact: true });
      await updateButton.waitFor();
      assert(await updateButton.getAttribute('title') === '1.0 MB herunterladen und installieren', 'update tooltip was not translated');
      assert(downloads === 0, 'test initiated a download');
    } finally { await isolated.close(); }
  });

  await check('Settings expose automatic installation only when supported', async () => {
    const settings = await ok('GET', '/api/settings');
    const version = await ok('GET', '/api/version');
    for (const available of [false, true]) {
      const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const p = await isolated.newPage(); p.setDefaultTimeout(7000);
      const info = { ...version, autoUpdateAvailable: available, links: { ...version.links, releases: 'https://example.invalid/releases' } };
      await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'en', updateCheck: false, ui: { ...settings.ui, windows: 'tabs', guide: { off: true } } } }) : route.continue());
      await p.route('**/api/version', (route) => route.fulfill({ json: info }));
      try {
        await p.goto(base + '/');
        await p.getByRole('button', { name: 'Settings', exact: true }).first().click();
        const section = p.locator('#set-system');
        await section.getByRole('checkbox', { name: 'Check for a new version at startup (asks GitHub only)' }).waitFor();
        const install = section.getByRole('checkbox', { name: 'New versions download by themselves (~130 MB); install with one click whenever you like' });
        assert((await install.count()) === (available ? 1 : 0), `automatic installer availability shown incorrectly: ${available}`);
      } finally { await isolated.close(); }
    }
  });

  await check('Saving My Games settings refreshes library even without a server event', async () => {
    const p = await context.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const initial = { ...settings, myGames: null };
    await p.route('**/api/settings', async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: initial });
      return route.fulfill({ json: { ...initial, ...route.request().postDataJSON() } });
    });
    await p.route('**/api/mygames', (route) => route.fulfill({ json: { on: false, at: null, added: 0, total: 0, error: null, running: false } }));
    try {
      await p.goto(base + '/');
      await p.getByRole('button', { name: 'Ρυθμίσεις', exact: true }).click();
      const option = p.locator('#setting-mygames');
      await option.locator('input[type="checkbox"]').check();
      await p.locator('.mygames-set').getByLabel('Lichess').fill('testplayer');
      const refreshed = p.waitForResponse((response) => response.request().method() === 'GET' && response.url().endsWith('/api/library'));
      await p.locator('section.window.active').getByRole('button', { name: 'Αποθήκευση', exact: true }).click();
      assert((await refreshed).ok(), 'library was not refreshed');
    } finally { await p.close(); }
  });

  await check('My Games account setup from library uses the chosen accounts', async () => {
    const p = await context.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    let payload = null; let syncRequests = 0; let releaseStatus; let rejectSave = false;
    const statusGate = new Promise((resolve) => { releaseStatus = resolve; });
    await p.route('**/api/mygames', async (route) => {
      await statusGate;
      await route.fulfill({ json: { on: false, at: null, added: 0, total: 0, error: null, running: false } }).catch(() => {});
    });
    await p.route('**/api/settings', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      payload = route.request().postDataJSON();
      if (rejectSave) return route.fulfill({ status: 500, json: { error: 'fixture save failure' } });
      await route.fulfill({ json: { ...settings, ...payload } });
    });
    await p.route('**/api/mygames/sync', (route) => { syncRequests++; return route.fulfill({ json: { on: false, at: null, added: 0, total: 0, error: null } }); });
    try {
      await p.goto(base + '/');
      const card = p.locator('.db-card.mygames').first();
      await card.getByRole('button', { name: 'Σύνδεση λογαριασμών' }).click();
      const dialog = p.getByRole('dialog', { name: 'Λογαριασμοί Lichess / Chess.com' });
      await dialog.getByRole('button', { name: 'Άκυρο' }).click();
      assert(syncRequests === 0, 'unconfigured sync sent a request');
      releaseStatus();
      await card.locator('.mg-accounts').click();
      await dialog.getByLabel('Lichess').fill('bad username');
      assert(await dialog.getByRole('button', { name: 'Αποθήκευση & Συγχρονισμός' }).isDisabled(), 'invalid account accepted');
      await dialog.getByLabel('Lichess').fill('testplayer');
      await dialog.getByLabel('Chess.com').fill('secondplayer');
      rejectSave = true;
      const failedSave = p.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith('/api/settings'));
      await dialog.getByRole('button', { name: 'Αποθήκευση & Συγχρονισμός' }).click();
      assert((await failedSave).status() === 500, 'save failure was not simulated');
      await dialog.waitFor({ state: 'visible' });
      assert(syncRequests === 0, 'sync started despite failed save');
      rejectSave = false;
      const syncResponse = p.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/api/mygames/sync'));
      await dialog.getByLabel('Chess.com').press('Enter');
      assert((await syncResponse).ok(), 'configured sync was not started');
      assert(syncRequests === 1, 'expected exactly one sync request');
      await dialog.waitFor({ state: 'detached' });
      assert(payload?.myGames?.lichess === 'testplayer' && payload?.myGames?.chesscom === 'secondplayer', 'wrong account settings');
      await card.locator('.mg-accounts').getByText('Lichess: testplayer').waitFor();
      await card.locator('.mg-accounts').getByText('Chess.com: secondplayer').waitFor();
      await card.locator('.mg-accounts').click();
      await dialog.getByLabel('Lichess').fill('');
      await dialog.getByLabel('Chess.com').fill('');
      const cleared = p.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith('/api/settings'));
      await dialog.getByRole('button', { name: 'Αποθήκευση', exact: true }).click();
      assert((await cleared).ok(), 'clearing accounts failed');
      await dialog.waitFor({ state: 'detached' });
      assert(payload?.myGames === null && syncRequests === 1, 'clearing accounts started a sync or kept configuration');
    } finally { releaseStatus(); await p.close(); }
  });

  await check('Unconfigured My Games opens inline accounts while status loads', async () => {
    const p = await context.newPage(); p.setDefaultTimeout(7000);
    let releaseStatus; let syncRequests = 0;
    const gate = new Promise((resolve) => { releaseStatus = resolve; });
    await p.route('**/api/mygames', async (route) => { await gate; await route.fulfill({ json: { on: false, at: null, added: 0, total: 0, error: null } }).catch(() => {}); });
    await p.route('**/api/mygames/sync', (route) => { syncRequests++; return route.fulfill({ json: { on: false, added: 0 } }); });
    try {
      await p.goto(base + '/');
      await p.locator('.db-card.mygames').first().dblclick();
      assert(await p.locator('section.window.active').getByRole('button', { name: 'Εισαγωγή ιστορικού…' }).count() === 0, 'unconfigured database exposed history import');
      await p.locator('section.window.active .mg-sync').click();
      const dialog = p.getByRole('dialog', { name: 'Λογαριασμοί Lichess / Chess.com' });
      await dialog.waitFor();
      await dialog.getByRole('button', { name: 'Άκυρο' }).click();
      assert(syncRequests === 0, 'unconfigured database sent a sync request');
      const active = p.locator('section.window.active');
      assert(await active.locator('.mg-connect-strip').count() === 0, 'setup banner appeared before status loaded');
      releaseStatus();
      const strip = active.locator('.mg-connect-strip');
      await strip.getByText('Σύνδεσε τον λογαριασμό σου στο Lichess ή Chess.com για να έρχονται οι παρτίδες σου εδώ με 1 κλικ.').waitFor();
      await strip.getByRole('button', { name: 'Σύνδεση λογαριασμών' }).click();
      await dialog.waitFor();
      await dialog.getByRole('button', { name: 'Άκυρο' }).click();
      await strip.getByRole('button', { name: 'Κλείσιμο' }).click();
      await strip.waitFor({ state: 'detached' });
      await active.getByRole('button', { name: 'Παίκτες', exact: true }).click();
      await active.getByRole('button', { name: 'Παρτίδες', exact: true }).click();
      assert(await strip.count() === 0 && syncRequests === 0, 'dismissed banner returned or sent a sync request');
    } finally { releaseStatus(); await p.close(); }
  });

  await check('Configured My Games sync respects cooldown', async () => {
    const p = await context.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const configured = { ...settings, myGames: { lichess: 'testplayer' } };
    let requests = 0; let historyMonths = null; let stopRequests = 0;
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: configured }) : route.continue());
    await p.route('**/api/mygames', (route) => route.fulfill({ json: { on: true, at: 1765987200000, added: 2, total: 12, error: 'test-rate', running: false } }));
    await p.route('**/api/mygames/history', (route) => {
      historyMonths = route.request().postDataJSON().months;
      return route.fulfill({ json: { on: true, at: null, added: 3, total: 15, error: null, running: true, importingHistory: true } });
    });
    await p.route('**/api/mygames/stop', (route) => {
      stopRequests++;
      return route.fulfill({ json: { on: true, at: null, added: 3, total: 15, error: null, running: false, importingHistory: false } });
    });
    await p.route('**/api/mygames/sync', (route) => {
      requests++;
      return route.fulfill({ json: { on: true, at: Date.now(), added: 0, total: 0, error: null, running: false, nextAllowedAt: Date.now() + 60000 } });
    });
    try {
      await p.goto(base + '/');
      const button = p.locator('.db-card.mygames .mg-sync');
      await button.getByText('Συγχρονισμός', { exact: true }).waitFor();
      assert(await p.locator('.library-window .toolbar').getByRole('button', { name: 'Lichess / Chess.com', exact: true }).count() === 0, 'restore shortcut shown while My Games exists');
      await button.click();
      await button.locator('.mg-left').waitFor();
      assert(await button.isDisabled(), 'cooldown did not disable sync');
      assert(requests === 1, 'unexpected number of sync requests');
      await p.locator('.db-card.mygames').first().dblclick();
      const accounts = p.locator('section.window.active .mg-accounts');
      await accounts.getByText('Lichess: testplayer').waitFor();
      assert(await p.locator('section.window.active .mg-connect-strip').count() === 0, 'configured account showed setup banner');
      await p.locator('section.window.active').getByRole('button', { name: 'Εισαγωγή ιστορικού…' }).click();
      const history = p.getByRole('dialog', { name: 'Εισαγωγή παλιών παρτίδων' });
      await history.getByRole('button', { name: '6 μήνες' }).click();
      await history.getByRole('button', { name: 'Έναρξη εισαγωγής' }).click();
      await history.getByRole('button', { name: 'Διακοπή' }).click();
      assert(historyMonths === 6 && stopRequests === 1, 'direct history sent wrong start or stop request');
      await history.getByRole('button', { name: 'Κλείσιμο' }).last().click();
      await accounts.click();
      const dialog = p.getByRole('dialog', { name: 'Λογαριασμοί Lichess / Chess.com' });
      await dialog.getByText(/Τελευταίος έλεγχος.*2 νέες.*12/).waitFor();
      await dialog.getByText(/Σφάλμα \(test-rate\)/).waitFor();
      await dialog.getByRole('button', { name: 'Άκυρο' }).click();
      assert(requests === 1, 'opening accounts sent an extra sync');
    } finally { await p.close(); }
  });

  await check('My Games setup banner uses German and opens the account dialog', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', myGames: null } }) : route.continue());
    await p.route('**/api/mygames', (route) => route.fulfill({ json: { on: false, at: null, added: 0, total: 0, error: null } }));
    try {
      await p.goto(base + '/');
      await p.locator('.db-card.mygames').first().dblclick();
      const strip = p.locator('section.window.active .mg-connect-strip');
      await strip.getByText('Verbinde dein Lichess- oder Chess.com-Konto, um deine Partien mit einem Klick zu importieren.').waitFor();
      await strip.getByRole('button', { name: 'Konten verbinden' }).click();
      await p.getByRole('dialog', { name: /Lichess.*Chess.com/ }).waitFor();
    } finally { await isolated.close(); }
  });

  await check('Missing My Games can be reconnected regardless of filter or dismissed flag', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const library = await ok('GET', '/api/library');
    const missing = { ...library, databases: library.databases.filter((d) => d.kind !== 'mygames') };
    const initial = { ...settings, language: 'el', myGames: { lichess: 'existinguser' }, myGamesDismissed: false, ui: { ...settings.ui, library: { filter: 'fav' }, guide: { off: true } } };
    let releaseLibrary; const gate = new Promise((resolve) => { releaseLibrary = resolve; });
    let saved = null, syncRequests = 0;
    await p.route('**/api/library', async (route) => { await gate; await route.fulfill({ json: missing }).catch(() => {}); });
    await p.route('**/api/settings', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: initial });
      saved = route.request().postDataJSON();
      return route.fulfill({ json: { ...initial, ...saved } });
    });
    await p.route('**/api/mygames/sync', (route) => { syncRequests++; return route.fulfill({ json: { on: true, at: null, added: 0, total: 0, error: null } }); });
    try {
      await p.goto(base + '/');
      const shortcut = p.getByRole('button', { name: 'Lichess / Chess.com', exact: true });
      assert(await shortcut.count() === 0, 'shortcut appeared before library loaded');
      releaseLibrary();
      await shortcut.waitFor();
      assert(await p.locator('.mg-restore').count() === 0, 'test did not exercise non-all filter');
      await shortcut.click();
      const dialog = p.getByRole('dialog', { name: 'Λογαριασμοί Lichess / Chess.com' });
      assert(await dialog.getByLabel('Lichess').inputValue() === 'existinguser', 'existing account was not prefilled');
      await dialog.getByRole('button', { name: 'Άκυρο' }).click();
      assert(saved === null && syncRequests === 0, 'cancelling reconnect changed settings or synced');
      await shortcut.click();
      const syncResponse = p.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/api/mygames/sync'));
      await dialog.getByRole('button', { name: 'Αποθήκευση & Συγχρονισμός' }).click();
      assert((await syncResponse).ok() && saved?.myGames?.lichess === 'existinguser' && syncRequests === 1, 'reconnect did not save and sync the existing account once');
    } finally { releaseLibrary(); await isolated.close(); }
  });

  await check('Invalid optional account does not expose history for another saved account', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    let writes = 0;
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'el', myGames: { chesscom: 'savedplayer' }, ui: { ...settings.ui, windows: 'tabs', guide: { off: true } } } }) : (writes++, route.fulfill({ status: 500, json: { error: 'unexpected write' } })));
    await p.route('**/api/mygames', (route) => route.fulfill({ json: { on: true, at: null, added: 0, total: 0, error: null, running: false } }));
    try {
      await p.goto(base + '/');
      await p.locator('.db-card.mygames .mg-accounts').click();
      const dialog = p.getByRole('dialog', { name: 'Λογαριασμοί Lichess / Chess.com' });
      await dialog.getByRole('button', { name: 'Εισαγωγή ιστορικού…' }).waitFor();
      await dialog.getByLabel('Lichess').fill('bad username');
      assert(await dialog.getByRole('button', { name: 'Εισαγωγή ιστορικού…' }).count() === 0, 'invalid account left history enabled');
      assert(await dialog.getByRole('button', { name: 'Αποθήκευση & Συγχρονισμός' }).isDisabled(), 'invalid account could be saved');
      await dialog.getByRole('button', { name: 'Άκυρο' }).click();
      assert(writes === 0, 'invalid account changed settings');
    } finally { await isolated.close(); }
  });

  await check('My Games restore action accepts accounts after unlinking', async () => {
    const p = await context.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const library = await ok('GET', '/api/library');
    const dismissed = { ...settings, myGames: null, myGamesDismissed: true };
    let payload = null;
    let syncRequests = 0;
    await p.route('**/api/mygames/sync', (route) => { syncRequests++; return route.fulfill({ json: { on: true, at: null, added: 0, total: 0, error: null } }); });
    await p.route('**/api/settings', async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: dismissed });
      payload = route.request().postDataJSON();
      return route.fulfill({ json: { ...dismissed, ...payload, myGamesDismissed: false } });
    });
    await p.route('**/api/library', (route) => route.fulfill({ json: { ...library, databases: library.databases.filter((d) => d.kind !== 'mygames') } }));
    try {
      await p.goto(base + '/');
      await p.getByRole('button', { name: /Σύνδεση λογαριασμών για επαναφορά/ }).click();
      const dialog = p.getByRole('dialog', { name: 'Λογαριασμοί Lichess / Chess.com' });
      await dialog.getByText('Με την αποθήκευση θα ξαναδημιουργηθεί η βάση «Οι παρτίδες μου» στη Βιβλιοθήκη.', { exact: true }).waitFor();
      assert(await dialog.getByRole('button', { name: 'Αποθήκευση' }).isDisabled(), 'empty account can restore');
      await dialog.getByLabel('Lichess').press('Enter');
      assert(payload === null && syncRequests === 0, 'Enter bypassed the empty-account safeguard');
      await dialog.getByLabel('Lichess').fill('restoreuser');
      const syncResponse = p.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/api/mygames/sync'));
      await dialog.getByRole('button', { name: 'Αποθήκευση & Συγχρονισμός' }).click();
      assert((await syncResponse).ok(), 'restore did not start synchronization');
      assert(syncRequests === 1, 'restore sent an unexpected number of sync requests');
      await dialog.waitFor({ state: 'detached' });
      assert(payload?.myGames?.lichess === 'restoreuser', 'restoration did not send the selected account');
    } finally { await p.close(); }
  });

  await check('Guide shows openings and OTB topics without replacing Greek text', async () => {
    const p = await context.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const seen = ['welcome', 'improve', 'puzzles', 'tactics', 'endgame', 'strategy', 'bots', 'friend', 'watch', 'prep', 'books', 'board'];
    const mocked = { ...settings, ui: { ...settings.ui, guide: { off: false, seen } } };
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: mocked }) : route.continue());
    await p.route('**/api/settings/ui', (route) => route.fulfill({ json: mocked }));
    await p.route('**/api/otb/tournaments**', (route) => route.fulfill({ json: { source: 'local', sourceLabel: 'test', stale: false, tournaments: [] } }));
    try {
      await p.goto(base + '/');
      await p.locator('[data-guide="tab-tactics"]').click();
      await p.locator('[data-guide="nav-openings"]').click();
      const openings = p.getByRole('dialog', { name: 'Ανοίγματα' });
      await openings.getByText(/Εκπαίδευση ρεπερτορίου/).waitFor();
      await openings.getByRole('button', { name: 'Κατάλαβα' }).click();
      await p.locator('[data-guide="tab-otb"]').click();
      const otb = p.getByRole('dialog', { name: 'Τουρνουά OTB' });
      await otb.getByText(/Βρες τουρνουά OTB/).waitFor();
      await otb.getByRole('button', { name: 'Κατάλαβα' }).click();
      await p.locator('[data-guide="tab-share"]').click();
      const share = p.getByRole('dialog', { name: 'Κοινή ανάλυση' });
      await share.getByText(/Υπάρχουν και αντιδράσεις Owl/).waitFor();
      await share.getByRole('button', { name: 'Κατάλαβα' }).click();
    } finally { await p.close(); }
  });

  await check('German Ruru comment in full analysis with simulated engine evaluations', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const testEngine = { id: 'fixture-engine', name: 'Test engine', path: '/test/engine', options: {} };
    const mockSettings = { ...settings, language: 'de', engines: [testEngine], defaultEngine: testEngine.id, ui: { ...settings.ui, guide: { off: true }, ruruCard: true } };
    const startFen = '6k1/5ppp/8/n7/8/8/8/R5K1 b - - 0 1';
    const endFen = '6k1/5ppp/8/8/2n5/8/8/R5K1 w - - 1 2';
    const evals = [
      { ply: 0, fen: startFen, cp: 0, mate: null, depth: 20, best: ['h6'], bestUci: ['h7h6'] },
      { ply: 1, fen: endFen, cp: null, mate: 1, depth: 20, best: ['Ra8#'], bestUci: ['a1a8'] },
    ];
    await ok('POST', `/api/db/${dbId}/games`, { pgn: `[Event "Coach fixture"]\n[White "Coach Test"]\n[Black "Opponent Test"]\n[Result "*"]\n[SetUp "1"]\n[FEN "${startFen}"]\n\n1... Nc4 *` });
    await p.addInitScript(() => {
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        constructor(...args) { super(...args); if (String(args[0]).includes('/api/events')) window.__reviewTestSocket = this; }
        addEventListener(type, listener, options) {
          if (type !== 'message' || typeof listener !== 'function') return super.addEventListener(type, listener, options);
          return super.addEventListener(type, (event) => {
            try { if (JSON.parse(event.data).type === 'settings') return; } catch {}
            listener.call(this, event);
          }, options);
        }
      };
    });
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: mockSettings }) : route.continue());
    await p.route('**/api/analysis/game', (route) => route.fulfill({ json: { id: 'fixture-review', total: 2 } }));
    await p.route('**/api/analysis/game/fixture-review', (route) => route.fulfill({ json: { evals } }));
    try {
      await p.goto(base + '/');
      await p.locator('.db-card').filter({ hasText: DB_NAME }).dblclick();
      await p.locator('section.window.active .gl-row').filter({ hasText: 'Coach Test' }).dblclick();
      const activeWindow = p.locator('section.window.active');
      await activeWindow.getByRole('button', { name: 'Vollständige Analyse', exact: true }).click();
      const panel = activeWindow.locator('.review-panel');
      await panel.getByRole('button', { name: 'Start', exact: true }).click();
      await panel.locator('button.danger').waitFor();
      await p.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await p.evaluate(() => window.__reviewTestSocket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'gameAnalysis', data: { id: 'fixture-review', status: 'done', done: 2, total: 2, pass: 1 } }) })));
      const summary = activeWindow.getByRole('dialog', { name: 'Ruru über die Partie' });
      await summary.waitFor();
      await p.setViewportSize({ width: 820, height: 900 });
      const footerFits = await summary.locator('.rc-foot').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      assert(footerFits, 'Ruru dialog actions overflowed at the narrower viewport');
      await p.setViewportSize({ width: 1400, height: 900 });
      const summaryText = await summary.locator('.rc-text').innerText();
      assert(summaryText.includes('Die Partie entschied sich bei 1... Nc4??') && summaryText.includes('erlaubt Matt in 1'), `summary was not translated: ${summaryText}`);
      await summary.getByRole('button', { name: 'Details anzeigen' }).click();
      await summary.waitFor({ state: 'detached' });
      await panel.getByRole('tab', { name: 'Zusammenfassung' }).click();
      const blunder = panel.locator('.rv-cnt.q-blunder:not([disabled])');
      await blunder.waitFor();
      assert(await blunder.getAttribute('title') === 'Patzer: 1 — klicken für den nächsten Zug', 'review counter tooltip was not translated');
      await blunder.click();
      await panel.getByRole('tab', { name: 'Coach' }).waitFor();
      await panel.getByRole('tab', { name: 'Coach' }).click();
      await panel.locator('.rv-coach-text').getByText(/Erlaubt Matt in 1: Die Grundreihe ist schwach/).waitFor();
      await panel.locator('.rv-coach-text .rv-san').getByText('h6', { exact: true }).waitFor();
      await panel.locator('.rv-coach-text').getByText(/war besser/).waitFor();
    } finally { await isolated.close(); }
  });

  await check('Reference index dialog translates values and rebuilds the selected temporary database', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const indexName = 'Index fixture e2e';
    const indexFile = path.join(docs, `${indexName}.pgn`);
    fs.writeFileSync(indexFile, PGN, 'utf8');
    const indexDbId = (await ok('POST', '/api/library/open', { path: indexFile })).opened[0].entry.id;
    await waitJobs(indexDbId);
    await p.addInitScript(() => {
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        addEventListener(type, listener, options) {
          if (type !== 'message' || typeof listener !== 'function') return super.addEventListener(type, listener, options);
          return super.addEventListener(type, (event) => {
            try { if (JSON.parse(event.data).type === 'settings') return; } catch {}
            listener.call(this, event);
          }, options);
        }
      };
    });
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', ui: { ...settings.ui, referenceDb: indexDbId } } }) : route.continue());
    try {
      await p.goto(base + '/');
      await p.getByRole('button', { name: 'Referenzdatenbank', exact: true }).click();
      const refDialog = p.getByRole('dialog', { name: 'Referenzdatenbank' });
      await refDialog.getByText('Jede Datenbank mit vielen Partien, z. B. GreekBase (PGN, ChessBase .cbh/.cbv, Scid .si4/.si5).', { exact: true }).waitFor();
      await refDialog.getByRole('button', { name: 'Schließen' }).click();
      await p.locator('.db-card').filter({ hasText: indexName }).dblclick();
      await p.locator('section.window.active .gl-row').filter({ hasText: 'Kasparov, Garry' }).first().dblclick();
      await p.waitForFunction(async (id) => {
        const response = await fetch(`/api/db/${id}/info`);
        if (!response.ok) return false;
        const info = await response.json();
        return Boolean(info.index && !info.index.stale);
      }, indexDbId, { timeout: 30000 });
      const active = p.locator('section.window.active');
      await active.getByRole('button', { name: 'Referenz', exact: true }).click();
      await active.locator('button[title="Indextiefe ändern / Stellungsindex neu erstellen…"]').click();
      const dialog = p.getByRole('dialog', { name: `Stellungsindex (${indexName})` });
      await dialog.waitFor();
      await dialog.getByText(/Geschätzter Speicherbedarf \(\d+ Partien\)/).waitFor();
      await dialog.getByText(/Aktueller Index:/).waitFor();
      await dialog.locator('select').selectOption('40');
      await dialog.locator('select option[value="40"]').getByText(/20 Züge \(40 Halbzüge\)/).waitFor({ state: 'attached' });
      const response = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/api/library/${indexDbId}/reindex`));
      await dialog.getByRole('button', { name: 'Neu erstellen' }).click();
      const rebuilt = await response;
      assert(rebuilt.ok() && rebuilt.request().postDataJSON().maxPly === 40, 'wrong database or index depth');
      await waitJobs(indexDbId);
      assert((await ok('GET', `/api/db/${indexDbId}/info`)).index?.maxPly === 40, 'index was not rebuilt to the selected depth');
    } finally { await isolated.close(); await ok('POST', `/api/library/${indexDbId}/remove`, { deleteFiles: true }).catch(() => {}); }
  });

  await check('German rating chart localizes accessible summary, values and dates', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const dashboard = await ok('GET', '/api/tactics/dashboard?days=30');
    const fixture = { ...dashboard, global: { ...dashboard.global, nb: 2, firstWins: 1 }, totals: { ...dashboard.totals, attempts: 2, puzzles: 2 }, solveTime: { median: 3000, count: 2, buckets: [{ from: 0, to: 10, n: 2 }] }, ratingHistory: [{ day: '2026-01-03', standard: 1200, blitz: 1100, n: 2 }, { day: '2026-01-05', standard: 1250, blitz: 1150, n: 3 }] };
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', ui: { ...settings.ui, improvePage: 'tactics', guide: { off: true } } } }) : route.continue());
    await p.route('**/api/tactics/dashboard?*', (route) => route.fulfill({ json: fixture }));
    await p.route('**/api/tactics/history?*', (route) => route.fulfill({ json: { total: 0, items: [] } }));
    try {
      await p.goto(base + '/');
      await p.locator('[data-guide="tab-tactics"]').click();
      await p.getByRole('button', { name: 'Statistiken', exact: true }).click();
      const chart = p.locator('.tx-chart');
      const svg = chart.locator('svg.tx-chart-svg');
      await svg.waitFor();
      assert(await svg.getAttribute('aria-label') === 'Wertung pro Tag: von 1.200 (3/1) auf 1.250 (5/1)', 'rating chart accessible summary was not localized');
      await chart.getByText('Veränderung im Zeitraum: +50', { exact: true }).waitFor();
      await svg.focus(); await svg.press('Home');
      const day = await p.evaluate(() => new Date('2026-01-03T12:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long' }));
      await chart.locator('.vbars-readout').getByText(day, { exact: false }).waitFor();
      await chart.locator('.vbars-readout').getByText('2 Aufgaben', { exact: false }).waitFor();
      await chart.getByRole('button', { name: 'Tabelle' }).click();
      await chart.getByRole('columnheader', { name: 'Tag', exact: true }).waitFor();
      await chart.getByRole('cell', { name: day, exact: true }).waitFor();
      const bars = p.locator('.chart-vertical');
      await bars.getByRole('listitem', { name: /2 Aufgaben/ }).waitFor();
      await bars.getByRole('button', { name: 'Tabelle' }).click();
      await bars.getByRole('columnheader', { name: 'Anzahl', exact: true }).waitFor();
      await bars.getByRole('cell', { name: '2 Aufgaben', exact: true }).waitFor();
    } finally { await isolated.close(); }
  });

  await check('German engine practice displays localized guidance and feedback', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const sources = await ok('GET', '/api/tactics/sources');
    const fen = '6k1/5ppp/8/8/8/8/P7/6K1 w - - 0 1';
    const name = { el: 'Δοκιμή', en: 'Practice fixture' };
    const fixture = { key: 'practice-fixture', kind: 'collection', group: 'fixture', section: 'tactics', cat: 'combos', name, about: name, solution: 'none', mode: 'practice', count: 1, state: 'imported', job: null };
    const puzzle = { id: 'practice-fixture-1', source: fixture.key, sourceName: name, fen, moves: [], pre: false, color: 'white', solverMoves: 0, rating: 1500, rd: null, popularity: null, plays: null, approximate: false, themes: [], opening: null, gameUrl: null, ply: null, mate: false, kind: 'practice', goal: { kind: 'play', result: 'win' }, meta: null };
    await p.addInitScript(() => {
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        addEventListener(type, listener, options) {
          if (type !== 'message' || typeof listener !== 'function') return super.addEventListener(type, listener, options);
          return super.addEventListener(type, (event) => {
            try { if (JSON.parse(event.data).type === 'settings') return; } catch {}
            listener.call(this, event);
          }, options);
        }
      };
    });
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', ui: { ...settings.ui, improvePage: 'tactics' } } }) : route.continue());
    await p.route('**/api/tactics/sources', (route) => route.fulfill({ json: { ...sources, sources: [fixture] } }));
    await p.route('**/api/tactics/collection/practice-fixture?*', (route) => route.fulfill({ json: { key: fixture.key, name, about: name, section: 'tactics', mode: 'practice', solution: 'none', parts: [{ name: '', n: 1 }], file: '', total: 1, offset: 0, progress: { tried: 0, solved: 0 }, items: [{ index: 0, id: puzzle.id, seq: 1, title: 'Fixture', rating: 1500, status: null }] } }));
    await p.route('**/api/tactics/collection/practice-fixture/at?*', (route) => route.fulfill({ json: { total: 1, index: 0, puzzle } }));
    await p.route('**/api/tactics/engine', (route) => {
      const start = route.request().postDataJSON().fen === fen;
      return route.fulfill({ json: { engine: true, lines: [{ cp: start ? 300 : 0, mate: null, depth: 12, uci: start ? ['a2a3'] : ['g7g6'], san: start ? ['a3'] : ['g6'] }] } });
    });
    await p.route('**/api/tactics/attempt', (route) => route.fulfill({ json: { firstTry: true, attemptId: 1, median: null } }));
    try {
      await p.goto(base + '/');
      await p.locator('[data-guide="tab-tactics"]').click();
      await p.getByRole('button', { name: 'Sammlungen', exact: true }).click();
      await p.getByRole('button', { name: 'Der Reihe nach lösen' }).click();
      await p.getByText('Die Quelle enthält keine Lösung für diese Stellung.', { exact: false }).waitFor();
      await p.getByText(/Ziel: die Stellung gewinnen \(Bewertung \+3,0\)\. Zug 1 von 10/).waitFor();
      const hints = p.getByRole('list', { name: 'Hinweise' });
      await hints.getByRole('button', { name: /Anzeigen/ }).click();
      await hints.getByText('Der Bauer auf a2').waitFor();
      await hints.getByRole('button', { name: /Anzeigen/ }).click();
      await hints.getByText('Zieht nach a3').waitFor();
      const box = await p.locator('.tx-board svg.board').first().boundingBox();
      assert(box, 'practice board missing');
      for (const sq of ['a2', 'a3']) await p.mouse.click(box.x + ('abcdefgh'.indexOf(sq[0]) + 0.5) * box.width / 8, box.y + (8.5 - Number(sq[1])) * box.height / 8);
      await p.getByText('a3 verschlechtert die Stellung: +3,0 → 0,0. Versuche einen anderen Zug.').waitFor();
      await p.getByRole('button', { name: 'Warum war der Zug falsch?' }).click();
      const refutation = p.getByRole('region', { name: 'Widerlegung' });
      await refutation.getByText(/Nach 1\.a3 antwortet Schwarz mit/).waitFor();
      await refutation.getByText('1…g6', { exact: true }).waitFor();
      await refutation.getByText('Engine, Tiefe 12. Der rote Pfeil zeigt die Antwort.').waitFor();
    } finally { await isolated.close(); }
  });

  await check('German lesson solves the main line and opponent sub-variation', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const sources = await ok('GET', '/api/tactics/sources');
    const fen = FEN.start;
    const name = { el: 'Δοκιμή', en: 'Lesson fixture' };
    const fixture = { key: 'lesson-fixture', kind: 'collection', group: 'fixture', section: 'tactics', cat: 'combos', name, about: name, solution: 'lines', mode: 'solve', count: 1, state: 'imported', job: null };
    const solution = '1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *';
    const puzzle = { id: 'lesson-fixture-1', source: fixture.key, sourceName: name, fen, moves: ['e2e4', 'e7e5', 'g1f3'], pre: false, color: 'white', solverMoves: 2, rating: 1500, rd: null, popularity: null, plays: 1234, approximate: false, themes: [], opening: null, gameUrl: null, ply: null, mate: false, kind: 'solve', goal: null, meta: { lesson: true, goal: 'win', title: { el: 'Μάθημα', en: 'Lesson' }, solution, solutionEn: solution, book: 'Buch {year}', author: 'Autor {book}', year: 1901, page: 42, diagram: 3, annotations: 'Ruru' } };
    await p.addInitScript(() => {
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        addEventListener(type, listener, options) {
          if (type !== 'message' || typeof listener !== 'function') return super.addEventListener(type, listener, options);
          return super.addEventListener(type, (event) => {
            try { if (JSON.parse(event.data).type === 'settings') return; } catch {}
            listener.call(this, event);
          }, options);
        }
      };
    });
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', ui: { ...settings.ui, improvePage: 'tactics' } } }) : route.continue());
    await p.route('**/api/tactics/sources', (route) => route.fulfill({ json: { ...sources, sources: [fixture] } }));
    await p.route('**/api/tactics/collection/lesson-fixture?*', (route) => route.fulfill({ json: { key: fixture.key, name, about: name, section: 'tactics', mode: 'solve', solution: 'lines', parts: [{ name: '', n: 1 }], file: '', total: 1, offset: 0, progress: { tried: 0, solved: 0 }, items: [{ index: 0, id: puzzle.id, seq: 1, title: 'Fixture', rating: 1500, status: null }] } }));
    await p.route('**/api/tactics/collection/lesson-fixture/at?*', (route) => route.fulfill({ json: { total: 1, index: 0, puzzle } }));
    await p.route('**/api/tactics/attempt', (route) => route.fulfill({ json: { firstTry: true, attemptId: 1, median: null, card: { deck: 1, due: Date.now() + 5 * 60_000, scheduledDays: 0 } } }));
    try {
      await p.goto(base + '/');
      await p.locator('[data-guide="tab-tactics"]').click();
      await p.getByRole('button', { name: 'Sammlungen', exact: true }).click();
      await p.getByRole('button', { name: 'Der Reihe nach lösen' }).click();
      await p.getByText('Ziel: Weiß gewinnt.').waitFor();
      const board = p.locator('.tx-board svg.board').first();
      const play = async (from, to) => {
        const box = await board.boundingBox(); assert(box, 'lesson board missing');
        for (const sq of [from, to]) await p.mouse.click(box.x + ('abcdefgh'.indexOf(sq[0]) + 0.5) * box.width / 8, box.y + (8.5 - Number(sq[1])) * box.height / 8);
      };
      await play('e2', 'e4');
      await p.waitForFunction(() => document.querySelector('.tx-board svg.board')?.getAttribute('aria-label')?.includes('rnbqkbnr/pppp1ppp/8/4p3/4P3'));
      await play('g1', 'f3');
      await p.getByText('Nebenvariante 1 von 1 der Lösung').waitFor();
      await p.getByText('Richtig! Zurück zur Lösung: Was geschieht, wenn Schwarz 1…c5 spielt?').waitFor();
      await p.getByText('Schwarz spielte 1…c5 statt der Hauptvariante. Finde die Fortsetzung.').waitFor();
      await play('g1', 'f3');
      await p.getByText('Richtig! Beim ersten Versuch gelöst').waitFor();
      await p.getByText('Nächste Wiederholung in 5 Minuten.', { exact: true }).waitFor();
      await p.getByText(/1\.234 Lösungsversuche$/).waitFor();
      await p.getByText('Stellung: Autor {book}, „Buch {year}“ (1901), S. 42, Diagramm 3. Erläuterungen: Ruru.', { exact: true }).waitFor();
      await p.getByText('Einschließlich der Nebenvariante der Lösung.').waitFor();
    } finally { await isolated.close(); }
  });

  await check('German tournament country search and source licence text', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const raw = ['GR', 'DE', 'US'].map((country) => ({
      id: `language-test-${country}`, title: `Fixture ${country}`, is_tournament_announcement: true,
      eligibility: { open_to_public: true, registration_deadline: '2098-12-01', max_participants: 128 }, location: { country_code: country },
      dates: { start_date: '2099-01-01', rounds: 9, max_rounds_per_day: 2 }, links: { official_source_url: 'https://example.invalid/event' },
    }));
    raw.push({ ...raw[0], id: 'ongoing-fixture', title: 'Ongoing fixture', dates: { start_date: '2000-01-01', end_date: '2099-12-31', rounds: 9, max_rounds_per_day: 2 } });
    raw.push({ ...raw[0], id: 'closed-fixture', title: 'Closed fixture', eligibility: { ...raw[0].eligibility, open_to_public: false } });
    const tournaments = parseOtbCatalog(raw).tournaments;
    await p.addInitScript(() => {
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        addEventListener(type, listener, options) {
          if (type !== 'message' || typeof listener !== 'function') return super.addEventListener(type, listener, options);
          return super.addEventListener(type, (event) => {
            try { if (JSON.parse(event.data).type === 'settings') return; } catch {}
            listener.call(this, event);
          }, options);
        }
      };
    });
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', ui: { ...settings.ui, improvePage: 'tactics', guide: { off: true } } } }) : route.continue());
    await p.route('**/api/otb/tournaments**', (route) => route.fulfill({ json: { tournaments, source: 'local', sourceLabel: 'fixture', stale: false, error: null, skippedInvalid: 0 } }));
    let scoutRequests = 0;
    await p.route('**/api/otb/scout-xlsx', (route) => {
      scoutRequests++;
      if (route.request().postDataJSON().fileName === 'broken.xlsx') return route.continue();
      return route.fulfill({ json: { fileName: 'fixture.xlsx', warnings: ['Δεν βρέθηκαν γραμμές παικτών κάτω από την επικεφαλίδα.', 'Source note {literal}'], players: [{ rank: 1, title: 'GM', name: 'Spieler {count}', fideId: '123', rating: 2500, fed: 'GER' }], stats: { totalPlayers: 1, ratedPlayers: 1, avgElo: 2500, top10AvgElo: 2500, federations: 1, titles: { GM: 1, IM: 0, FM: 0, WGM: 0, WIM: 0, CM: 0, WFM: 0, WCM: 0 } } } });
    });
    try {
      await p.goto(base + '/');
      await p.locator('[data-guide="tab-otb"]').click();
      await p.locator('.otb-card').filter({ hasText: 'Fixture GR' }).waitFor();
      await p.getByRole('button', { name: 'Laufende Turniere ausgeblendet: 1' }).waitFor();
      await p.getByRole('button', { name: 'Geschlossene oder beschränkte Turniere ausgeblendet: 1' }).waitFor();
      await p.locator('.otb-card').filter({ hasText: 'Fixture GR' }).click();
      await p.getByText('Wichtiger Hinweis:', { exact: true }).waitFor();
      await p.getByText('Turnierdaten werden automatisch ausgelesen', { exact: false }).waitFor();
      const scout = p.locator('.otb-scout').first();
      const fileInput = scout.locator('input[type=file]');
      await fileInput.setInputFiles({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('not an xlsx') });
      await scout.getByText('Wähle eine von Chess-Results exportierte Excel-Datei (.xlsx).', { exact: true }).waitFor();
      assert(scoutRequests === 0, 'invalid file reached the server');
      await fileInput.setInputFiles({ name: 'broken.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('not a zip') });
      await scout.getByText('Ungültige .xlsx-Datei: Es wurde keine gültige ZIP-Struktur gefunden.', { exact: true }).waitFor();
      assert(scoutRequests === 1, 'real invalid XLSX request was not sent');
      await fileInput.setInputFiles({ name: 'fixture.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('mock') });
      await scout.getByText('Elo-Durchschnitt', { exact: true }).waitFor();
      await scout.getByText('Unter der Kopfzeile wurden keine Spielerzeilen gefunden. · Source note {literal}', { exact: true }).waitFor();
      await scout.getByRole('button', { name: 'Vorbereitung' }).waitFor();
      assert(await scout.getByRole('button', { name: 'Vorbereitung' }).getAttribute('title') === 'Vorbereitung gegen Spieler {count}', 'scout name tooltip or literal placeholder changed');
      assert(scoutRequests === 2, 'scout fixture request missing');
      await p.getByText('9 Runden · höchstens 2/Tag', { exact: true }).waitFor();
      await p.getByText('Höchstzahl: 128', { exact: false }).waitFor();
      const registrationDate = await p.evaluate(() => new Date(Date.UTC(2098, 11, 1)).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
      await p.getByText(`Anmeldung bis ${registrationDate}`, { exact: true }).waitFor();
      await p.locator('.otb-region-btn').click();
      const countries = p.getByRole('dialog', { name: 'Länder / Regionen' });
      const countryRows = await countries.locator('.otb-region-row').allTextContents();
      const germanIndex = countryRows.findIndex((row) => row.includes('Deutschland'));
      const greekIndex = countryRows.findIndex((row) => row.includes('Griechenland'));
      assert(germanIndex >= 0 && greekIndex > germanIndex, 'German country ordering is incorrect');
      await countries.getByRole('textbox', { name: 'Land suchen' }).fill('Griechenland');
      await countries.locator('.otb-region-row').filter({ hasText: 'Griechenland' }).waitFor();
      assert(await countries.locator('.otb-region-row').count() === 1, 'localized country search matched the wrong rows');
      await p.locator('[data-guide="tab-tactics"]').click();
      await p.getByRole('button', { name: 'Aufgabenquellen' }).click();
      await p.getByText('GPL-3.0 (Lucas Chess R2; die Autoren der Sammlungen stehen im Namen)', { exact: false }).first().waitFor();
    } finally { await isolated.close(); }
  });

  await check('German training sources translate dynamic counts and preserve error details', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const sources = await ok('GET', '/api/tactics/sources');
    const job = { id: 'fixture-import', source: 'lichess', title: 'Lichess', status: 'running', phase: 'import', done: 42, total: 100, bytes: 0, totalBytes: 0, imported: 42, filtered: 3, rejected: 2, started: Date.now() };
    const failure = { ...job, id: 'fixture-error', source: 'fixture', title: 'Quelle {count}', status: 'error', error: 'Detail {title}', finished: Date.now() };
    const data = { ...sources, jobs: [job, { ...job, source: 'extras', id: 'batch', status: 'done', report: { sources: { skippedSource: { error: 'Detail {batch}' }, successful: { imported: 7 } } } }, failure], sources: sources.sources.map((s) => s.key === 'lichess' ? { ...s, count: 77, job } : s) };
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'de', ui: { ...settings.ui, improvePage: 'tactics', guide: { off: true } } } }) : route.continue());
    await p.route('**/api/tactics/sources', (route) => route.fulfill({ json: data }));
    try {
      await p.goto(base + '/');
      await p.locator('[data-guide="tab-tactics"]').click();
      await p.getByRole('button', { name: 'Aufgabenquellen' }).click();
      await p.getByText('Import: 42 Aufgaben', { exact: true }).waitFor();
      await p.getByText('42 importiert · 3 außerhalb des Qualitätsfilters · 2 ungültig', { exact: true }).waitFor();
      await p.getByText('„Quelle {count}“: Detail {title}', { exact: true }).waitFor();
      await p.getByText('„skippedSource“: Detail {batch}', { exact: true }).waitFor();
      await p.getByText('Zusätzliche Taktiksammlungen', { exact: true }).waitFor();
      await p.locator('.tx-col-t').filter({ hasText: 'Taktik von Uwe Auerswald' }).waitFor();
      await p.getByText('Kombinationen aus Meisterpartien zu Hinlenkung', { exact: false }).first().waitFor();
      await p.getByText('In der Datenbank: 77 Aufgaben aus echten Partien', { exact: false }).waitFor();
      await p.getByRole('button', { name: 'Aufgabenquellen' }).click();
      await p.getByRole('button', { name: 'Themen und Schwierigkeit', exact: true }).click();
      const find = p.locator('input[name="tx-theme-search"]');
      for (const word of ['Fesselung', 'Pin', 'Κάρφωμα']) {
        await find.fill(word);
        const pin = p.locator('.tx-theme').filter({ hasText: 'Fesselung' }).first();
        await pin.waitFor();
        assert((await pin.getAttribute('title')).includes('gefesselte Figur'), 'missing German explanation');
      }
    } finally { await isolated.close(); }
  });

  await check('French OTB scout displays the real local XLSX error', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p = await isolated.newPage(); p.setDefaultTimeout(7000);
    const settings = await ok('GET', '/api/settings');
    const tournaments = parseOtbCatalog([{ id: 'fr-fixture', title: 'French fixture', is_tournament_announcement: true, eligibility: { open_to_public: true }, location: { country_code: 'FR' }, dates: { start_date: '2099-01-01' } }]).tournaments;
    await p.addInitScript(() => {
      const Original = window.WebSocket;
      window.WebSocket = class extends Original {
        addEventListener(type, listener, options) {
          if (type !== 'message' || typeof listener !== 'function') return super.addEventListener(type, listener, options);
          return super.addEventListener(type, (event) => {
            try { if (JSON.parse(event.data).type === 'settings') return; } catch {}
            listener.call(this, event);
          }, options);
        }
      };
    });
    await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: { ...settings, language: 'fr', ui: { ...settings.ui, guide: { off: true } } } }) : route.continue());
    await p.route('**/api/otb/tournaments**', (route) => route.fulfill({ json: { tournaments, source: 'local', sourceLabel: 'fixture', stale: false, error: null, skippedInvalid: 0 } }));
    try {
      await p.goto(base + '/');
      await p.locator('[data-guide="tab-otb"]').click();
      await p.locator('.otb-card').filter({ hasText: 'French fixture' }).waitFor();
      const scout = p.locator('.otb-scout').first();
      await scout.locator('input[type=file]').setInputFiles({ name: 'broken.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('not a zip') });
      await scout.getByText('Fichier .xlsx invalide : aucune structure ZIP valide n’a été trouvée.', { exact: true }).waitFor();
    } finally { await isolated.close(); }
  });

  await check('Guide retains Greek text and shows updated German hints', async () => {
    const settings = await ok('GET', '/api/settings');
    const seen = ['openings', 'puzzles', 'tactics', 'endgame', 'strategy', 'bots', 'watch', 'prep', 'otb', 'books', 'board'];
    for (const language of ['el', 'de']) {
      const isolated = await browser.newContext({ viewport: { width: 1100, height: 700 } });
      const p = await isolated.newPage(); p.setDefaultTimeout(7000);
      const mocked = { ...settings, language, ui: { ...settings.ui, guide: { off: false, seen } } };
      await p.route('**/api/settings', (route) => route.request().method() === 'GET' ? route.fulfill({ json: mocked }) : route.continue());
      await p.route('**/api/settings/ui', (route) => route.fulfill({ json: mocked }));
      try {
        await p.goto(base + '/');
        const welcome = p.locator('.guide-pop');
        await welcome.getByText(language === 'el' ? /Ξεκίνα από εδώ/ : /Hier beginnst du/).waitFor();
        await welcome.getByText(/Scid[- ]4/).waitFor();
        const box = await welcome.boundingBox();
        assert(box && box.y >= 0 && box.y + box.height <= 700, 'welcome guide is outside the viewport');
        await welcome.locator('.guide-x').click();
        await p.locator('[data-guide="tab-tactics"]').click();
        const improve = p.locator('.guide-pop');
        await improve.getByText(language === 'el' ? /Τακτικά για να ακονίσεις/ : /Taktik schärft deinen Blick/).waitFor();
        await improve.getByText(language === 'el' ? /Στα Ανοίγματα προπονείς/ : /Unter Eröffnungen trainierst/).waitFor();
        await improve.locator('.guide-x').click();
        await p.locator('[data-guide="tab-friend"]').click();
        const friend = p.locator('.guide-pop');
        await friend.getByText(language === 'el' ? /Υποστηρίζονται προ-κίνηση/ : /Vorzüge, Rücknahmeanfragen/).waitFor();
        await friend.locator('.guide-x').click();
        await p.locator('[data-guide="tab-share"]').click();
        const share = p.locator('.guide-pop');
        await share.getByText(language === 'el' ? /Υποστηρίζονται πολλές κάμερες/ : /Mehrere Kameras, eine Warteliste/).waitFor();
      } finally { await isolated.close(); }
    }
  });

  await check('My Games unlink requires confirmation and keeps the database file', async () => {
    const library = await ok('GET', '/api/library');
    const entry = library.databases.find((db) => db.kind === 'mygames');
    assert(entry, 'temporary My Games database is missing');
    await ok('POST', `/api/db/${entry.id}/games`, { pgn: '[White "Test"]\n[Black "Opponent"]\n\n1. e4 e5 *' });
    const p = await context.newPage(); p.setDefaultTimeout(7000);
    try {
      await p.goto(base + '/');
      const card = p.locator('.db-card.mygames').first();
      await card.waitFor();
      await card.getByRole('button', { name: 'Περισσότερα' }).click();
      p.once('dialog', (d) => d.dismiss());
      await p.locator('.context-menu').getByRole('button', { name: 'Αφαίρεση από τη λίστα' }).click();
      await card.waitFor();
      assert(fs.existsSync(entry.file), 'cancelling removed the database file');
      await card.getByRole('button', { name: 'Περισσότερα' }).click();
      p.once('dialog', (d) => d.accept());
      await p.locator('.context-menu').getByRole('button', { name: 'Αφαίρεση από τη λίστα' }).click();
      await p.getByRole('button', { name: /Σύνδεση λογαριασμών για επαναφορά/ }).waitFor();
      const settings = await ok('GET', '/api/settings');
      assert(settings.myGamesDismissed === true && settings.myGames === null, 'sync was not disabled');
      assert(fs.existsSync(entry.file), 'unlink removed the database file');
      const list = await ok('GET', '/api/library');
      assert(!list.databases.some((db) => db.id === entry.id), 'database remains listed');
    } finally { await p.close(); }
  });

  if (process.env.RURU_REAL_ENGINE) await check('Real engine produces a German Ruru mate explanation', async () => {
    const enginePath = fs.realpathSync(process.env.RURU_REAL_ENGINE);
    assert(path.isAbsolute(enginePath) && fs.existsSync(enginePath), 'engine fixture not found');
    const savedSettings = await ok('GET', '/api/settings');
    let engine = savedSettings.engines.find((e) => { try { return fs.realpathSync(e.path) === enginePath; } catch { return false; } });
    if (!engine) engine = (await ok('POST', '/api/engines', { path: enginePath })).engine;
    const startFen = '6k1/5ppp/8/n7/8/8/8/R5K1 b - - 0 1';
    const p = await context.newPage(); p.setDefaultTimeout(45000);
    try {
      await ok('PUT', '/api/settings', { language: 'de', defaultEngine: engine.id });
      await ok('POST', `/api/db/${dbId}/games`, { pgn: `[Event "Real engine fixture"]\n[White "Engine Test"]\n[Black "Opponent Test"]\n[Result "*"]\n[SetUp "1"]\n[FEN "${startFen}"]\n\n1... Nc4 *` });
      await p.goto(base + '/');
      await p.locator('.db-card').filter({ hasText: DB_NAME }).dblclick();
      await p.locator('section.window.active .gl-row').filter({ hasText: 'Engine Test' }).dblclick();
      const activeWindow = p.locator('section.window.active');
      await activeWindow.getByRole('button', { name: 'Vollständige Analyse', exact: true }).click();
      const panel = activeWindow.locator('.review-panel');
      await panel.getByRole('button', { name: 'Start', exact: true }).click();
      await panel.getByRole('tab', { name: 'Coach' }).waitFor({ timeout: 15000 }).catch(async (err) => {
        console.error('Real analysis panel:', await panel.innerText().catch(() => 'unavailable'));
        console.error('Real analysis server:', serverLog.slice(-1600));
        throw err;
      });
      const summary = activeWindow.getByRole('dialog', { name: 'Ruru über die Partie' });
      await summary.waitFor();
      const summaryText = await summary.locator('.rc-text').innerText();
      assert(summaryText.includes('Die Partie entschied sich bei 1... Nc4') && summaryText.includes('erlaubt Matt in 1'), `real summary was not translated: ${summaryText}`);
      await summary.getByRole('button', { name: 'Details anzeigen' }).click();
      await panel.getByRole('tab', { name: 'Coach' }).click();
      await activeWindow.locator('.notation .san').first().click();
      await panel.locator('.rv-coach-text').getByText(/Erlaubt Matt in 1/).waitFor();
      const text = await panel.locator('.rv-coach-text').innerText();
      assert(!text.includes('Allows mate'), `coach was not translated: ${text}`);
    } finally {
      await p.close();
      await ok('PUT', '/api/settings', { language: savedSettings.language, defaultEngine: savedSettings.defaultEngine });
    }
  });

  await check('Κανένα σφάλμα στην κονσόλα, στη σελίδα ή στον server', async () => {
    const serverErrors = serverErr
      .split(/\r?\n/)
      .filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l));
    const all = [...errors, ...serverErrors.map((l) => `server: ${l}`)];
    assert(!all.length, all.slice(0, 10).join('\n'));
  });
}

async function stop() {
  await browser?.close().catch(() => {});
  if (server && server.exitCode === null) {
    server.kill();
    for (let i = 0; i < 50 && server.exitCode === null; i++) await sleep(100);
  }
  for (let i = 0; i < 20; i++) {
    try {
      fs.rmSync(home, { recursive: true, force: true });
      return;
    } catch {
      await sleep(250); // τα αρχεία της βάσης κλείνουν λίγο μετά τον server
    }
  }
  console.log(`  (ο προσωρινός φάκελος δεν σβήστηκε: ${home})`);
}

const started = Date.now();
try {
  await main();
} catch (e) {
  results.push({ name: 'εκκίνηση', ok: false });
  console.log(`  ✗ ${e.message}`);
} finally {
  await stop();
}
const failed = results.filter((r) => !r.ok).length;
const secs = ((Date.now() - started) / 1000).toFixed(1);
console.log(failed ? `\n${failed} από ${results.length} έλεγχοι απέτυχαν (${secs} δευτ.)` : `\nΌλοι οι έλεγχοι πέρασαν (${results.length}, ${secs} δευτ.)`);
process.exit(failed ? 1 : 0);
