/* Runs inside the page: applies the saved CSS, and lets the panel pick and inspect elements.
   It is injected both by a click on the toolbar icon and, on allowed sites, at the start of each page load. */
(() => {
  if (globalThis.__asob?.alive()) return;
  globalThis.__asob?.destroy(); // left over from before the extension was reloaded

  const M = AsobModel;
  const life = new AbortController();
  const on = (target, type, fn, options) => target.addEventListener(type, fn, { ...options, signal: life.signal });

  /* ---------- Applying saved CSS ---------- */

  let doc = null;
  // The user's own CSS gets its own element, so a mistake in it cannot break the visual edits.
  const styles = ['edits', 'custom'].map((name) => {
    const el = document.createElement('style');
    el.dataset.asSeenOnBrowser = name;
    return el;
  });

  function render() {
    const live = doc && doc.enabled;
    const css = live ? [M.toCss(doc, location.pathname), M.customCss(doc, location.pathname)] : ['', ''];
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

  const storageKey = M.key(location.host);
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

  let lastPath = location.pathname;
  const onMoved = () => {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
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
      #hover { outline: 2px dashed #e4432d; background: rgb(228 67 45 / .08); }
      #chosen { outline: 2px solid #e4432d; }
      #tag { background: #e4432d; color: #fff; font: 600 11px/18px system-ui, sans-serif; padding: 0 6px;
             white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }
    </style>
    <div id="chosen"></div><div id="hover"></div><div id="tag"></div>`;
  const [chosenBox, hoverBox, tag] = ['chosen', 'hover', 'tag'].map((id) => shadow.getElementById(id));

  let picking = false, hovered = null, chosen = null, frame = 0;

  const label = (el) => el.localName + (el.id && !madeUp(el.id) ? `#${el.id}` : goodClasses(el)[0] ? `.${goodClasses(el)[0]}` : '');

  function place(box, el) {
    const r = el?.isConnected ? el.getBoundingClientRect() : null;
    if (!r || (!r.width && !r.height)) { box.style.display = 'none'; return null; }
    box.style.cssText = `display:block;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    return r;
  }
  function draw() {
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
    const el = document.elementFromPoint(e.clientX, e.clientY);
    return el && el !== host ? el : null;
  };
  function setPicking(value) {
    if (picking === value) return;
    picking = value;
    hovered = null;
    refreshOverlay();
    post({ type: 'picking', on: picking });
  }

  let wanted = []; // the properties the panel shows
  function describe() {
    if (!chosen?.isConnected) return null;
    const cs = getComputedStyle(chosen);
    const parents = [];
    for (let el = chosen; el; el = el.parentElement) parents.unshift(label(el));
    return {
      label: label(chosen),
      text: (chosen.innerText || chosen.alt || '').trim().slice(0, 60),
      parents,
      hasChild: !!chosen.firstElementChild,
      candidates: candidates(chosen),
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
    hello: (m) => { wanted = m.props; return { host: location.host, path: location.pathname, protocol: location.protocol }; },
    preview: (m) => { accept(m.doc); return { ok: true }; },
    pick: (m) => { setPicking(m.on); },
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

  globalThis.__asob = {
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
