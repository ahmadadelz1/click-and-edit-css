/* What the Style tab offers. Adding a property means adding a line here.
   type: color | length | choice | text | image | shadow | sides
   unit: added when a plain number is typed. range: shows a slider. */
const choices = (...list) => list.map((v) => (Array.isArray(v) ? v : [v, v[0].toUpperCase() + v.slice(1).replaceAll('-', ' ')]));

export const FONTS = [
  'Arial, sans-serif', 'Helvetica, Arial, sans-serif', 'Verdana, sans-serif', 'Tahoma, sans-serif', 'Trebuchet MS, sans-serif',
  'Segoe UI, sans-serif', 'system-ui, sans-serif', 'Georgia, serif', 'Times New Roman, serif', 'Garamond, serif',
  'Palatino, serif', 'Courier New, monospace', 'Consolas, monospace', 'Impact, sans-serif', 'Brush Script MT, cursive'
];

export const SECTIONS = [
  { title: 'Text', open: true, fields: [
    { prop: 'color', label: 'Color', type: 'color' },
    { prop: 'font-size', label: 'Size', type: 'length', unit: 'px', range: [8, 96] },
    { prop: 'font-weight', label: 'Weight', type: 'choice', options: choices(['100', 'Thin'], ['300', 'Light'], ['400', 'Normal'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['900', 'Black']) },
    { prop: 'font-family', label: 'Font', type: 'text', list: 'fonts' },
    { prop: 'text-align', label: 'Align', type: 'choice', options: choices(['start', 'Automatic'], 'left', 'center', 'right', 'justify') },
    { prop: 'line-height', label: 'Line height', type: 'length', unit: '', step: 0.1 },
    { prop: 'letter-spacing', label: 'Letter spacing', type: 'length', unit: 'px', range: [-2, 20], step: 0.5 },
    { prop: 'font-style', label: 'Slant', type: 'choice', options: choices('normal', 'italic') },
    { prop: 'text-decoration-line', label: 'Line', type: 'choice', options: choices('none', 'underline', 'line-through', 'overline') },
    { prop: 'text-transform', label: 'Letter case', type: 'choice', options: choices('none', ['uppercase', 'UPPERCASE'], ['lowercase', 'lowercase'], ['capitalize', 'Capitalize']) }
  ] },
  { title: 'Background', open: true, fields: [
    { prop: 'background-color', label: 'Color', type: 'color' },
    { prop: 'background-image', label: 'Image link', type: 'image' },
    { prop: 'background-size', label: 'Image size', type: 'choice', options: choices(['auto', 'Original'], ['cover', 'Fill the area'], ['contain', 'Fit inside']) },
    { prop: 'background-position', label: 'Image position', type: 'choice', options: choices(['0% 0%', 'Top left'], ['50% 50%', 'Center'], ['50% 0%', 'Top'], ['50% 100%', 'Bottom'], ['0% 50%', 'Left'], ['100% 50%', 'Right']) },
    { prop: 'background-repeat', label: 'Image repeat', type: 'choice', options: choices(['repeat', 'Tile'], ['no-repeat', 'Once'], ['repeat-x', 'Across'], ['repeat-y', 'Down']) }
  ] },
  { title: 'Spacing', open: true, fields: [{ type: 'sides' }] },
  { title: 'Size', fields: [
    { prop: 'width', label: 'Width', type: 'length', unit: 'px' },
    { prop: 'height', label: 'Height', type: 'length', unit: 'px' },
    { prop: 'min-width', label: 'Min width', type: 'length', unit: 'px' },
    { prop: 'max-width', label: 'Max width', type: 'length', unit: 'px' },
    { prop: 'min-height', label: 'Min height', type: 'length', unit: 'px' },
    { prop: 'max-height', label: 'Max height', type: 'length', unit: 'px' },
    { prop: 'overflow', label: 'Overflow', type: 'choice', options: choices(['visible', 'Show'], ['hidden', 'Cut off'], ['auto', 'Scroll']) }
  ] },
  { title: 'Border', fields: [
    { prop: 'border-width', label: 'Width', type: 'length', unit: 'px', range: [0, 20] },
    { prop: 'border-style', label: 'Style', type: 'choice', options: choices('none', 'solid', 'dashed', 'dotted', 'double') },
    { prop: 'border-color', label: 'Color', type: 'color' },
    { prop: 'border-radius', label: 'Round corners', type: 'length', unit: 'px', range: [0, 80] }
  ] },
  { title: 'Shadow and opacity', fields: [
    { prop: 'box-shadow', label: 'Box shadow', type: 'shadow' },
    { prop: 'text-shadow', label: 'Text shadow', type: 'shadow' },
    { prop: 'opacity', label: 'Opacity', type: 'length', unit: '', range: [0, 1], step: 0.05 }
  ] },
  { title: 'Layout', fields: [
    { prop: 'display', label: 'Display', type: 'choice', options: choices('block', 'inline', 'inline-block', 'flex', 'grid', ['none', 'Hidden']) },
    { prop: 'position', label: 'Position', type: 'choice', options: choices(['static', 'Normal'], 'relative', 'absolute', 'fixed', 'sticky') },
    { prop: 'top', label: 'Top', type: 'length', unit: 'px' },
    { prop: 'right', label: 'Right', type: 'length', unit: 'px' },
    { prop: 'bottom', label: 'Bottom', type: 'length', unit: 'px' },
    { prop: 'left', label: 'Left', type: 'length', unit: 'px' },
    { prop: 'z-index', label: 'Stack order', type: 'length', unit: '' }
  ] }
];

export const SIDES = ['top', 'right', 'bottom', 'left'];
export const SIDE_PROPS = ['margin', 'padding'].flatMap((box) => SIDES.map((side) => `${box}-${side}`));
export const PROPS = [...SECTIONS.flatMap((s) => s.fields.map((f) => f.prop).filter(Boolean)), ...SIDE_PROPS];
