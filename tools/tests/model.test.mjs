import test from 'node:test';
import assert from 'node:assert/strict';
import '../../extension/shared/model.js';
const M = globalThis.CceModel;
const page = { scope: 'page', path: '/a', selector: 'h1' }, site = { scope: 'site', selector: 'h1' };

test('edits add, change and remove, without touching the old document', () => {
  const a = M.emptyDoc('x.com');
  const b = M.applyProps(a, page, { color: 'red', 'font-size': '20px' });
  assert.equal(a.rules.length, 0);
  assert.deepEqual(b.rules[0].props, { color: 'red', 'font-size': '20px' });
  assert.equal(M.applyProps(b, page, { color: '', 'font-size': '' }).rules.length, 0);
});

test('page edits stay on their page and come after site edits', () => {
  let d = M.applyProps(M.emptyDoc('x.com'), page, { color: 'red' });
  d = M.applyProps(d, site, { color: 'blue' });
  assert.equal(M.toCss(d, '/a', { important: false }), 'h1 {\n  color: blue;\n}\n\nh1 {\n  color: red;\n}');
  assert.equal(M.toCss(d, '/b'), 'h1 {\n  color: blue !important;\n}');
});

test('a value cannot break out of its rule', () => {
  for (const bad of ['red; } body { display: none', 'red}', 'a/*', '"open', 'url(x', 'calc(1px', '\\']) assert.equal(M.cleanValue(bad), '', bad);
  for (const good of ['url("data:image/png;base64,AA=={}")', 'calc(1px + (2px * 3))', '"Segoe UI", sans-serif', 'rgba(0, 0, 0, .5)']) assert.equal(M.cleanValue(good), good);
  assert.equal(M.cleanValue('red !important'), 'red');
});

test('a backup comes back the same', () => {
  let d = M.applyProps(M.emptyDoc('x.com'), page, { color: 'red' });
  d = M.applyProps(d, { scope: 'site', selector: '.md\\:p-4[title="a;b{"]' }, { opacity: '0.5' });
  d = M.setCustom(d, 'page', '/a', 'p { color: green }');
  assert.deepEqual(M.readBackup(M.makeBackup([d])), [d]);
});

test('a damaged or hostile backup is refused or cleaned', () => {
  assert.throws(() => M.readBackup('nope'), /not a backup/);
  assert.throws(() => M.readBackup('{"sites":[]}'), /not a backup/);
  const wrap = (...sites) => JSON.stringify({ app: 'click-and-edit-css', format: 1, sites });
  assert.deepEqual(M.readBackup(wrap(null, {}, { host: 'a b' }, { host: 'x.com/evil' })), []);
  const [d] = M.readBackup(wrap({ host: 'x.com', rules: [null, { scope: 'site', selector: 'a{} b', props: { color: 'red' } },
    { scope: 'page', selector: 'p', props: { color: 'red' } }, { scope: 'site', selector: 'p', props: { 'co lor': 'x', color: 'red;}', width: 5, top: '1px' } }] }));
  assert.deepEqual(d.rules.map((r) => r.props), [{ top: '1px' }]);
});

test('shadows are read and written', () => {
  assert.equal(M.parseShadow('none'), null);
  const s = M.parseShadow('rgba(0, 0, 0, 0.2) 1px 2px 3px 4px inset, red 0px 0px');
  assert.deepEqual(s, { x: 1, y: 2, blur: 3, spread: 4, color: 'rgba(0, 0, 0, 0.2)', inset: true });
  assert.equal(M.formatShadow(s, false), '1px 2px 3px 4px rgba(0, 0, 0, 0.2) inset');
  assert.equal(M.parseShadow('2px 3px red').color, 'red');
});

test('a backup made under the old name still restores', () => {
  const text = JSON.stringify({ app: 'as-seen-on-browser-css', format: 1, sites: [] });
  assert.deepEqual(M.readBackup(text), []);
});

test('comments say what each rule changed and what it was', () => {
  const at = { scope: 'page', path: '/', selector: 'h1', name: 'Heading "Hi */ there"', was: { 'font-size': '32px' } };
  let doc = M.applyProps(M.emptyDoc('a.com'), at, { 'font-size': '40px' });
  doc = M.applyProps(doc, { ...at, was: { 'font-size': '40px', color: 'rgb(0, 0, 0)' } }, { 'font-size': '50px', color: 'red' });
  const css = M.toCss(doc, '/', { comments: true });
  assert.match(css, /^\/\* Heading "Hi there"\n/);
  assert.match(css, /- Text size: 50px \(was 32px\)/);
  assert.match(css, /- Text color: red \(was rgb\(0, 0, 0\)\) \*\//);
  assert.equal(css.split('*/').length, 2);
  assert.doesNotMatch(M.toCss(doc, '/'), /\/\*/);
  const [back] = M.readBackup(M.makeBackup([doc]));
  assert.equal(M.toCss(back, '/', { comments: true }), css);
});
