import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { root, base, wait, until, start, style, stop } from './helpers.mjs';

test('the real extension opens from its toolbar icon and edits with no site access granted', async (t) => {
  const s = await start(path.join(root, 'extension'));
  t.after(() => s.browser.close());
  assert.equal(s.id, 'jkfckhfplkfphlobagdopgfdnoejfhnc');
  const extension = (await s.browser.extensions()).get(s.id);
  await s.page.bringToFront();
  await s.page.triggerExtensionAction(extension);
  const target = await s.browser.waitForTarget((x) => x.url().includes('/panel/panel.html?tab='), { timeout: 8000 });
  const panel = await target.asPage();
  await panel.waitForSelector('#app:not([hidden])');
  await panel.evaluate(() => document.getElementById('pick').click());
  await s.page.click('#title');
  await panel.waitForSelector('#editor:not([hidden])');
  await panel.$eval('[data-prop="color"]', (e) => { e.value = 'red'; e.dispatchEvent(new Event('input')); });
  await until(async () => await style(s.page, '#title', 'color') === 'rgb(255, 0, 0)', 'edit from the side panel');
  await until(async () => await panel.$eval('#keep', (e) => !e.hidden), 'offer to keep edits');
  await wait(400);
  await s.page.reload();
  await until(async () => await style(s.page, '#title', 'color') === 'rgb(255, 0, 0)', 'edits after refresh with the panel open');
});

test.after(stop);
