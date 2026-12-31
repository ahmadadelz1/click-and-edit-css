/* Runs inside the page, and inside each embedded page (iframe) the extension may reach: applies the saved CSS, and lets the panel pick and inspect elements.
   It is injected both by a click on the toolbar icon and, on allowed sites, at the start of each page load. */
(() => {
  if (globalThis.__cce?.alive()) return;
  globalThis.__cce?.destroy(); // left over from before the extension was reloaded
  globalThis.__asob?.destroy(); // the same, from 0.2.0 and earlier

  const M = CceModel;
  const life = new AbortController();
  const on = (target, type, fn, options) => target.addEventListener(type, fn, { ...options, signal: life.signal });

  // Edits belong to the site the content comes from, so an embedded page keeps its own.
  // A blank or inline frame has no address and takes its parent's.
  const siteHost = location.host || (/^https?:/.test(self.origin) ? new URL(self.origin).host : '');
  const pathNow = () => (location.host ? location.pathname : '/(embedded)');

  /* ---------- Applying saved CSS ---------- */

  let doc = null;
  // The user's own CSS gets its own element, so a mistake in it cannot break the visual edits.
  const styles = ['edits', 'custom'].map((name) => {
    const el = document.createElement('style');
    el.dataset.clickEditCss = name;
    return el;
  });

  function render() {
    const live = doc && doc.enabled;
    const css = live ? [M.toCss(doc, pathNow()), M.customCss(doc, pathNow())] : ['', ''];
    styles.forEach((el, i) => {
      if (el.textContent !== css[i]) el.textContent = css[i];
      if (!css[i]) el.remove(); else if (!el.isConnected) document.documentElement?.append(el);
    });
  }

  // Last in the document wins ties, so move to the end once the page has parsed.
  const toEnd = () => { styles.forEach((el) => el.remove()); render(); };

  function accept(next) {
    if (next && doc && next.rev < doc.rev) return; // an older save arriving late
    doc = next || null;
    render();
  }

  const storageKey = M.key(siteHost);
  chrome.storage.local.get(storageKey).then((s) => { if (!doc) accept(s[storageKey]); });
  const onStored = (changes, area) => {
    if (area === 'local' && changes[storageKey]) accept(changes[storageKey].newValue);
  };
  chrome.storage.onChanged.addListener(onStored);
  if (document.readyState === 'loading') on(document, 'DOMContentLoaded', toEnd, { once: true });

  // Some apps replace the whole document or move between pages without a load.
  const keeper = new MutationObserver(() => {
    if (styles.some((el) => el.textContent && !el.isConnected)) render();
  });
  keeper.observe(document, { childList: true });
  if (document.documentElement) keeper.observe(document.documentElement, { childList: true });

  let lastPath = pathNow();
  const onMoved = () => {
    if (pathNow() === lastPath) return;
    lastPath = pathNow();
    render();
    post({ type: 'moved', path: lastPath });
  };
  if (globalThis.navigation) on(globalThis.navigation, 'currententrychange', onMoved);
  on(window, 'popstate', onMoved);

  /* ---------- Selectors ---------- */

  // Names a build tool or a script made up change between visits, so they make poor selectors.
  const madeUp = (name) =>
    /\d{5,}|^:|:$|^(css|sc|jss|emotion|svelte|radix|react|ember|headlessui)-|__[\w-]*\d[\w-]*$|\b(?=[a-z\d]{6,}\b)[a-z]*\d+[a-z][a-z\d]*\b/i.test(name);
  const passing = (name) => /^(is|has|js)-|^(active|open|hover|focus|focused|selected|current|show|visible|disabled)$/i.test(name);
  const goodClasses = (el) => [...el.classList].filter((c) => !madeUp(c) && !passing(c));
  const count = (selector) => { try { return document.querySelectorAll(selector).length; } catch { return 0; } };
  const tagOf = (el) => CSS.escape(el.localName);

  function uniqueSelector(el) {
    if (el === document.documentElement || el === document.body) return el.localName;
    const steps = [];
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      if (node === document.body) { steps.unshift('body'); break; }
      if (node.id && !madeUp(node.id) && count(`#${CSS.escape(node.id)}`) === 1) {
        steps.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      let step = tagOf(node) + goodClasses(node).slice(0, 2).map((c) => `.${CSS.escape(c)}`).join('');
      const twins = [...(node.parentElement?.children || [])].filter((s) => s !== node && s.matches(step));
      if (twins.length) {
        const sameTag = [...node.parentElement.children].filter((s) => s.localName === node.localName);
        step += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
      }
      steps.unshift(step);
      const soFar = steps.join(' > ');
      if (goodClasses(node).length && count(soFar) === 1) return soFar;
    }
    return steps.join(' > ');
  }

  function candidates(el) {
    const list = [{ kind: 'one', selector: uniqueSelector(el), count: 1 }];
    const add = (kind, selector) => {
      const n = count(selector);
      if (n > 1 && !list.some((c) => c.selector === selector || (c.kind !== 'one' && c.count === n))) {
        list.push({ kind, selector, count: n });
      }
    };
    const classes = goodClasses(el);
    const usable = classes.length ? classes : [...el.classList].filter((c) => !passing(c));
    if (usable.length) add('similar', tagOf(el) + usable.map((c) => `.${CSS.escape(c)}`).join(''));
    if (usable.length > 1) add('similar', tagOf(el) + `.${CSS.escape(usable[0])}`);
    if (el !== document.body && el !== document.documentElement) add('tag', tagOf(el));
    return list;
  }

  /* ---------- Overlay ---------- */

  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important';
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      div { position: fixed; box-sizing: border-box; pointer-events: none; display: none; }
      /* The faint tint matters: Chrome sends the pointer to the embedded page if the shield paints nothing. */
      #shields div { display: block; pointer-events: auto; background: rgb(0 0 0 / .01); }
      #hover { outline: 2px dashed #e4432d; background: rgb(228 67 45 / .08); }
      #chosen { outline: 2px solid #e4432d; }
      #tag { background: #e4432d; color: #fff; font: 600 11px/18px system-ui, sans-serif; padding: 0 6px;
             white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }
    </style>
    <div id="shields" style="display:contents"></div><div id="chosen"></div><div id="hover"></div><div id="tag"></div>`;
  const [chosenBox, hoverBox, tag, shields] = ['chosen', 'hover', 'tag', 'shields'].map((id) => shadow.getElementById(id));

  let picking = false, hovered = null, chosen = null, frame = 0;

  const label = (el) => el.localName + (el.id && !madeUp(el.id) ? `#${el.id}` : goodClasses(el)[0] ? `.${goodClasses(el)[0]}` : '');

  const KINDS = {
    a: 'Link', button: 'Button', p: 'Paragraph', img: 'Image', input: 'Field', textarea: 'Text box', select: 'List box', label: 'Label',
    ul: 'List', ol: 'List', li: 'List item', nav: 'Menu', header: 'Header', footer: 'Footer', main: 'Main area', aside: 'Side area',
    section: 'Section', article: 'Article', form: 'Form', table: 'Table', tr: 'Table row', td: 'Table cell', th: 'Table heading',
    svg: 'Icon', video: 'Video', iframe: 'Embedded page', span: 'Text', body: 'Page', html: 'Page', div: 'Box'
  };
  const kindOf = (el) => (/^h[1-6]$/.test(el.localName) ? 'Heading' : KINDS[el.localName] || el.localName);
  const wordsIn = (el) => (el === document.body || el === document.documentElement ? '' :
    (el.innerText || el.getAttribute('alt') || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')
      .replace(/\s+/g, ' ').trim().slice(0, 40));
  const nameOf = (el) => {
    const text = wordsIn(el);
    return text ? `${kindOf(el)} "${text}"` : `${kindOf(el)} (${label(el)})`;
  };

  /* Places in the page are numbered from <body> down: [2, 0] is the first thing inside its third child. */
  const childrenOf = (el) => [...el.children].filter((c) => !/^(script|style|template|noscript|link|meta)$/.test(c.localName) && c !== host);
  const elementOn = (path) => path.reduce((el, i) => el && childrenOf(el)[i], document.body);
  function pathOf(el) {
    const path = [];
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const i = node.parentElement ? childrenOf(node.parentElement).indexOf(node) : -1;
      if (i < 0) return null;
      path.unshift(i);
    }
    return el && document.body?.contains(el) ? path : null;
  }
  function outline(el, path, open) {
    const kids = childrenOf(el);
    return {
      path, kind: kindOf(el), hint: wordsIn(el) || (el === document.body ? '' : label(el)), kids: kids.length,
      chosen: el === chosen,
      children: open.has(path.join('.')) ? kids.slice(0, 200).map((c, i) => outline(c, [...path, i], open)) : null
    };
  }

  function place(box, el) {
    const r = el?.isConnected ? el.getBoundingClientRect() : null;
    if (!r || (!r.width && !r.height)) { box.style.display = 'none'; return null; }
    box.style.cssText = `display:block;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    return r;
  }
  /* An embedded page swallows the pointer. Frames that also run this script do their own picking and say so.
     The others get a clear shield while picking, so that at least the frame itself can be picked. */
  const reached = new Map(); // window of an embedded page -> the pick it answered
  let pickId = '';
  on(window, 'message', (e) => { if (e.source && typeof e.data?.clickEditPick === 'string') reached.set(e.source, e.data.clickEditPick); });
  const isReached = (frame) => !!pickId && reached.get(frame.contentWindow) === pickId;
  function drawShields() {
    const frames = picking ? [...document.querySelectorAll('iframe, frame')].filter((f) => !isReached(f)) : [];
    while (shields.children.length > frames.length) shields.lastChild.remove();
    while (shields.children.length < frames.length) shields.append(document.createElement('div'));
    frames.forEach((f, i) => place(shields.children[i], f));
  }

  function draw() {
    drawShields();
    place(chosenBox, chosen);
    const r = place(hoverBox, hovered);
    if (r) {
      tag.textContent = `${label(hovered)}  ${Math.round(r.width)} × ${Math.round(r.height)}`;
      tag.style.cssText = `display:block;left:${Math.max(0, r.left)}px;top:${r.top >= 20 ? r.top - 20 : Math.min(r.bottom, innerHeight - 20)}px`;
    } else tag.style.display = 'none';
    frame = requestAnimationFrame(draw);
  }
  function refreshOverlay() {
    const needed = picking || chosen || hovered;
    if (needed && !host.isConnected) document.documentElement.append(host);
    if (needed && !frame) draw();
    if (!needed) { cancelAnimationFrame(frame); frame = 0; host.remove(); }
  }

  /* ---------- Picking ---------- */

  const elementAt = (e) => {
    const el = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x !== host);
    return el && !(/^i?frame$/.test(el.localName) && isReached(el)) ? el : null;
  };
  function setPicking(value) {
    if (picking === value) return;
    picking = value;
    hovered = null;
    refreshOverlay();
    post({ type: 'picking', on: picking });
  }

  // The site inside a frame this script does not run in, or ''.
  function embeddedHost(el) {
    if (!/^i?frame$/.test(el.localName) || isReached(el)) return '';
    try { const u = new URL(el.src); return /^https?:$/.test(u.protocol) ? u.host : ''; } catch { return ''; }
  }

  let wanted = []; // the properties the panel shows
  function describe() {
    if (!chosen?.isConnected) return null;
    const cs = getComputedStyle(chosen);
    const parents = [];
    for (let el = chosen; el; el = el.parentElement) parents.unshift(label(el));
    return {
      label: label(chosen),
      name: nameOf(chosen),
      path: pathOf(chosen),
      text: (chosen.innerText || chosen.alt || '').trim().slice(0, 60),
      parents,
      hasChild: !!chosen.firstElementChild,
      candidates: candidates(chosen),
      embedded: embeddedHost(chosen),
      computed: Object.fromEntries(wanted.map((p) => [p, cs.getPropertyValue(p)]))
    };
  }
  function choose(el) {
    chosen = el;
    refreshOverlay();
    post({ type: 'chosen', info: describe() });
  }

  // While picking, the page must not react to the pointer: no links followed, no menus opened.
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'touchstart', 'touchend']) {
    on(window, type, (e) => {
      if (!picking) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type === 'click') {
        const el = elementAt(e);
        if (el) { setPicking(false); choose(el); }
      }
    }, { capture: true, passive: false });
  }
  on(window, 'pointermove', (e) => { if (picking) hovered = elementAt(e); }, { capture: true });
  on(window, 'pointerout', (e) => { if (picking && !e.relatedTarget) hovered = null; }, { capture: true });
  on(window, 'keydown', (e) => {
    if (!picking || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    setPicking(false);
  }, { capture: true });

  /* ---------- Talking to the panel ---------- */

  let port = null;
  const post = (message) => { try { port?.postMessage(message); } catch { port = null; } };

  const commands = {
    hello: (m) => { wanted = m.props; return { host: siteHost, path: pathNow() }; },
    preview: (m) => { accept(m.doc); return { ok: true }; },
    pick: (m) => {
      if (m.on) {
        pickId = m.id;
        if (window !== window.parent) window.parent.postMessage({ clickEditPick: m.id }, '*');
      }
      setPicking(m.on);
    },
    describe: () => describe(),
    ancestor: (m) => { // m.up steps above the current element
      let el = chosen;
      for (let i = 0; i < m.up && el?.parentElement; i++) el = el.parentElement;
      if (el) choose(el);
    },
    child: () => { if (chosen?.firstElementChild) choose(chosen.firstElementChild); },
    find: (m) => {
      let el = null;
      try { el = document.querySelector(m.selector); } catch { /* not a valid selector here */ }
      if (el) { choose(el); el.scrollIntoView({ block: 'nearest' }); }
      return { found: !!el };
    },
    tree: (m) => (document.body ? outline(document.body, [], new Set(m.open)) : null),
    peek: (m) => { hovered = m.path ? elementOn(m.path) || null : null; refreshOverlay(); },
    select: (m) => {
      const el = elementOn(m.path);
      if (el) { hovered = null; choose(el); el.scrollIntoView({ block: 'nearest' }); }
      return { found: !!el };
    },
    release: () => { chosen = null; hovered = null; refreshOverlay(); }
  };
  const onMessage = (m, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !Object.hasOwn(commands, m.type)) return;
    reply(commands[m.type](m) ?? null);
  };
  const onConnect = (p) => {
    if (p.name !== 'panel') return;
    port = p;
    p.onDisconnect.addListener(() => {
      if (port !== p) return;
      port = null;
      picking = false; chosen = null; hovered = null;
      refreshOverlay();
    });
  };
  chrome.runtime.onMessage.addListener(onMessage);
  chrome.runtime.onConnect.addListener(onConnect);
  chrome.runtime.sendMessage({ type: 'ready' }).catch(() => {}); // an open panel will want to know

  globalThis.__cce = {
    alive: () => { try { return !!chrome.runtime?.id && !life.signal.aborted; } catch { return false; } },
    destroy: () => {
      life.abort();
      keeper.disconnect();
      cancelAnimationFrame(frame);
      host.remove();
      styles.forEach((el) => el.remove());
    }
  };
})();
