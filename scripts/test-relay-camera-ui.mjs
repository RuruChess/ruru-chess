// Local-only WebRTC test: three fake cameras in isolated browser contexts.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const base = process.env.RURU_RELAY_TEST_URL ?? 'http://127.0.0.1:18787';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('test relay must be localhost');
const res = await fetch(`${base}/api/analysis/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Host', pgn: '[Event "Study"]\n\n1. e4 *', rules: false }) });
assert.equal(res.status, 200); const { id, token } = await res.json();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
try {
  const pages = [];
  for (const [name, host] of [['Host', true], ['Alice', false], ['Bob', false]]) {
    const context = await browser.newContext({ locale: 'en-US', permissions: ['camera', 'microphone'], viewport: { width: 1200, height: 900 } });
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    await page.addInitScript(({ id, token, host }) => { localStorage.setItem('kb.online.lang', 'en'); if (host) localStorage.setItem(`kb.share.${id}`, token); }, { id, token, host });
    await page.goto(`${base}/a/${id}`);
    if (!host) { await page.getByRole('textbox', { name: 'Your name' }).fill(name); await page.getByRole('button', { name: 'Join the analysis' }).click(); }
    await page.getByRole('button', { name: 'Join voice' }).click();
    await page.getByRole('button', { name: 'Turn camera on' }).click();
    pages.push(page);
  }
  for (const page of pages) {
    await page.waitForFunction(() => {
      const videos = [...document.querySelectorAll('.sv-grid video')];
      return videos.length === 3 && videos.every(v => v.srcObject && v.readyState >= 2 && v.videoWidth > 0);
    }, null, { timeout: 35000 });
  }
  const host = pages[0];
  await host.getByRole('button', { name: 'Pin: Alice' }).click();
  await host.locator('.sv-spotlight').getByLabel('Camera: Alice').waitFor();
  await pages[1].getByRole('button', { name: 'Raise hand' }).click();
  const badge = host.locator('.sv-spotlight .sv-hand');
  await badge.waitFor();
  await host.locator('.sm-hand-badge').getByText('#1').first().waitFor();
  await pages[1].getByRole('button', { name: 'Lower hand' }).click();
  await badge.waitFor({ state: 'detached' });
  await host.getByRole('button', { name: 'Unpin: Alice' }).click();
  console.log('Local shared analysis: three simulated cameras transmitted frames; pin/unpin passed.');
} finally { await browser.close(); }
