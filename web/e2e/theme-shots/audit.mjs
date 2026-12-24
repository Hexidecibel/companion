/**
 * Runs inside the page: the contrast of every visible piece of text as painted
 * (computed colours, opacity, all backgrounds behind it), without knowing
 * anything about the themes. Gradients count with their worst stop, the page
 * texture and glow with every colour in them. Returns what is below its minimum.
 */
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
        under = extremes(stops.every((c) => c[3] === 1) ? next : next.concat(under));
      }
    }
    under = extremes(under);
    memo.set(el, under);
    return under;
  };

  const out = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.nodeValue.trim()) continue;
    const el = node.parentElement;
    if (!el || /^(SCRIPT|STYLE|OPTION)$/.test(el.tagName)) continue;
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
    const old = out.get(key);
    if (!old || worst < old.ratio) out.set(key, { ratio: Math.round(worst * 100) / 100, opacity: Math.round(opacity * 100) / 100, where, text: node.nodeValue.trim().slice(0, 30), color: css.color, backs: backs.map((b) => b.slice(0, 3).map(Math.round).join(',')) });
  }
  return [...out.values()].filter((x) => x.ratio < 4.5).sort((a, b) => a.ratio - b.ratio);
}
