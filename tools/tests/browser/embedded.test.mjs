import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root, base, grantedCopy, wait, until, start, openPanel, style, stop } from './helpers.mjs';

const granted = grantedCopy('embedded', ['127.0.0.1', 'localhost']);
const frameAt = async (page, id) => (await page.$(id)).contentFrame();
const label = (panel) => panel.$eval('#what-label', (e) => e.textContent);
// A real click at the element's place on the screen, through whatever lies over it.
async function pickIn(page, panel, frame, sel, expected) {
  await panel.evaluate(() => document.getElementById('pick').click());
  await wait(250);
  await page.bringToFront();
  const box = await (await frame.$(sel)).boundingBox();
  await page.mouse.move(box.x + 6, box.y + 5);
  await page.mouse.move(box.x + 8, box.y + 6);
  await page.mouse.click(box.x + 8, box.y + 6);
  await until(async () => await label(panel) === expected, `${expected} picked`).catch(async (e) => { throw new Error(`${e.message}, got "${await label(panel)}", box ${JSON.stringify(box)}, picking ${await panel.$eval('#pick', (b) => b.textContent)}`); });
}
const setColor = (panel, color) => panel.$eval('[data-prop="color"]', (e, c) => { e.value = c; e.dispatchEvent(new Event('input')); }, color);

test('embedded pages the extension may reach', async (t) => {
  const s = await start(granted);
  t.after(() => s.browser.close());
  const { page } = s;
  await page.goto(`${base}/outer`);
  const panel = await openPanel(s);
  const other = await frameAt(page, '#other');

  await t.test('another site inside the page: pick, edit, undo', async () => {
    await pickIn(page, panel, other, '.btn', 'a.btn');
    assert.equal(new URL(other.url()).pathname, '/', 'the link was not followed');
    await pickIn(page, panel, other, '#title', 'h1#title');
    await setColor(panel, 'rgb(255, 0, 0)');
    await until(async () => await style(other, '#title', 'color') === 'rgb(255, 0, 0)', 'edit inside');
    assert.match(await panel.$eval('#site-pick', (e) => e.value), /^localhost/);
    await panel.evaluate(() => document.getElementById('undo').click());
    await until(async () => await style(other, '#title', 'color') === 'rgb(0, 0, 255)', 'undo inside');
    await panel.evaluate(() => document.getElementById('redo').click());
    await until(async () => await style(other, '#title', 'color') === 'rgb(255, 0, 0)', 'redo inside');
  });

  await t.test('back to the page itself, an own frame and an inline frame', async () => {
    await pickIn(page, panel, page.mainFrame(), '#outer', 'h1#outer');
    await setColor(panel, 'rgb(0, 128, 0)');
    await until(async () => await style(page, '#outer', 'color') === 'rgb(0, 128, 0)', 'edit outside');
    assert.equal(await style(other, '#title', 'color'), 'rgb(255, 0, 0)');
    await pickIn(page, panel, await frameAt(page, '#own'), '.lead', 'p.lead');
    await pickIn(page, panel, await frameAt(page, '#inline'), '#hello', 'p#hello');
    await setColor(panel, 'rgb(1, 2, 3)');
    await until(async () => await style(await frameAt(page, '#inline'), '#hello', 'color') === 'rgb(1, 2, 3)', 'inline edit');
  });

  await t.test('edits inside come back after a refresh with the panel closed', async () => {
    await wait(300);
    assert.deepEqual(panel.problems, []);
    await panel.close();
    await page.reload();
    await until(async () => await style(await frameAt(page, '#other'), '#title', 'color') === 'rgb(255, 0, 0)', 'inside');
    await until(async () => await style(page, '#outer', 'color') === 'rgb(0, 128, 0)', 'outside');
  });
});

test('an embedded site without access can be picked as a whole and offers to allow it', async (t) => {
  const s = await start(path.join(root, 'extension'));
  t.after(() => s.browser.close());
  await s.page.goto(`${base}/outer`);
  await s.page.bringToFront();
  await s.page.triggerExtensionAction((await s.browser.extensions()).get(s.id));
  const panel = await (await s.browser.waitForTarget((x) => x.url().includes('panel.html?tab='), { timeout: 8000 })).asPage();
  await panel.waitForSelector('#app:not([hidden])');
  await pickIn(s.page, panel, await frameAt(s.page, '#own'), '.lead', 'p.lead');
  await pickIn(s.page, panel, await frameAt(s.page, '#other'), '.btn', 'iframe#other');
  assert.match(await panel.$eval('#embedded', (e) => (e.hidden ? '' : e.textContent)), /comes from localhost/);
});

test.after(() => { stop(); fs.rmSync(granted, { recursive: true, force: true }); });
