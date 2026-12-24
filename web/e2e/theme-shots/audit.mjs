/**
 * Runs inside the page: the contrast of every visible piece of text as painted
 * (computed colours, opacity, all backgrounds behind it), without knowing
 * anything about the themes. Gradients count with their worst stop, the page
 * texture and glow with every colour in them. Returns what is below its minimum
 * (4.5:1; 3:1 for muted text, line numbers and the two terminal blacks; no rule for backgrounds a terminal program chose).
 */
/** Pictures of classic themes in the gallery (.tc[data-classic]) show those themes' own colours, which are frozen: left out. */
export function auditContrast() {
  const parse = (s) => {
    const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?\)/.exec(s);
    return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null;
  };
  const all = (s) => (s.match(/rgba?\([^)]*\)/g) ?? []).map(parse);
  const mix = (t, b, o = 1) => { const a = t[3] * o; return [0, 1, 2].map((i) => t[i] * a + b[i] * (1 - a)).concat(1); };
  const lin = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const extremes = (list) => { const s = [...list].sort((a, b) => lum(a) - lum(b)); return s.length > 2 ? [s[0], s[s.length - 1]] : s; };

  /** All colours that can be behind the contents of this element. */
  const memo = new Map();
  const behind = (el) => {
    if (!el || el === document.documentElement) {
      const body = getComputedStyle(document.body);
      let page = [parse(body.backgroundColor)];
      const glow = getComputedStyle(document.body, '::before');
      const layers = glow.content !== 'none' ? all(glow.backgroundImage) : [];
      if (layers.length) page = page.concat(layers.map((c) => mix(c, page[0])));
      // A scene behind the app: whatever it shows, no pixel is brighter than this.
      const scene = document.documentElement.dataset.themeScene && /#([0-9a-f]{6})/.exec(getComputedStyle(document.documentElement).getPropertyValue('--scene-cap'));
      if (scene) page.push([0, 2, 4].map((i) => parseInt(scene[1].slice(i, i + 2), 16)).concat(1));
      return page;
    }
    if (memo.has(el)) return memo.get(el);
    const css = getComputedStyle(el);
    let under = behind(el.parentElement);
    const color = parse(css.backgroundColor);
    if (color?.[3] && el !== document.body) under = under.map((b) => mix(color, b));
    if (el !== document.body && css.backgroundImage !== 'none' && !/text/.test(css.webkitBackgroundClip)) {
      // Layers: each top-level gradient; an opaque one hides what is below.
      const layers = css.backgroundImage.split(/,\s*(?=(?:repeating-)?(?:linear|radial|conic)-gradient|url)/).reverse();
      for (const layer of layers) {
        const stops = all(layer);
        if (!stops.length) continue;
        const next = stops.flatMap((c) => under.map((b) => mix(c, b)));
        // One strength everywhere is a sheet: nothing shows without it.
        under = extremes(stops.every((c) => c[3] === stops[0][3]) && stops[0][3] > 0.5 ? next : next.concat(under));
      }
    }
    under = extremes(under);
    memo.set(el, under);
    return under;
  };

  const probe = document.body.appendChild(document.createElement('i'));
  const faint = ['--text-muted', '--ansi-0', '--ansi-8'].map((n) => {
    probe.style.color = `var(${n})`;
    return getComputedStyle(probe).color;
  });
  probe.remove();
  const out = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.nodeValue.trim()) continue;
    const el = node.parentElement;
    if (!el || /^(SCRIPT|STYLE|OPTION)$/.test(el.tagName) || el.closest('.tc[data-classic]')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    const css = getComputedStyle(el);
    if (css.visibility !== 'visible') continue;
    let opacity = 1;
    let off = false;
    for (let e = el; e; e = e.parentElement) {
      opacity *= +getComputedStyle(e).opacity;
      if (e.matches(':disabled,[aria-disabled=true]')) off = true;
    }
    if (off || opacity < 0.05) continue;
    const color = parse(css.webkitTextFillColor) ?? parse(css.color);
    let texts = [color];
    if (color[3] === 0 && /text/.test(css.webkitBackgroundClip)) texts = all(css.backgroundImage);
    if (!texts.length || texts[0]?.[3] === 0) continue;
    const backs = behind(el);
    let worst = Infinity;
    for (const t of texts) for (const b of backs) worst = Math.min(worst, ratio(mix(t, b, opacity), b));
    const where = [el, el.parentElement].map((e) => `${e.tagName.toLowerCase()}.${String(e.getAttribute('class') ?? '').split(' ').slice(0, 2).join('.')}`).join(' < ');
    const key = where;
    // Line numbers and muted text may go down to 3:1. A program in the terminal picks its own background colours: not ours.
    const min = el.closest('.rv-gutter, .file-viewer-line-num') || faint.includes(css.color) ? 3 : 4.5;
    const own = el.closest('.terminal-line') && css.backgroundColor !== 'rgba(0, 0, 0, 0)';
    if (own || worst >= min) continue;
    const old = out.get(key);
    if (!old || worst < old.ratio) out.set(key, { ratio: Math.round(worst * 100) / 100, opacity: Math.round(opacity * 100) / 100, where, text: node.nodeValue.trim().slice(0, 30), color: css.color, backs: backs.map((b) => b.slice(0, 3).map(Math.round).join(',')) });
  }
  return [...out.values()].sort((a, b) => a.ratio - b.ratio);
}

/**
 * Runs inside the page: text that is cut off, i.e. sticks out of an ancestor that hides its overflow
 * and shows no ellipsis, or out of the window. Compare with a classic theme: some of it is meant to be.
 */
export function auditClipped() {
  const out = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const el = node.parentElement;
    if (!node.nodeValue.trim() || !el || /^(SCRIPT|STYLE|OPTION)$/.test(el.tagName) || el.closest('.sr-only, .sr-status')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || getComputedStyle(el).visibility !== 'visible') continue;
    const name = () => `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '').split(' ')[0]} < .${String(el.parentElement?.getAttribute('class') ?? '').split(' ')[0]}`;
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const css = getComputedStyle(e);
      if (/auto|scroll/.test(css.overflowX + css.overflowY)) break;
      if (css.overflowX !== 'hidden' && css.overflowX !== 'clip') continue;
      if (css.textOverflow === 'ellipsis' || css.webkitLineClamp !== 'none') break;
      const b = e.getBoundingClientRect();
      if (box.right > b.right + 1.5 || box.left < b.left - 1.5 || box.bottom > b.bottom + 3 || box.top < b.top - 3) { out.add(name()); break; }
    }
    // Text over text of a neighbour: a button or label that no longer fits its row.
    const next = el.nextElementSibling;
    if (next && getComputedStyle(el.parentElement).display.includes('flex') && getComputedStyle(next).position === 'static') {
      const n = next.getBoundingClientRect();
      // What is really painted: text that ends in an ellipsis stops at its own box.
      const right = getComputedStyle(el).overflowX === 'hidden' ? Math.min(box.right, el.getBoundingClientRect().right) : box.right;
      if (n.width && Math.min(box.bottom, n.bottom) - Math.max(box.top, n.top) > 4 && right > n.left + 2 && box.left < n.left) out.add(`${name()} over its neighbour`);
    }
  }
  return [...out];
}
