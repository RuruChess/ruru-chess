// Local-only shared-analysis UI test with separate host and guest browser sessions.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const base = process.env.RURU_RELAY_TEST_URL ?? 'http://127.0.0.1:18787';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('test relay must be localhost');
const response = await fetch(`${base}/api/analysis/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Host', pgn: '[Event "Study"]\n\n1. e4 *', rules: true }) });
assert.equal(response.status, 200); const { id, token } = await response.json();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const a = await browser.newContext({ locale: 'en-US', viewport: { width: 1200, height: 900 } });
  const b = await browser.newContext({ locale: 'en-US', viewport: { width: 1200, height: 900 } });
  const c = await browser.newContext({ locale: 'en-US', viewport: { width: 1200, height: 900 } });
  const host = await a.newPage(), guest = await b.newPage(), second = await c.newPage();
  const guestErrors = [];
  guest.on('pageerror', (error) => guestErrors.push(error.message));
  for (const p of [host, guest, second]) { p.setDefaultTimeout(7000); p.on('pageerror', e => console.error('Browser error:', e.message)); }
  await host.addInitScript(({ id, token }) => { localStorage.setItem(`kb.share.${id}`, token); localStorage.setItem('kb.online.lang', 'en'); }, { id, token });
  await guest.addInitScript(() => localStorage.setItem('kb.online.lang', 'en'));
  await guest.addInitScript(() => {
    const Original = window.WebSocket;
    window.WebSocket = class extends Original {
      constructor(...args) { super(...args); if (String(args[0]).includes('/wa/')) window.__shareTestSocket = this; }
    };
  });
  await second.addInitScript(() => localStorage.setItem('kb.online.lang', 'en'));
  await host.addInitScript(() => {
    window.__handSoundCount = 0; window.__soundLoads = 0;
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => typeof input === 'string' && input.startsWith('/sounds/') ? (window.__soundLoads++, Promise.resolve(new Response(new Uint8Array([0])))) : realFetch(input, init);
    class FakeAudio {
      state = 'running'; currentTime = 0; destination = {};
      decodeAudioData() { return Promise.resolve({}); }
      createGain() { return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; } }; }
      createBufferSource() { return { connect(target) { return target; }, start() { window.__handSoundCount++; } }; }
      createOscillator() { return { frequency: { value: 0 }, connect(target) { return target; }, start() {}, stop() {} }; }
    }
    window.AudioContext = FakeAudio;
  });
  await host.goto(`${base}/a/${id}`); await guest.goto(`${base}/a/${id}`);
  await guest.getByRole('textbox', { name: 'Your name' }).fill('Alice');
  await guest.getByRole('button', { name: 'Join the analysis' }).click();
  await guest.waitForFunction(() => window.__shareTestSocket?.readyState === WebSocket.OPEN);
  await guest.getByRole('button', { name: 'Raise hand' }).waitFor();
  await guest.evaluate(async () => {
    window.__shareTestSocket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ t: 'rules', rules: { editors: 42, silenced: null, cams: ['<bad>'], hideMoves: false } }) }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.deepEqual(guestErrors, [], 'malformed incoming rules crashed the guest');
  await guest.evaluate(() => window.__shareTestSocket.close(1000, 'test reconnect'));
  await guest.getByRole('button', { name: 'Raise hand' }).waitFor({ state: 'detached' });
  await guest.getByRole('button', { name: 'Raise hand' }).waitFor();
  assert.deepEqual(guestErrors, [], 'guest failed to reconnect after clearing stale capabilities');
  await guest.getByRole('button', { name: 'Owl Emotes' }).click();
  await guest.getByRole('option', { name: 'GG', exact: true }).click();
  await host.locator('.owl-bubble-text').getByText('GG', { exact: true }).waitFor();
  await guest.getByRole('button', { name: 'Raise hand' }).click();
  const row = host.getByLabel('Raised hands');
  await row.getByText('Alice', { exact: false }).waitFor();
  await host.waitForFunction(() => window.__handSoundCount === 1).catch(async (e) => { console.error('Sound state:', await host.evaluate(() => ({ count: window.__handSoundCount, loads: window.__soundLoads }))); throw e; });
  await row.getByRole('button', { name: 'Lower hand' }).click();
  await guest.getByRole('button', { name: 'Raise hand' }).waitFor();
  await second.goto(`${base}/a/${id}`);
  await second.getByRole('textbox', { name: 'Your name' }).fill('Bob');
  await second.getByRole('button', { name: 'Join the analysis' }).click();
  await host.getByRole('button', { name: 'Raise hand' }).click();
  await row.getByText('Host', { exact: false }).waitFor();
  assert.equal(await host.evaluate(() => window.__handSoundCount), 1, 'own raised hand played a notification');
  await guest.getByRole('button', { name: 'Raise hand' }).click();
  await second.getByRole('button', { name: 'Raise hand' }).click();
  await row.getByText('Bob', { exact: false }).waitFor();
  await row.getByText('Alice', { exact: false }).waitFor();
  await host.waitForFunction(() => window.__handSoundCount >= 2);
  assert.equal(await guest.getByRole('button', { name: 'Lower all' }).count(), 0, 'guest can lower all hands');
  await row.getByRole('button', { name: 'Lower all' }).click();
  await guest.getByRole('button', { name: 'Raise hand' }).waitFor();
  await second.getByRole('button', { name: 'Raise hand' }).waitFor();
  await host.getByRole('button', { name: 'Raise hand' }).waitFor();
  await host.getByRole('button', { name: 'Hide notation' }).click();
  await guest.getByText('The host has hidden the notation (board only).').waitFor();
  assert.equal(await guest.locator('.sa-notes .notation').count(), 0);
  await host.getByRole('button', { name: 'Show notation' }).click();
  await guest.locator('.sa-notes .notation').waitFor();
  console.log('Local shared analysis UI: notifications and host hand controls passed for three players.');
} finally { await browser.close(); }
