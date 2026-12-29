// Shared by the browser tests: a small website, real Chrome in a throwaway profile, and the panel.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { launch } from '../../tools/chrome.mjs';

export const root = path.resolve(import.meta.dirname, '../..');

const arabic = 'هذا عنوان طويل جدًا باللغة العربية لاختبار ظهور النص بالكامل داخل اللوحة دون أن يخرج عن حدودها';
const html = (title) => `<!doctype html><html lang="en"><head><title>${title}</title><link rel="stylesheet" href="/s.css"></head><body>
<h1 id="title">${title}</h1><p class="lead">First line</p><p class="lead">Second line</p>
<div class="card css-1a2b3c"><a class="btn" href="/other">Go elsewhere</a></div><h2 dir="rtl">${arabic}</h2></body></html>`;
const css = '#title { color: rgb(0, 0, 255) !important; font-size: 30px } .lead { margin: 4px } body { font-family: sans-serif; padding: 20px }';
const server = http.createServer((req, res) => {
  const isCss = req.url === '/s.css';
  // The strictest policy a site is likely to have.
  res.writeHead(200, { 'Content-Type': isCss ? 'text/css' : 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'self'" });
  res.end(isCss ? css : html(req.url === '/other' ? 'Other page' : 'Home page'));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
export const base = `http://127.0.0.1:${server.address().port}`;

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, what) {
  for (let i = 0; i < 60; i++) { if (await fn().catch(() => false)) return; await wait(50); }
  assert.fail(`Timed out waiting for: ${what}`);
}

export async function start(dir) {
  const browser = await launch({ enableExtensions: [dir] });
  const worker = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'))).worker();
  const id = new URL(worker.url()).host;
  const page = await browser.newPage();
  await page.goto(base);
  return { browser, worker, id, page };
}
// The panel page in a tab of its own, pointed at the page under test.
export async function openPanel({ browser, worker, id, page }) {
  await page.bringToFront();
  const tab = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'http://127.0.0.1/*' }))[0].id);
  const panel = await browser.newPage();
  panel.problems = [];
  panel.on('pageerror', (e) => panel.problems.push(e.message));
  panel.on('console', (m) => { if (m.type() === 'error') panel.problems.push(m.text()); });
  await panel.setViewport({ width: 360, height: 900 });
  await panel.goto(`chrome-extension://${id}/panel/panel.html?tab=${tab}`);
  await panel.waitForSelector('#app:not([hidden])');
  return panel;
}
export const style = (page, sel, prop) => page.$eval(sel, (el, p) => getComputedStyle(el).getPropertyValue(p), prop);
export async function pick(page, panel, sel) {
  await panel.bringToFront();
  await panel.click('#pick');
  await page.bringToFront();
  await page.click(sel);
  await panel.bringToFront();
  await panel.waitForSelector('#editor:not([hidden])');
}
export async function type(panel, sel, text) {
  await panel.$eval(sel, (el) => { el.closest('details').open = true; el.scrollIntoView({ block: 'center' }); });
  await wait(300);
  await panel.click(sel, { count: 3 });
  await panel.keyboard.type(text);
}
export const stop = () => { server.close(); server.closeAllConnections(); };
