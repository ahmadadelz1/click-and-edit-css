/* The inputs in the Style tab. Each builder returns { el, props, update(values, force) }.
   `change(props)` is called with CSS values; '' means "go back to the site's own style". */
import { FONTS, SIDES } from './fields.js';

const { cleanValue, parseShadow, formatShadow } = AsobModel;

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.filter((c) => c != null));
  return el;
}

document.getElementById('fonts').append(...FONTS.map((f) => h('option', { value: f })));

const pixel = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
// Any CSS color, including oklch() and color-mix(), as [r, g, b, a 0..1].
export function toRgba(color) {
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = '#000';
  pixel.fillStyle = color;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
  return [r, g, b, Math.round((a / 255) * 100) / 100];
}
const toHex = (color) => `#${toRgba(color).slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('')}`;
// The browser's color picker has no transparency, so a see-through color keeps the amount it had.
function withAlphaOf(old, hex) {
  const a = toRgba(old)[3];
  if (a === 0 || a === 1) return hex;
  const [r, g, b] = toRgba(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

const setText = (input, value, force) => {
  if (force || document.activeElement !== input) { input.value = value; input.classList.remove('invalid'); }
};
const trimNumber = (n) => String(Math.round(n * 1000) / 1000);

// A text box that previews while you type, flags what CSS would refuse, and steps with the arrow keys.
function cssInput({ prop, unit, step = 1, list, label, change, parse = (v) => v }) {
  const send = () => {
    let v = input.value.trim();
    if (unit != null && /^[-+]?(\d+\.?\d*|\.\d+)$/.test(v)) v = Number(v) + (Number(v) === 0 ? '' : unit);
    v = v && parse(v);
    const ok = !v || (cleanValue(v) && CSS.supports(prop, v));
    input.classList.toggle('invalid', !ok);
    if (ok) change({ [prop]: v });
  };
  const input = h('input', {
    type: 'text', list, spellcheck: false, autocomplete: 'off', 'aria-label': label, 'data-prop': prop,
    oninput: send,
    onkeydown: (e) => {
      if (unit == null || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const m = input.value.trim().match(/^([-+]?[\d.]+)(.*)$/);
      const start = m ? Number(m[1]) : 0;
      e.preventDefault();
      input.value = trimNumber(start + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)) + (m ? m[2] : unit);
      send();
    }
  });
  return input;
}

// Label, control and a button that takes the edit away again.
function row(field, change, control, update) {
  const reset = h('button', {
    className: 'reset', title: `Undo the change to ${field.label.toLowerCase()}`, 'aria-label': `Undo the change to ${field.label.toLowerCase()}`,
    onclick: () => change({ [field.prop]: '' }, { force: true })
  }, '×');
  const el = h('div', { className: 'row' }, h('span', { className: 'label' }, field.label, reset), control);
  return {
    el, props: [field.prop],
    update(values, force) {
      el.classList.toggle('edited', field.prop in values.edited);
      update(values.edited[field.prop] ?? values.computed[field.prop] ?? '', values, force);
    }
  };
}

const builders = {
  text(field, change) {
    const input = cssInput({ ...field, change });
    return row(field, change, input, (v, _, force) => setText(input, v, force));
  },

  image(field, change) {
    const input = cssInput({
      ...field, change,
      parse: (v) => (/^[a-z-]+\(|^none$/i.test(v) ? v : `url("${v.replace(/["\\\n]/g, encodeURIComponent)}")`)
    });
    input.placeholder = 'https://…';
    return row(field, change, input, (v, _, force) => {
      setText(input, v === 'none' ? '' : v.replace(/^url\("([^"]*)"\)$/, '$1'), force);
    });
  },

  color(field, change) {
    let now = '#000';
    const text = cssInput({ ...field, change });
    const swatch = h('input', {
      type: 'color', 'aria-label': `${field.label} picker`, 'data-swatch': field.prop,
      oninput: () => change({ [field.prop]: withAlphaOf(now, swatch.value) })
    });
    return row(field, change, h('div', { className: 'control' }, swatch, text), (v, _, force) => {
      now = v;
      if (document.activeElement !== swatch || force) swatch.value = toHex(v);
      setText(text, toRgba(v)[3] === 1 ? toHex(v) : v === 'rgba(0, 0, 0, 0)' ? 'transparent' : v, force);
    });
  },

  length(field, change) {
    const text = cssInput({ ...field, change });
    if (!field.range) return row(field, change, text, (v, _, force) => setText(text, v, force));
    const slider = h('input', {
      type: 'range', min: field.range[0], max: field.range[1], step: field.step || 1, 'aria-label': `${field.label} slider`, 'data-slider': field.prop,
      oninput: () => {
        const v = slider.value + field.unit;
        text.value = v;
        change({ [field.prop]: v });
      }
    });
    return row(field, change, h('div', { className: 'control' }, slider, text), (v, values, force) => {
      setText(text, v, force);
      if (document.activeElement !== slider || force) slider.value = parseFloat(values.computed[field.prop]) || 0;
    });
  },

  choice(field, change) {
    const select = h('select', {
      'aria-label': field.label, 'data-prop': field.prop,
      onchange: () => change({ [field.prop]: select.value })
    }, ...field.options.map(([value, name]) => h('option', { value }, name)));
    const extra = h('option', {});
    return row(field, change, select, (v) => {
      // The site may use a value that is not in the short list. Show it rather than a wrong one.
      if (field.options.some(([value]) => value === v)) extra.remove();
      else { extra.value = v; extra.textContent = v; select.append(extra); }
      select.value = v;
    });
  },

  shadow(field, change) {
    const isText = field.prop === 'text-shadow';
    const presets = {
      none: 'none',
      soft: isText ? '0px 1px 2px rgba(0, 0, 0, 0.25)' : '0px 2px 8px 0px rgba(0, 0, 0, 0.15)',
      medium: isText ? '0px 2px 4px rgba(0, 0, 0, 0.4)' : '0px 6px 18px 0px rgba(0, 0, 0, 0.22)',
      strong: isText ? '2px 3px 0px rgba(0, 0, 0, 0.6)' : '0px 14px 36px 0px rgba(0, 0, 0, 0.35)'
    };
    let now = null;
    const select = h('select', {
      'aria-label': field.label, 'data-prop': field.prop,
      onchange: () => change({ [field.prop]: presets[select.value] })
    }, ...['none', 'soft', 'medium', 'strong'].map((k) => h('option', { value: k }, k[0].toUpperCase() + k.slice(1))),
    h('option', { value: 'custom', disabled: true }, 'Custom'));
    const send = (patch) => change({ [field.prop]: formatShadow({ ...now, ...patch }, isText) });
    const parts = [['x', 'Across'], ['y', 'Down'], ['blur', 'Blur'], ...(isText ? [] : [['spread', 'Spread']])].map(([key, name]) => {
      const input = h('input', {
        type: 'text', inputMode: 'numeric', 'aria-label': `${field.label} ${name.toLowerCase()}`,
        oninput: () => { const n = parseFloat(input.value); if (now && Number.isFinite(n)) send({ [key]: n }); },
        onkeydown: (e) => {
          if (!now || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          input.value = (parseFloat(input.value) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1);
          send({ [key]: Number(input.value) });
        }
      });
      return { key, input, el: h('label', {}, name, input) };
    });
    const swatch = h('input', {
      type: 'color', 'aria-label': `${field.label} color`,
      oninput: () => { if (now) send({ color: withAlphaOf(now.color, swatch.value) }); }
    });
    const inset = h('input', { type: 'checkbox', onchange: () => { if (now) send({ inset: inset.checked }); } });
    const box = h('div', { className: 'shadow-parts' }, ...parts.map((p) => p.el), h('label', {}, 'Color', h('br'), swatch),
      isText ? null : h('label', {}, 'Inside', h('br'), inset));
    const r = row(field, change, select, (v, _, force) => {
      now = parseShadow(v);
      box.hidden = !now;
      select.value = Object.keys(presets).find((k) => presets[k] === v) || (now ? 'custom' : 'none');
      if (!now) return;
      for (const p of parts) setText(p.input, trimNumber(now[p.key]), force);
      swatch.value = toHex(now.color);
      inset.checked = now.inset;
    });
    return { ...r, el: h('div', {}, r.el, box) };
  },

  sides(field, change) {
    const together = h('input', { type: 'checkbox' });
    const inputs = [];
    const box = (name, inside) => h('div', { className: `box ${name}` },
      h('span', { className: 'name' }, name === 'margin' ? 'Outside' : 'Inside'),
      ...SIDES.map((side) => {
        const prop = `${name}-${side}`;
        const input = cssInput({
          prop, unit: 'px', label: `Space ${name === 'margin' ? 'outside' : 'inside'}, ${side}`,
          change: (p) => change(together.checked ? Object.fromEntries(SIDES.map((s) => [`${name}-${s}`, p[prop]])) : p)
        });
        input.classList.add(`at-${side}`);
        inputs.push({ prop, input });
        return input;
      }), inside);
    const el = h('div', {},
      box('margin', box('padding', h('span', { className: 'core' }, 'Content'))),
      h('label', { className: 'check' }, together, ' Change all four sides together'));
    return {
      el, props: inputs.map((i) => i.prop),
      update(values, force) {
        for (const { prop, input } of inputs) {
          input.classList.toggle('edited', prop in values.edited);
          setText(input, (values.edited[prop] ?? values.computed[prop] ?? '').replace(/^(-?[\d.]+)px$/, '$1'), force);
        }
      }
    };
  }
};

export const buildControl = (field, change) => builders[field.type](field, change);
