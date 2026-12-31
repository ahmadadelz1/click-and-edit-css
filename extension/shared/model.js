/* The saved-edits model: plain data in, plain data out.
   Loaded as a classic script by the panel, the page and the background worker, so there is no build step.

   A site document:
   {
     v: 1, host, enabled, rev,
     rules:  [{ scope: 'site'|'page', path, selector, media, state, props: { color: 'red' },
               name: 'Heading "Welcome"', was: { color: 'rgb(0, 0, 0)' } }],  // for people: what and from what
     custom: { site: '', pages: { '/about': '' } }
   }
   `media` and `state` are always '' for now. They are there for screen sizes and hover states. */
(() => {
  const PREFIX = 'site:';
  const PROP = /^-?[a-z][a-z-]*$/;
  const HOST = /^[^\s/?#@\\]+$/;

  const key = (host) => PREFIX + host;
  const emptyDoc = (host) => ({ v: 1, host, enabled: true, rev: 0, rules: [], custom: { site: '', pages: {} } });

  // Leaves only the characters that carry CSS structure, so a brace in a string or an escape is not mistaken for one.
  const skeleton = (text) => text
    .replace(/\\[^\n]/g, '')
    .replace(/"[^"\n]*"|'[^'\n]*'/g, '')
    .replace(/url\([^)'"]*\)/gi, '');

  function balanced(text) {
    const open = [];
    for (const c of text) {
      if (c === '(' || c === '[') open.push(c);
      else if (c === ')' && open.pop() !== '(') return false;
      else if (c === ']' && open.pop() !== '[') return false;
    }
    return open.length === 0;
  }

  // True when the text cannot end its own declaration or rule early.
  const isContained = (text) => {
    const s = skeleton(text);
    return !/[;{}"'\\]|\/\*|\*\/|<\//.test(s) && balanced(s);
  };

  const cleanValue = (value) => {
    const v = String(value ?? '').replace(/!\s*important\s*$/i, '').trim();
    return v && v.length < 100000 && isContained(v) ? v : '';
  };

  // Text that is safe inside a CSS comment and stays on one line.
  const note = (text) => String(text ?? '').replace(/\s+/g, ' ').replace(/\*\/|\/\*|<\//g, ' ').trim().slice(0, 100);

  const sameTarget = (r, t) =>
    r.scope === t.scope && r.selector === t.selector &&
    (r.scope === 'site' || r.path === t.path) &&
    r.media === (t.media || '') && r.state === (t.state || '');

  const findRule = (doc, target) => doc.rules.find((r) => sameTarget(r, target));

  // Every edit goes through here, whoever makes it. props: { 'font-size': '20px', color: '' } where '' removes.
  function applyProps(doc, target, props) {
    const old = findRule(doc, target);
    const next = { ...(old?.props) };
    for (const [prop, value] of Object.entries(props)) {
      if (!PROP.test(prop)) continue;
      const v = cleanValue(value);
      if (v) next[prop] = v; else delete next[prop];
    }
    const rule = {
      scope: target.scope, path: target.scope === 'page' ? target.path : '',
      selector: target.selector, media: target.media || '', state: target.state || '', props: next
    };
    const name = note(target.name || old?.name);
    if (name) rule.name = name;
    // The value from before the first edit is the one worth remembering.
    const was = Object.fromEntries(Object.keys(next)
      .map((p) => [p, note(old?.was?.[p] ?? (old?.props[p] ? '' : target.was?.[p]))])
      .filter(([, v]) => v));
    if (Object.keys(was).length) rule.was = was;
    const keep = Object.keys(next).length > 0;
    const rules = old
      ? doc.rules.flatMap((r) => (r === old ? (keep ? [rule] : []) : [r]))
      : keep ? [...doc.rules, rule] : doc.rules;
    return { ...doc, rules };
  }

  const removeRule = (doc, target) => ({ ...doc, rules: doc.rules.filter((r) => !sameTarget(r, target)) });

  function setCustom(doc, scope, path, css) {
    if (scope === 'site') return { ...doc, custom: { ...doc.custom, site: css } };
    const pages = { ...doc.custom.pages };
    if (css.trim()) pages[path] = css; else delete pages[path];
    return { ...doc, custom: { ...doc.custom, pages } };
  }

  const getCustom = (doc, scope, path) => (scope === 'site' ? doc.custom.site : doc.custom.pages[path]) || '';

  function ruleCss(rule, important) {
    const bang = important ? ' !important' : '';
    const body = (pad) => Object.entries(rule.props).map(([p, v]) => `${pad}  ${p}: ${v}${bang};`).join('\n');
    const selector = rule.selector + (rule.state ? `:${rule.state}` : '');
    return rule.media
      ? `@media ${rule.media} {\n  ${selector} {\n${body('  ')}\n  }\n}`
      : `${selector} {\n${body('')}\n}`;
  }

  const WORDS = {
    color: 'Text color', 'font-size': 'Text size', 'font-family': 'Font', 'font-weight': 'Text weight', 'font-style': 'Text style',
    'line-height': 'Line spacing', 'letter-spacing': 'Letter spacing', 'text-align': 'Text alignment', 'background-color': 'Background color',
    'background-image': 'Background picture', width: 'Width', height: 'Height', display: 'Display', opacity: 'Transparency',
    'border-radius': 'Rounded corners', 'box-shadow': 'Shadow', 'text-shadow': 'Text shadow'
  };
  const words = (prop) => WORDS[prop] || prop[0].toUpperCase() + prop.slice(1).replace(/-/g, ' ');

  // One line for each change, so it is clear what deleting it would undo.
  function comment(rule) {
    const lines = Object.entries(rule.props).map(([p, v]) => {
      if (p === 'display' && v === 'none') return 'Hidden';
      return `${words(p)}: ${note(v)}${rule.was?.[p] ? ` (was ${note(rule.was[p])})` : ''}`;
    });
    return `/* ${note(rule.name) || note(rule.selector)}${rule.scope === 'site' ? ', on the whole site' : ''}\n${lines.map((l) => `   - ${l}`).join('\n')} */`;
  }

  // Page rules come after site rules so that the more specific choice wins.
  const rulesFor = (doc, path) => [
    ...doc.rules.filter((r) => r.scope === 'site'),
    ...doc.rules.filter((r) => r.scope === 'page' && r.path === path)
  ];

  const toCss = (doc, path, { important = true, comments = false } = {}) =>
    rulesFor(doc, path).map((r) => (comments ? `${comment(r)}\n` : '') + ruleCss(r, important)).join('\n\n');

  const customCss = (doc, path) =>
    [doc.custom.site, doc.custom.pages[path]].filter((c) => c && c.trim()).join('\n\n');

  const hasEdits = (doc) =>
    doc.rules.length > 0 || !!doc.custom.site.trim() || Object.keys(doc.custom.pages).length > 0;

  // Rebuilds a document from untrusted JSON, keeping only what is well formed.
  function normalizeDoc(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.host !== 'string' || !HOST.test(raw.host)) return null;
    let doc = { ...emptyDoc(raw.host), enabled: raw.enabled !== false, rev: Number.isFinite(raw.rev) ? raw.rev : 0 };
    for (const r of Array.isArray(raw.rules) ? raw.rules : []) {
      if (!r || typeof r.selector !== 'string' || !r.selector.trim() || !isContained(r.selector)) continue;
      const media = typeof r.media === 'string' ? r.media : '';
      const state = typeof r.state === 'string' ? r.state : '';
      if (!isContained(media) || !/^[a-z-]*$/.test(state)) continue;
      const scope = r.scope === 'site' ? 'site' : 'page';
      if (scope === 'page' && (typeof r.path !== 'string' || !r.path.startsWith('/'))) continue;
      if (!r.props || typeof r.props !== 'object') continue;
      const props = Object.fromEntries(Object.entries(r.props).filter(([, v]) => typeof v === 'string'));
      const name = typeof r.name === 'string' ? r.name : '';
      const was = r.was && typeof r.was === 'object' ? r.was : {};
      doc = applyProps(doc, { scope, path: r.path, selector: r.selector.trim(), media, state, name, was }, props);
    }
    if (typeof raw.custom?.site === 'string') doc = setCustom(doc, 'site', '', raw.custom.site);
    for (const [path, css] of Object.entries(raw.custom?.pages || {})) {
      if (path.startsWith('/') && typeof css === 'string') doc = setCustom(doc, 'page', path, css);
    }
    return doc;
  }

  const docsIn = (stored) => Object.entries(stored).filter(([k]) => k.startsWith(PREFIX)).map(([, doc]) => doc);
  const makeBackup = (docs) => JSON.stringify({
    app: 'click-and-edit-css', format: 1, savedAt: new Date().toISOString(), sites: docs
  }, null, 2);

  // Returns the site documents in a backup, or throws with a message fit to show.
  function readBackup(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('That file is not a backup: it is not valid JSON.'); }
    // The second name is what the extension was called up to 0.2.0.
    if (!['click-and-edit-css', 'as-seen-on-browser-css'].includes(data?.app) || !Array.isArray(data.sites)) {
      throw new Error('That file is not a backup made by this extension.');
    }
    if (data.format !== 1) throw new Error('That backup was made by a newer version. Update the extension first.');
    return data.sites.map(normalizeDoc).filter(Boolean);
  }

  // First shadow in a box-shadow or text-shadow value, as numbers in px. Null when there is none.
  function parseShadow(value) {
    if (!value || value === 'none') return null;
    let first = '', depth = 0;
    for (const c of value) {
      if (c === '(') depth++;
      if (c === ')') depth--;
      if (c === ',' && depth === 0) break;
      first += c;
    }
    const inset = /\binset\b/.test(first);
    let rest = first.replace(/\binset\b/, ' ');
    const fn = rest.match(/[a-z-]+\([^()]*(?:\([^()]*\)[^()]*)*\)/i);
    let color = fn?.[0];
    if (color) rest = rest.replace(color, ' ');
    const nums = [];
    for (const word of rest.trim().split(/\s+/)) {
      if (/^[-+.\d]/.test(word)) nums.push(parseFloat(word)); else if (word) color ??= word;
    }
    const [x = 0, y = 0, blur = 0, spread = 0] = nums;
    return { x, y, blur, spread, color: color || 'rgba(0, 0, 0, 0.25)', inset };
  }

  const formatShadow = (s, isText) =>
    `${s.x}px ${s.y}px ${Math.max(0, s.blur)}px ${isText ? '' : `${s.spread}px `}${s.color}${s.inset && !isText ? ' inset' : ''}`;

  globalThis.CceModel = {
    PREFIX, key, emptyDoc, cleanValue, isContained, findRule, applyProps, removeRule, setCustom, getCustom,
    ruleCss, rulesFor, toCss, customCss, hasEdits, normalizeDoc, docsIn, makeBackup, readBackup, parseShadow, formatShadow
  };
})();
