import { SECTIONS, PROPS } from './fields.js';
import { NEWS } from './news.js';
import { buildControl, h } from './controls.js';

const M = CceModel, Drive = CceDrive;
const $ = (id) => document.getElementById(id);
const tabId = Number(new URLSearchParams(location.search).get('tab'));

/* A tab holds the page itself (frame 0) and any embedded pages the extension may reach.
   Each belongs to its own site, with its own saved edits. The panel edits one at a time: `page`. */
const frames = new Map(); // frame id -> { id, host, path, port }
const sites = new Map();  // host -> { doc, past, future } for the sites not being edited right now
let page = null;
let doc = null;
let info = null;        // what the page says about the chosen element
let selector = '';      // which elements the edits go to
let scope = 'page';
let picking = false, pickId = '';
let past = [], future = [], lastEdit = { key: '', at: 0 };

/* ---------- Connection to the page ---------- */

const askFrame = (frameId, message) => chrome.tabs.sendMessage(tabId, message, { frameId });
const ask = (message) => askFrame(page.id, message);
const tellFrame = (frameId, message) => { askFrame(frameId, message).catch(() => {}); }; // it may have just gone; reconnecting handles it
const tell = (message) => tellFrame(page.id, message);
const tellAll = (message, test = () => true) => { for (const f of frames.values()) if (test(f)) tellFrame(f.id, message); };

const attaching = new Map(); // frame id -> the attempt under way, so that a second caller waits for it
function attach(id) {
  if (frames.has(id)) return Promise.resolve();
  if (!attaching.has(id)) attaching.set(id, join(id).finally(() => attaching.delete(id)));
  return attaching.get(id);
}
async function join(id) {
    const hello = await askFrame(id, { type: 'hello', props: PROPS });
    if (!hello.host) throw new Error('unsupported');
    const key = M.key(hello.host);
    const stored = (await chrome.storage.local.get(key))[key];
    if (page?.host !== hello.host && !sites.has(hello.host)) {
      sites.set(hello.host, { doc: stored || M.emptyDoc(hello.host), past: [], future: [] });
    }
    const port = chrome.tabs.connect(tabId, { name: 'panel', frameId: id });
    const frame = { id, host: hello.host, path: hello.path, port };
    port.onMessage.addListener((m) => fromPage(frame, m));
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (frames.get(id) !== frame) return;
      frames.delete(id);
      if (id === 0) {
        setPicking(false);
        setTimeout(connect, 60);
      } else {
        if (page === frame && frames.has(0)) activate(frames.get(0));
        renderSites();
        setTimeout(discover, 300); // it may only have moved to another page
      }
    });
    frames.set(id, frame);
    tellFrame(id, { type: 'preview', doc: page?.host === frame.host ? doc : sites.get(frame.host).doc });
    if (picking) tellFrame(id, { type: 'pick', on: true, id: pickId });
  renderSites();
}

async function inject() {
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, files: ['shared/model.js', 'content/page.js'], injectImmediately: true
  });
  return results.map((r) => r.frameId);
}
// Finds embedded pages that appeared since the last look.
async function discover() {
  if (!frames.has(0)) return;
  const ids = await inject().catch(() => []);
  await Promise.allSettled(ids.map(attach));
}

let connecting = false, askedAgain = false, offlineTimer = 0;
async function connect() {
  if (frames.has(0)) return;
  // The page may finish loading while an earlier attempt is still failing, so that request is not dropped.
  if (connecting) { askedAgain = true; return; }
  connecting = true;
  try {
    const ids = await inject();
    await attach(0);
    if (!frames.has(0)) throw new Error('not ready');
    clearTimeout(offlineTimer);
    $('offline').hidden = true;
    $('app').hidden = false;
    activate(frames.get(0));
    Promise.allSettled(ids.map(attach));
  } catch (e) {
    // Give a page that is still loading a moment before saying it cannot be edited.
    clearTimeout(offlineTimer);
    offlineTimer = setTimeout(() => showOffline(e), 500);
  } finally {
    connecting = false;
    if (askedAgain) { askedAgain = false; connect(); }
  }
}

// Makes a frame the one being edited, and puts the previous site's edits and history aside.
function activate(frame) {
  if (page && page.host !== frame.host) {
    flush();
    sites.set(page.host, { doc, past, future });
  }
  if (page?.host !== frame.host) {
    ({ doc, past, future } = sites.get(frame.host));
    sites.delete(frame.host);
    lastEdit = { key: '', at: 0 };
  }
  if (page !== frame) opened.clear();
  page = frame;
  info = null;
  tellAll({ type: 'release' }, (f) => f !== frame);
  renderSites();
  renderAll();
  checkAccess();
}

function showOffline(e) {
  const never = /chrome:|edge:|webstore|gallery|unsupported|extension/i.test(e.message);
  $('offline-title').textContent = never ? 'This page can’t be edited' : 'Start editing this page';
  $('offline-text').textContent = never
    ? 'Browsers keep extensions out of their own pages and the extension store. Open any other website.'
    : 'Press the Click & Edit CSS icon in the toolbar again. The browser asks for that click each time you move to a new site.';
  $('app').hidden = true;
  $('offline').hidden = false;
}

chrome.tabs.onUpdated.addListener((id, change) => { if (id === tabId && change.status) { if (frames.has(0)) discover(); else connect(); } });
chrome.runtime.onMessage.addListener((m, sender) => {
  if (m.type === 'activated' && m.tabId === tabId) connect();
  if (m.type === 'ready' && sender.tab?.id === tabId && sender.frameId && frames.has(0)) attach(sender.frameId).catch(() => {});
});

function fromPage(frame, m) {
  if (m.type === 'picking' && !m.on && picking) stopPicking();
  if (m.type === 'moved') { frame.path = m.path; if (frame === page) renderAll(); }
  if (m.type === 'chosen') {
    if (frame !== page) activate(frame);
    info = m.info;
    selector = info?.candidates[0].selector || '';
    showTab('style');
    renderEditor(true);
    openTo(info?.path);
  }
}

/* ---------- Page structure ---------- */

const opened = new Set(); // places shown unfolded, as "2.0"; '' is the page itself
function openTo(path) {
  if (path) for (let i = 0; i < path.length; i++) opened.add(path.slice(0, i).join('.'));
  loadTree(true);
}
async function loadTree(reveal = false) {
  const root = await ask({ type: 'tree', open: [...opened] }).catch(() => null);
  const box = $('tree'), at = box.scrollTop;
  box.replaceChildren(...(root ? [branch(root)] : []));
  box.scrollTop = at;
  if (!reveal) return;
  const row = box.querySelector('.current');
  // Scrolls the list only, never the whole panel.
  if (row && (row.offsetTop < box.scrollTop || row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight)) {
    box.scrollTop = row.offsetTop - box.clientHeight / 2;
  }
}
function branch(node) {
  const key = node.path.join('.');
  const fold = h('button', {
    className: 'fold', disabled: !node.kids, 'aria-expanded': !!node.children,
    'aria-label': `${node.children ? 'Fold' : 'Show what is inside'} ${node.kind} ${node.hint}`,
    onclick: () => { if (!opened.delete(key)) opened.add(key); loadTree(); }
  }, node.kids ? (node.children ? '▾' : '▸') : '');
  const name = h('button', {
    className: node.chosen ? 'node current' : 'node',
    onclick: () => tell({ type: 'select', path: node.path }),
    onpointerenter: () => tell({ type: 'peek', path: node.path }),
    onpointerleave: () => tell({ type: 'peek', path: null })
  }, h('b', {}, node.kind), h('span', { dir: 'auto' }, node.hint));
  return h('div', { className: 'branch' }, h('div', { className: 'twig' }, fold, name),
    ...(node.children ? [h('div', { className: 'leaves' }, ...node.children.map(branch))] : []));
}

/* ---------- Editing ---------- */

const target = () => ({ scope, path: page.path, selector });
// What to call these edits, in words, when the chosen element is what they are about.
function described() {
  const choice = info?.candidates.find((c) => c.selector === selector);
  if (!choice) return {};
  const more = choice.kind === 'one' ? '' : ` and ${choice.count - 1} more like it`;
  return { name: info.name + more, was: info.computed };
}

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
  tellAll({ type: 'preview', doc }, (f) => f.host === page.host);
  save();
  renderAll();
  refreshInfo();
}

/* The one way to change styles. The controls use it, and so can anything added later, such as an AI helper:
   hand it { 'font-size': '20px' } and it is validated, previewed, saved and undoable. */
function edit(props, { force = false, on = { ...target(), ...described() } } = {}) {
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
  for (const [host, site] of sites) {
    const other = changes[M.key(host)];
    if (other && (other.newValue ? other.newValue.rev > site.doc.rev : M.hasEdits(site.doc))) {
      sites.set(host, { doc: other.newValue || M.emptyDoc(host), past: [], future: [] });
    }
  }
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
  $('embedded').hidden = !info.embedded;
  $('embedded-text').textContent = `This part of the page comes from ${info.embedded}. Allow the extension there to edit what is inside.`;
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
      h('button', { className: 'name', title: `Select ${r.selector}`, dir: 'auto', onclick: () => openRule(r) }, r.name || r.selector),
      h('button', { className: 'reset', title: 'Remove these edits', 'aria-label': `Remove edits to ${r.name || r.selector}`, onclick: () => remove(M.removeRule(doc, r)) }, '×')),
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

const cssOptions = () => ({ important: $('important').checked, comments: $('comments').checked });
const exportCss = () => [M.toCss(doc, page.path, cssOptions()), M.customCss(doc, page.path)].filter(Boolean).join('\n\n');
function renderCode() {
  const css = exportCss();
  $('output').textContent = M.toCss(doc, page.path, cssOptions()) || '/* Your visual edits appear here as CSS. */';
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

// Only shown when the page embeds other sites the extension can edit.
function renderSites() {
  const hosts = [...new Set([...frames.values()].map((f) => f.host))];
  $('site').hidden = hosts.length > 1;
  $('site-pick').hidden = hosts.length < 2;
  $('site-pick').replaceChildren(...hosts.map((host) => h('option', { value: host }, host)));
  if (page) $('site-pick').value = page.host;
}

async function startPicking() {
  pickId = crypto.randomUUID();
  setPicking(true);
  tellAll({ type: 'pick', on: true, id: pickId });
  await discover();
}
function stopPicking() {
  setPicking(false);
  tellAll({ type: 'pick', on: false });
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
const originsOf = (host) => [`*://${host.replace(/:\d+$/, '')}/*`];
const origins = () => originsOf(page.host);
async function checkAccess() {
  const { host } = page;
  const answer = await chrome.permissions.contains({ origins: originsOf(host) });
  if (page.host !== host) return;
  allowed = answer;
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

$('pick').onclick = () => (picking ? stopPicking() : startPicking());
$('site-pick').onchange = () => activate([...frames.values()].find((f) => f.host === $('site-pick').value));
$('embedded-allow').onclick = async () => { // the request must come first, while the click still counts
  if (await chrome.permissions.request({ origins: originsOf(info.embedded) })) startPicking();
};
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
$('important').onchange = $('comments').onchange = renderCode;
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
  saveFile(`click-and-edit-css-backup-${new Date().toLocaleDateString('en-CA')}.json`, M.makeBackup(docs), 'application/json');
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
  if (e.key === 'Escape' && picking) stopPicking();
  if (!(e.ctrlKey || e.metaKey) || e.target === $('custom') || !doc) return;
  const k = e.key.toLowerCase();
  if (k === 'z' || k === 'y') { e.preventDefault(); (k === 'y' || e.shiftKey ? redo : undo)(); }
});

$('news').append(...NEWS.map((n) => h('div', {}, h('b', {}, `Version ${n.version}`), h('ul', {}, ...n.items.map((i) => h('li', {}, i))))));
renderCount();
renderDrive();
connect();
