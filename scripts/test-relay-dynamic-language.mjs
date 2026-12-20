// Local-only language test with two real guest-page connections.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const base = process.env.RURU_RELAY_TEST_URL ?? 'http://127.0.0.1:18787';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('test relay must be localhost');
const res = await fetch(`${base}/api/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Anna {count}', color: 'white' }) });
assert.equal(res.status, 200);
const { id, token } = await res.json();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const host = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const guest = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  for (const p of [host, guest]) p.setDefaultTimeout(7000);
  await host.addInitScript(({ id, token }) => { localStorage.setItem(`kb.online.${id}`, token); localStorage.setItem('kb.online.lang', 'en'); }, { id, token });
  await guest.addInitScript(() => localStorage.setItem('kb.online.lang', 'de'));
  await host.goto(`${base}/g/${id}`); await guest.goto(`${base}/g/${id}`);
  await guest.getByRole('textbox', { name: 'Dein Name' }).fill('Gast');
  await guest.getByRole('button', { name: 'Der Partie beitreten' }).click();
  await guest.getByText('Anna {count} ist am Zug', { exact: true }).waitFor();
  assert.match(await guest.locator('svg.board').getAttribute('aria-label'), /^Brett: .*\//);
  assert.match(await host.locator('svg.board').getAttribute('aria-label'), /^Board: .*\//);
  const box = await host.locator('svg.board').boundingBox(); assert(box);
  for (const sq of ['e2', 'e4']) await host.mouse.click(box.x + ('abcdefgh'.indexOf(sq[0]) + 0.5) * box.width / 8, box.y + (8.5 - Number(sq[1])) * box.height / 8);
  await host.getByRole('button', { name: 'Takeback', exact: true }).click();
  await guest.getByText('Anna {count} bittet darum, den Zug zurückzunehmen.', { exact: true }).waitFor();
  await guest.getByRole('button', { name: 'Annehmen', exact: true }).click();
  await guest.getByText('Anna {count} ist am Zug', { exact: true }).waitFor();
  await guest.getByRole('combobox', { name: 'Sprache' }).selectOption('el');
  await guest.getByText('Σειρά του αντιπάλου: Anna {count}', { exact: true }).waitFor();
  assert.match(await guest.locator('svg.board').getAttribute('aria-label'), /^Σκακιέρα: .*\//);
  console.log('German and Greek dynamic online text passed with two local players.');
} finally { await browser.close(); }
