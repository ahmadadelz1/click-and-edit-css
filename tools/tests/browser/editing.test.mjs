import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root, grantedCopy, base, wait, until, start, openPanel, style, pick, type, stop } from './helpers.mjs';

const work = path.join(root, 'tools/shots');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

const granted = grantedCopy('editing', ['127.0.0.1']);

test('editing, saving and exporting', async (t) => {
  const s = await start(granted);
  t.after(() => s.browser.close());
  const { page } = s;
  const panel = await openPanel(s);

  await t.test('picking a link selects it without following it', async () => {
    await pick(page, panel, '.btn');
    assert.equal(page.url(), `${base}/`);
    assert.equal(await panel.$eval('#what-label', (e) => e.textContent), 'a.btn');
  });

  await t.test('an edit beats the site, even its !important, under a strict policy', async () => {
    await pick(page, panel, '#title');
    await type(panel, '[data-prop="color"]', '#ff0000');
    assert.equal(await panel.$eval('[data-prop="color"]', (e) => e.value), '#ff0000');
    await until(async () => await style(page, '#title', 'color') === 'rgb(255, 0, 0)', 'red title');
    await type(panel, '[data-prop="font-size"]', '44');
    await until(async () => await style(page, '#title', 'font-size') === '44px', '44px title');
  });

  await t.test('nonsense is flagged and not applied', async () => {
    await type(panel, '[data-prop="font-size"]', 'banana');
    assert.ok(await panel.$eval('[data-prop="font-size"]', (e) => e.classList.contains('invalid')));
    assert.equal(await style(page, '#title', 'font-size'), '44px');
  });

  await t.test('undo and redo', async () => {
    await panel.click('#undo');
    await until(async () => await style(page, '#title', 'font-size') === '30px', 'undo');
    await panel.click('#redo');
    await until(async () => await style(page, '#title', 'font-size') === '44px', 'redo');
  });

  await t.test('a border color alone still shows a border', async () => {
    await type(panel, '[data-prop="border-color"]', 'green');
    await until(async () => await style(page, '#title', 'border-top-width') === '1px', 'border');
    assert.equal(await style(page, '#title', 'border-top-style'), 'solid');
  });

  await t.test('similar elements, all four sides', async () => {
    await pick(page, panel, '.lead');
    await panel.select('#reach', 'p.lead');
    await panel.evaluate(() => document.querySelector('#editor .check input').click());
    await type(panel, '[data-prop="padding-top"]', '12');
    await until(async () => (await page.$$eval('.lead', (els) => els.map((e) => getComputedStyle(e).padding))).join() === '12px,12px', 'both paragraphs');
    await panel.screenshot({ path: path.join(work, 'style.png') });
  });

  await t.test('edits come back after a refresh, and page edits stay on their page', async () => {
    await wait(300);
    await page.reload();
    await until(async () => await style(page, '#title', 'font-size') === '44px', 'edits after refresh');
    await page.goto(`${base}/other`);
    await wait(300);
    assert.equal(await style(page, '#title', 'font-size'), '30px');
  });

  await t.test('whole-site edits reach other pages, also with the panel closed', async () => {
    await until(async () => await panel.$eval('#site', (e) => e.title.endsWith('/other')), 'panel follows');
    await panel.click('.segments label:nth-child(2)');
    await pick(page, panel, '#title');
    await type(panel, '[data-prop="letter-spacing"]', '3');
    await wait(400);
    await panel.goto('about:blank');
    await page.goto(base);
    await until(async () => await style(page, '#title', 'letter-spacing') === '3px', 'site edit');
    await page.goto(`${base}/other`);
    await until(async () => await style(page, '#title', 'letter-spacing') === '3px', 'site edit elsewhere');
  });

  await t.test('own CSS, export, switch, remove and restore', async () => {
    await page.goto(base);
    const p = await openPanel(s);
    await p.click('#tab-code');
    await p.type('#custom', 'h2 { color: rgb(1, 2, 3) }');
    await until(async () => await style(page, 'h2', 'color') === 'rgb(1, 2, 3)', 'own CSS');
    const out = await p.$eval('#output', (e) => e.textContent);
    assert.match(out, /p\.lead \{\n {2}padding-bottom: 12px !important;/);
    await p.screenshot({ path: path.join(work, 'css.png') });
    await p.click('.switch');
    await until(async () => await style(page, '#title', 'color') === 'rgb(0, 0, 255)', 'edits off');
    await p.click('.switch');
    await until(async () => await style(page, '#title', 'color') === 'rgb(255, 0, 0)', 'edits on');
    await wait(400);

    const backup = await p.evaluate(async () => CceModel.makeBackup(CceModel.docsIn(await chrome.storage.local.get(null))));
    fs.writeFileSync(path.join(work, 'backup.json'), backup);
    await p.click('#tab-changes');
    await wait(300);
    await p.screenshot({ path: path.join(work, 'changes.png') });
    await p.click('#clear');
    await until(async () => await style(page, '#title', 'color') === 'rgb(0, 0, 255)', 'all removed');
    await wait(350); // it slides in
    await p.click('#toast button');
    await until(async () => await style(page, '#title', 'color') === 'rgb(255, 0, 0)', 'removal undone');
    await until(async () => p.$eval('#toast', (e) => !e.classList.contains('on')), 'message gone');
    await wait(350);
    await p.click('#clear');
    await wait(400);
    await p.click('#tab-backup');
    await (await p.$('#import-file')).uploadFile(path.join(work, 'backup.json'));
    await p.waitForSelector('#ask[open]');
    await p.click('#ask-yes');
    await until(async () => await style(page, '#title', 'color') === 'rgb(255, 0, 0)', 'restored');
    await wait(300);
    await p.screenshot({ path: path.join(work, 'backup.png') });
    assert.deepEqual(p.problems, []);
  });

  await t.test('long Arabic text stays inside the panel', async () => {
    const p = await openPanel(s);
    await pick(page, p, 'h2');
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await wait(300);
    await p.screenshot({ path: path.join(work, 'arabic-dark.png') });
    assert.deepEqual(p.problems, []);
  });
});

test.after(() => { stop(); fs.rmSync(granted, { recursive: true, force: true }); });

test('page structure selects parents and children, and the CSS carries comments', async (t) => {
  const s = await start(grantedCopy('structure', ['127.0.0.1']));
  t.after(() => s.browser.close());
  const panel = await openPanel(s);
  await pick(s.page, panel, '.btn');
  const current = () => panel.$eval('#tree .current', (e) => e.textContent);
  await until(async () => /^Link/.test(await current()), 'the picked link in the tree');
  await panel.click('#tree .branch .leaves .node'); // the first thing inside the page: its heading
  await until(async () => /^HeadingHome page/.test(await current()), 'selecting from the tree');
  await type(panel, '[data-prop="font-size"]', '44');
  await panel.click('#tab-code');
  await until(async () => /Heading "Home page"[\s\S]*Text size: 44px \(was 30px\)/.test(await panel.$eval('#output', (e) => e.textContent)), 'the comment');
  assert.deepEqual(panel.problems, []);
});
