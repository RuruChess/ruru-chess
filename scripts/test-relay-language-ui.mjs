// Local-only language switching test for the guest page.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const base = process.env.RURU_RELAY_TEST_URL ?? 'http://127.0.0.1:18787';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('test relay must be localhost');
const response = await fetch(`${base}/api/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Host', color: 'white' }) });
assert.equal(response.status, 200); const { id } = await response.json();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage(); page.setDefaultTimeout(7000);
  await page.goto(`${base}/g/${id}`);
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de');
  await page.getByRole('combobox', { name: 'Sprache' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('kb.online.lang')), 'de');
  await page.reload();
  await page.getByRole('combobox', { name: 'Sprache' }).waitFor();
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('el');
  await page.getByRole('combobox', { name: 'Γλώσσα' }).waitFor();
  await page.getByRole('button', { name: 'Μπες στην παρτίδα' }).waitFor();
  console.log('Local guest page: English, German and Greek switching and persistence passed.');
} finally { await browser.close(); }
