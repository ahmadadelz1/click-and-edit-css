import { SECTIONS, PROPS } from './fields.js';
import { NEWS } from './news.js';
import { buildControl, h } from './controls.js';

const M = AsobModel, Drive = AsobDrive;
const $ = (id) => document.getElementById(id);
const tabId = Number(new URLSearchParams(location.search).get('tab'));

let page = null;        // { host, path } while connected
let port = null;
let doc = null;
let info = null;        // what the page says about the chosen element
let selector = '';      // which elements the edits go to
let scope = 'page';
let picking = false;
let past = [], future = [], lastEdit = { key: '', at: 0 };

/* ---------- Connection to the page ---------- */

const ask = (message) => chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
const tell = (message) => { ask(message).catch(() => {}); }; // the page may have just gone; reconnecting handles it

let connecting = false, offlineTimer = 0;
async function connect() {
  if (port || connecting) return;
  connecting = true;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['shared/model.js', 'content/page.js'], injectImmediately: true });
    const hello = await ask({ type: 'hello', props: PROPS });
    if (!hello.host || !/^https?:$/.test(hello.protocol)) throw new Error('unsupported');
    const stored = (await chrome.storage.local.get(M.key(hello.host)))[M.key(hello.host)];
    const p = chrome.tabs.connect(tabId, { name: 'panel', frameId: 0 });
    p.onMessage.addListener(fromPage);
    p.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port !== p) return;
      port = null;
      setPicking(false);
      setTimeout(connect, 60);
    });
    port = p;
    if (page?.host !== hello.host) { past = []; future = []; doc = null; }
    page = { host: hello.host, path: hello.path };
    if (!saveTimer || !doc) doc = stored || M.emptyDoc(page.host);
    info = null;
    tell({ type: 'preview', doc });
    clearTimeout(offlineTimer);
    offlineTimer = 0;
    $('offline').hidden = true;
    $('app').hidden = false;
    renderAll();
    checkAccess();
  } catch (e) {
    // Give a page that is still loading a moment before saying it cannot be edited.
    clearTimeout(offlineTimer);
    offlineTimer = setTimeout(() => showOffline(e), 500);
  } finally {
    connecting = false;
  }
}

function showOffline(e) {
  const never = /chrome:|edge:|webstore|gallery|unsupported|extension/i.test(e.message);
  $('offline-title').textContent = never ? 'This page can’t be edited' : 'Start editing this page';
  $('offline-text').textContent = never
    ? 'Browsers keep extensions out of their own pages and the extension store. Open any other website.'
    : 'Click the As Seen on Browser CSS icon in the toolbar again. The browser asks for that click each time you move to a new site.';
  $('app').hidden = true;
  $('offline').hidden = false;
}

chrome.tabs.onUpdated.addListener((id, change) => { if (id === tabId && change.status) connect(); });
chrome.runtime.onMessage.addListener((m) => { if (m.type === 'activated' && m.tabId === tabId) connect(); });

function fromPage(m) {
  if (m.type === 'picking') setPicking(m.on);
  if (m.type === 'moved') { page.path = m.path; renderAll(); }
  if (m.type === 'chosen') {
    info = m.info;
    selector = info?.candidates[0].selector || '';
    showTab('style');
    renderEditor(true);
  }
}

/* ---------- Editing ---------- */

const target = () => ({ scope, path: page.path, selector });

// Several quick changes to the same thing, such as a slider drag, become one undo step.
function commit(next, key = '') {
  const now = Date.now();
  if (!key || key !== lastEdit.key || now - lastEdit.at > 800) past.push(doc);
  if (past.length > 200) past.shift();
  lastEdit = { key, at: now };
  future = [];
  setDoc(next);
}

function setDoc(next) {
  doc = { ...next, rev: Math.max(Date.now(), doc.rev + 1) };
  tell({ type: 'preview', doc });
  save();
  renderAll();
  refreshInfo();
}

/* The one way to change styles. The controls use it, and so can anything added later, such as an AI helper:
   hand it { 'font-size': '20px' } and it is validated, previewed, saved and undoable. */
function edit(props, { force = false, on = target() } = {}) {
  const all = { ...companions(props), ...props };
  const next = M.applyProps({ ...doc, enabled: true }, on, all);
  commit(next, `${on.scope} ${on.selector} ${Object.keys(props)}`);
  if (force) renderEditor(true);
}

// Some properties show nothing alone: a border needs a style and a width, an offset needs a position.
function companions(props) {
  const out = {}, c = info?.computed || {}, edited = editedProps();
  const [prop, value] = Object.entries(props)[0];
  if (!value || /^(none|0(px)?)$/.test(value)) return out;
  if (/^border-(width|style|color)$/.test(prop)) {
    if (prop !== 'border-style' && c['border-style'] === 'none' && !edited['border-style']) out['border-style'] = 'solid';
    if (prop !== 'border-width' && c['border-width'] === '0px' && !edited['border-width']) out['border-width'] = '1px';
  }
  if (/^(top|right|bottom|left|z-index)$/.test(prop) && c.position === 'static' && !edited.position) out.position = 'relative';
  return out;
}

const editedProps = () => (selector && doc && M.findRule(doc, target())?.props) || {};

function step(from, to) {
  if (!from.length) return;
  to.push(doc);
  lastEdit = { key: '', at: 0 };
  setDoc(from.pop());
  renderEditor(true);
}
const undo = () => step(past, future);
const redo = () => step(future, past);

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 150);
}
async function flush() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = 0;
  try {
    if (M.hasEdits(doc) || !doc.enabled) await chrome.storage.local.set({ [M.key(doc.host)]: doc });
    else await chrome.storage.local.remove(M.key(doc.host));
  } catch (e) {
    toast(`Your last edit could not be saved. ${e.message}`);
  }
}
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

// The same site edited from another tab, or restored from a backup.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[Drive.STATE]) renderDrive();
  const change = page && changes[M.key(page.host)];
  if (Object.keys(changes).some((k) => k.startsWith(M.PREFIX))) renderCount();
  if (!change || saveTimer) return;
  const next = change.newValue || M.emptyDoc(page.host);
  if (change.newValue ? next.rev <= doc.rev : !M.hasEdits(doc)) return;
  doc = next;
  past = []; future = [];
  renderAll();
  renderEditor(true);
  refreshInfo();
});

let infoTimer = 0;
function refreshInfo() {
  clearTimeout(infoTimer);
  if (!info) return;
  infoTimer = setTimeout(async () => {
    const fresh = await ask({ type: 'describe' }).catch(() => null);
    if (fresh && info) { info = fresh; renderEditor(); }
  }, 60);
}

/* ---------- Drawing the panel ---------- */

let controls = null;
function renderEditor(force = false) {
  $('empty').hidden = !!info;
  $('editor').hidden = !info;
  if (!info) return;
  if (!controls) {
    controls = [];
    $('fields').append(...SECTIONS.map((section) => h('details', { open: !!section.open }, h('summary', {}, section.title),
      ...section.fields.map((field) => {
        const control = buildControl(field, edit);
        controls.push(control);
        return control.el;
      }))));
  }
  $('what-label').textContent = info.label;
  $('what-text').textContent = info.text;
  $('what').title = `${info.parents.join(' › ')}\n${info.text}`;
  $('up').disabled = info.parents.length < 2;
  $('down').disabled = !info.hasChild;
  const names = { one: () => 'Only this one', similar: (c) => `All ${c.count} like it (${c.selector})`, tag: (c) => `All ${c.count} ${c.selector} elements` };
  if (document.activeElement !== $('reach') || force) {
    $('reach').replaceChildren(...info.candidates.map((c) => h('option', { value: c.selector }, names[c.kind](c))));
    if (!info.candidates.some((c) => c.selector === selector)) $('reach').append(h('option', { value: selector }, selector));
    $('reach').value = selector;
  }
  const values = { edited: editedProps(), computed: info.computed };
  $('hide').textContent = values.edited.display === 'none' ? 'Show' : 'Hide';
  for (const c of controls) c.update(values, force);
}

function renderAll() {
  if (!doc) return;
  $('site').textContent = page.host;
  $('site').title = page.host + page.path;
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
  $('enabled').checked = doc.enabled;
  $('enabled').nextElementSibling.textContent = doc.enabled ? 'Edits on' : 'Edits off';
  renderKeep();
  renderEditor();
  renderChanges();
  renderCode();
}

const whereText = (r) => (r.scope === 'site' ? 'Whole site' : r.path === page.path ? 'This page' : `Page ${r.path}`);
function renderChanges() {
  const items = doc.rules.map((r) => h('div', { className: 'change' },
    h('div', { className: 'where' }, whereText(r)),
    h('div', { className: 'bar' },
      h('button', { className: 'name', title: `Select ${r.selector}`, onclick: () => openRule(r) }, r.selector),
      h('button', { className: 'reset', title: 'Remove these edits', 'aria-label': `Remove edits to ${r.selector}`, onclick: () => remove(M.removeRule(doc, r)) }, '×')),
    h('ul', {}, ...Object.entries(r.props).map(([p, v]) => h('li', {}, h('span', {}, `${p}: ${v}`),
      h('button', { className: 'reset', title: 'Remove', 'aria-label': `Remove ${p}`, onclick: () => remove(M.applyProps(doc, r, { [p]: '' })) }, '×'))))));
  $('change-list').replaceChildren(...(items.length ? items : [h('div', { className: 'message' },
    h('h1', {}, 'No edits yet'), h('p', {}, 'Every style you change on this site is listed here.'))]));
  $('clear').hidden = !M.hasEdits(doc);
}
function remove(next, message = 'Removed') {
  commit(next);
  renderEditor(true);
  toast(message, { label: 'Undo', run: undo });
}
async function openRule(r) {
  if (r.scope === 'page' && r.path !== page.path) return toast(`Open ${page.host}${r.path} to change this one.`);
  const { found } = await ask({ type: 'find', selector: r.selector }).catch(() => ({}));
  if (!found) return toast('Nothing on this page matches it right now.');
  setScope(r.scope);
  // The page has reported its choice by now or will shortly; either way this selector is the one to edit.
  setTimeout(() => { selector = r.selector; renderEditor(true); }, 50);
}

const exportCss = () => [M.toCss(doc, page.path, { important: $('important').checked }), M.customCss(doc, page.path)].filter(Boolean).join('\n\n');
function renderCode() {
  const css = exportCss();
  $('output').textContent = M.toCss(doc, page.path, { important: $('important').checked }) || '/* Your visual edits appear here as CSS. */';
  $('copy').disabled = $('download').disabled = !css;
  $('custom-scope').textContent = scope === 'site' ? 'the whole site' : 'this page';
  if (document.activeElement !== $('custom')) $('custom').value = M.getCustom(doc, scope, page.path);
}

function setScope(value) {
  scope = value;
  document.querySelector(`[name=scope][value=${value}]`).checked = true;
  $('custom').value = M.getCustom(doc, scope, page.path);
  renderCode();
  renderEditor(true);
}

function setPicking(value) {
  picking = value;
  $('pick').setAttribute('aria-pressed', value);
  $('pick').textContent = value ? 'Click something, or Esc' : 'Pick an element';
}

const tabs = ['style', 'changes', 'code', 'backup'];
function showTab(name) {
  for (const t of tabs) {
    $(t).hidden = t !== name;
    $(`tab-${t}`).setAttribute('aria-selected', t === name);
    $(`tab-${t}`).tabIndex = t === name ? 0 : -1;
  }
}

// Leaves after 2 seconds, or 3 with a button, and waits while pointed at.
let toastTimer = 0;
function toast(text, action) {
  const box = $('toast');
  box.replaceChildren(h('span', {}, text));
  if (action) box.append(h('button', { onclick: () => { hide(); action.run(); } }, action.label));
  const hide = () => { clearTimeout(toastTimer); box.classList.remove('on'); };
  const wait = () => { clearTimeout(toastTimer); toastTimer = setTimeout(hide, action ? 3000 : 2000); };
  box.onpointerenter = () => clearTimeout(toastTimer);
  box.onpointerleave = wait;
  box.classList.add('on');
  wait();
}

function confirm(text, yes) {
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yes;
  $('ask').returnValue = 'no';
  $('ask').showModal();
  return new Promise((done) => $('ask').addEventListener('close', () => done($('ask').returnValue === 'yes'), { once: true }));
}

/* ---------- Loading edits on every visit ---------- */

let allowed = false;
const origins = () => [`*://${page.host.replace(/:\d+$/, '')}/*`];
async function checkAccess() {
  allowed = await chrome.permissions.contains({ origins: origins() });
  renderKeep();
}
function renderKeep() {
  $('keep').hidden = allowed || !M.hasEdits(doc);
  $('access').hidden = !allowed;
}
chrome.permissions.onAdded.addListener(() => page && checkAccess());
chrome.permissions.onRemoved.addListener(() => page && checkAccess());

/* ---------- Backup ---------- */

const allDocs = async () => M.docsIn(await chrome.storage.local.get(null));
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
async function renderCount() {
  const n = (await allDocs()).length;
  $('saved-count').textContent = n ? `Edits for ${count(n, 'site')} are saved in this browser.` : 'Nothing is saved in this browser yet.';
}

async function restore(text, from) {
  const docs = M.readBackup(text);
  if (!docs.length) throw new Error('That backup has no edits in it.');
  if (!await confirm(`Restore edits for ${count(docs.length, 'site')} from ${from}? They replace what you have now on the same sites. Other sites stay as they are.`, 'Restore')) return;
  await flush();
  const rev = Math.max(Date.now(), (doc?.rev || 0) + 1);
  await chrome.storage.local.set(Object.fromEntries(docs.map((d) => [M.key(d.host), { ...d, rev }])));
  toast(`Restored edits for ${count(docs.length, 'site')}`);
}

function saveFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function renderDrive() {
  const ready = Drive.isConfigured();
  const acc = ready ? await Drive.account() : null;
  $('drive-about').textContent = ready
    ? 'Saves a backup file to your own Google Drive after you make changes. The extension can see only the files it creates there.'
    : 'Google sign-in is not set up in this copy yet. The backup file above works without it.';
  $('drive-out').hidden = !ready || !!acc;
  $('drive-on').hidden = !acc;
  if (!acc) return;
  $('drive-status').textContent = [`Signed in as ${acc.email}.`,
    acc.lastBackupAt ? `Last backup ${new Date(acc.lastBackupAt).toLocaleString()}.` : 'No backup from this computer yet.', acc.error].filter(Boolean).join(' ');
}
// Shows any problem in words and keeps the button from being pressed twice.
const guarded = (fn) => async (e) => {
  const button = e.currentTarget;
  button.disabled = true;
  try { await fn(); } catch (err) { toast(err.message); } finally { button.disabled = false; }
};
const backUpNow = async () => { await flush(); await Drive.write(M.makeBackup(await allDocs()), true); toast('Backed up to Google Drive'); };

/* ---------- Buttons and keys ---------- */

$('pick').onclick = () => { setPicking(!picking); tell({ type: 'pick', on: picking }); };
$('undo').onclick = undo;
$('redo').onclick = redo;
$('enabled').onchange = () => { commit({ ...doc, enabled: $('enabled').checked }); };
$('up').onclick = () => tell({ type: 'ancestor', up: 1 });
$('down').onclick = () => tell({ type: 'child' });
$('hide').onclick = () => edit({ display: editedProps().display === 'none' ? '' : 'none' }, { force: true });
$('reach').onchange = () => { selector = $('reach').value; renderEditor(true); };
for (const radio of document.getElementsByName('scope')) radio.onchange = () => setScope(radio.value);
for (const t of tabs) $(`tab-${t}`).onclick = () => showTab(t);
document.querySelector('nav').onkeydown = (e) => {
  const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!move) return;
  const next = tabs[(tabs.findIndex((t) => !$(t).hidden) + move + tabs.length) % tabs.length];
  showTab(next);
  $(`tab-${next}`).focus();
};

$('clear').onclick = () => remove(M.emptyDoc(doc.host), 'All edits on this site removed');
$('important').onchange = renderCode;
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(exportCss()); toast('CSS copied'); } catch { toast('The browser blocked copying. Use Download instead.'); }
};
$('download').onclick = () => { saveFile(`${page.host.replace(/[^\w.-]/g, '-')}.css`, `${exportCss()}\n`, 'text/css'); };
$('custom').oninput = () => commit(M.setCustom({ ...doc, enabled: true }, scope, page.path, $('custom').value), `custom ${scope}`);

$('keep-allow').onclick = async () => { // the request must come first, while the click still counts
  if (await chrome.permissions.request({ origins: origins() })) toast('Your edits will load on every visit');
  checkAccess();
};
$('keep-stop').onclick = async () => {
  try { await chrome.permissions.remove({ origins: origins() }); } catch { toast('Change this in the browser’s extension settings.'); }
  checkAccess();
};

$('export').onclick = guarded(async () => {
  await flush();
  const docs = await allDocs();
  if (!docs.length) return toast('There are no edits to back up yet.');
  saveFile(`as-seen-on-browser-css-backup-${new Date().toLocaleDateString('en-CA')}.json`, M.makeBackup(docs), 'application/json');
});
$('import').onclick = () => $('import-file').click();
$('import-file').onchange = async () => {
  const file = $('import-file').files[0];
  $('import-file').value = '';
  try { if (file) await restore(await file.text(), 'this file'); } catch (e) { toast(e.message); }
};
$('drive-in').onclick = guarded(async () => { await Drive.signIn(); toast('Signed in'); });
$('drive-signout').onclick = guarded(async () => { await Drive.signOut(); toast('Signed out'); });
$('drive-backup').onclick = guarded(backUpNow);
$('drive-restore').onclick = guarded(async () => {
  const backup = await Drive.newest();
  if (!backup) return toast('There is no backup in this Google Drive yet.');
  await restore(backup.text, `Google Drive, saved ${new Date(backup.when).toLocaleString()}`);
});

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && picking) { setPicking(false); tell({ type: 'pick', on: false }); }
  if (!(e.ctrlKey || e.metaKey) || e.target === $('custom') || !doc) return;
  const k = e.key.toLowerCase();
  if (k === 'z' || k === 'y') { e.preventDefault(); (k === 'y' || e.shiftKey ? redo : undo)(); }
});

$('news').append(...NEWS.map((n) => h('div', {}, h('b', {}, `Version ${n.version}`), h('ul', {}, ...n.items.map((i) => h('li', {}, i))))));
renderCount();
renderDrive();
connect();
