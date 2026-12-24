/**
 * Proves that the six classic themes still get the same CSS as an older commit:
 *
 *   node scripts/check-classic-css.mjs [base-ref] [--verbose]     (default base: 4efc14c, before Themes 2)
 *
 * Every declaration of every stylesheet, in every state and media query (so also
 * hover, focus, disabled, dialogs and screens no screenshot shows), is resolved
 * with the variables of each theme x Flair level and compared with the base.
 * Declarations that are new must be no-ops (NO_OPS), except in rules that only
 * match below .theme-custom, which the classic themes never have. Inline colours in the
 * components are compared the same way. Exit 1 on any difference.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '4efc14c';
const VERBOSE = process.argv.includes('--verbose');
const THEMES = ['midnight', 'ocean', 'forest', 'warm', 'rose', 'graphite'];
const FLAIRS = ['off', 'subtle', 'full'];

/** New declarations that change nothing: property -> values allowed once resolved. */
const NO_OPS = {
  'box-shadow': ['none'],
  border: ['none'],
  'background-image': ['none'],
  'background-size': ['auto'],
};
const INHERITED = new Set(['font-family', 'color', 'font']);

const git = (...args) => execFileSync('git', args, { cwd: WEB, encoding: 'utf8', maxBuffer: 1 << 26 });
const show = (path) => git('show', `${BASE}:./${path}`);

function load(names, read) {
  return new Map(names.map((n) => [n, postcss.parse(read(n), { from: n })]));
}
const isCss = (f) => f.endsWith('.css');
const baseNames = git('ls-tree', '--name-only', BASE, 'src/styles/').split('\n').filter(isCss).map((p) => p.split('/').pop());
// The theme gallery is a new part of the app: left out, as long as it styles nothing but itself (and the app while its bar is open).
const GALLERY = 'theme-gallery.css';
postcss.parse(readFileSync(join(WEB, 'src/styles', GALLERY), 'utf8')).walkRules((r) => {
  for (const sel of r.selectors) if (!/^(:root\[data-theme-bar\]|\.(tg|tc|tb|ts|sr-status)(?![a-z]))/.test(sel)) throw new Error(`${GALLERY} styles something else: ${sel}`);
});
const nowNames = readdirSync(join(WEB, 'src/styles')).filter((f) => isCss(f) && f !== GALLERY);
const base = load(baseNames, (n) => show(`src/styles/${n}`));
const now = load(nowNames, (n) => readFileSync(join(WEB, 'src/styles', n), 'utf8'));
// The file viewer's highlight.js theme became our own file.
if (!base.has('code.css') && now.has('code.css')) {
  base.set('code.css', postcss.parse(readFileSync(join(WEB, 'node_modules/highlight.js/styles/github-dark.css'), 'utf8')));
}

/** `:root...` compound that applies to <html> with this theme and flair -> specificity, else -1. */
function rootMatch(sel, theme, flair) {
  if (!/^:root[^\s>+~]*$/.test(sel)) return -1;
  let rest = sel.slice(5);
  let weight = 1;
  const eat = (re, ok) => {
    let m;
    while ((m = re.exec(rest))) {
      rest = rest.replace(m[0], '');
      weight++;
      if (!ok(m[1])) return false;
    }
    return true;
  };
  if (!eat(/:not\(\[data-flair="(\w+)"\]\)/, (v) => v !== flair)) return -1;
  if (!eat(/\[data-flair="(\w+)"\]/, (v) => v === flair)) return -1;
  if (!eat(/\[data-flair\]/, () => true)) return -1;
  if (!eat(/\.theme-([\w-]+)/, (v) => v === theme)) return -1;
  return rest ? -1 : weight;
}

function rootEnv(files, theme, flair) {
  const env = new Map();
  const weight = new Map();
  // Same order as main.tsx imports: the generated tokens after the plain ones.
  const order = [...files.keys()].sort((a, b) => (a === 'flair-tokens.css') - (b === 'flair-tokens.css'));
  for (const name of order) {
    files.get(name).walkRules((rule) => {
      if (rule.parent.type !== 'root') return;
      const w = Math.max(...rule.selectors.map((s) => rootMatch(s, theme, flair)));
      if (w < 0) return;
      rule.each((d) => {
        if (d.type !== 'decl' || !d.prop.startsWith('--') || w < (weight.get(d.prop) ?? 0)) return;
        env.set(d.prop, d.value);
        weight.set(d.prop, w);
      });
    });
  }
  return env;
}

/** Variables some element (not :root) or script sets: kept as they are. */
const local = new Set(['--app-height']);
for (const files of [base, now]) {
  for (const root of files.values()) {
    root.walkAtRules('property', (r) => local.add(r.params));
    root.walkDecls(/^--/, (d) => {
      if (!(d.parent.selectors ?? []).every((s) => /^:root[^\s>+~]*$/.test(s))) local.add(d.prop);
    });
  }
}

/** Local names with one value everywhere (--h-border, --rv-text) are aliases: looked through. */
const aliases = new Map();
for (const files of [base, now]) {
  const values = new Map();
  for (const root of files.values()) {
    root.walkDecls(/^--/, (d) => { if (local.has(d.prop)) values.set(d.prop, (values.get(d.prop) ?? new Set()).add(d.value)); });
  }
  aliases.set(files, new Map([...values].filter(([, v]) => v.size === 1).map(([n, v]) => [n, [...v][0]])));
}

const UNSET = '<unset>';
function resolve(value, env) {
  let out = '';
  let i = 0;
  while (i < value.length) {
    const at = value.indexOf('var(', i);
    if (at < 0) return out + value.slice(i);
    out += value.slice(i, at);
    let depth = 1;
    let end = at + 4;
    let comma = -1;
    for (; depth; end++) {
      if (value[end] === '(') depth++;
      else if (value[end] === ')') depth--;
      else if (value[end] === ',' && depth === 1 && comma < 0) comma = end;
    }
    const name = value.slice(at + 4, comma < 0 ? end - 1 : comma).trim();
    const fallback = comma < 0 ? null : resolve(value.slice(comma + 1, end - 1).trim(), env);
    if (env.has(name)) out += resolve(env.get(name), env);
    else if (local.has(name)) out += `var(${name}${fallback === null ? '' : `, ${fallback}`})`;
    else out += fallback ?? UNSET;
    i = end;
  }
  return out;
}

const hex = (h) => {
  const s = h.length < 5 ? [...h].map((c) => c + c).join('') : h;
  const n = [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
  return `rgba(${n.join(',')},${s.length > 6 ? +(parseInt(s.slice(6), 16) / 255).toFixed(3) : 1})`;
};
function normal(value) {
  return value.toLowerCase().replace(/\s+/g, ' ').replace(/\s*([(),/])\s*/g, '$1').trim()
    .replace(/#([0-9a-f]{3,8})\b/g, (_, h) => hex(h))
    .replace(/rgba?\(([\d.]+),([\d.]+),([\d.]+)(?:,([\d.]+))?\)/g, (_, r, g, b, a) => `rgba(${r},${g},${b},${a === undefined ? 1 : Number(a)})`)
    .replace(/(^|[ ,(])(white|black)(?=$|[ ,)])/g, (_, p, c) => p + (c === 'white' ? 'rgba(255,255,255,1)' : 'rgba(0,0,0,1)'));
}
function computed(prop, value, env) {
  const v = resolve(value, env);
  // An unset variable makes the whole declaration behave like inherit / initial.
  if (v.includes(UNSET)) return INHERITED.has(prop) ? 'inherit' : UNSET;
  return normal(v);
}

/** Rule key -> declarations, in order. */
function flatten(root) {
  const rules = new Map();
  root.walkDecls((d) => {
    const path = [];
    for (let p = d.parent; p && p.type !== 'root'; p = p.parent) {
      path.unshift((p.selector ?? `@${p.name} ${p.params}`).replace(/\s+/g, ' ').trim());
    }
    const key = path.join(' { ');
    if (!rules.has(key)) rules.set(key, []);
    rules.get(key).push(d);
  });
  return rules;
}

let bodyFont = 'inherit';
base.get('global.css').walkRules('body', (r) => r.walkDecls('font-family', (d) => { bodyFont = d.value; }));

const problems = new Set();
const additions = new Set();
let compared = 0;
const envs = THEMES.flatMap((t) => FLAIRS.map((f) => ({ id: `${t}/${f}`, base: new Map([...aliases.get(base), ...rootEnv(base, t, f)]), now: new Map([...aliases.get(now), ...rootEnv(now, t, f)]) })));

for (const [file, was] of base) {
  const is = now.get(file);
  if (!is) { problems.add(`${file}: gone`); continue; }
  const before = flatten(was);
  const after = flatten(is);
  const order = [...after.keys()].filter((k) => before.has(k));
  [...before.keys()].filter((k) => after.has(k)).forEach((k, i) => { if (order[i] !== k) problems.add(`${file}: rule order changed at ${k}`); });
  for (const [key, decls] of before) {
    const left = [...(after.get(key) ?? [])];
    // :root variables are compared by their final value below.
    const rootOnly = key.split(',').every((s) => /^:root[^\s>+~]*$/.test(s.trim()));
    for (const d of decls) {
      if (rootOnly && d.prop.startsWith('--')) continue;
      const i = left.findIndex((x) => x.prop === d.prop);
      if (i < 0) { problems.add(`${file}: ${key} lost "${d.prop}: ${d.value}"`); continue; }
      // Everything skipped over was added in between.
      left.splice(0, i + 1).slice(0, -1).forEach((x) => added(file, key, x));
      const m = after.get(key)[after.get(key).length - left.length - 1];
      for (const env of envs) {
        compared++;
        const a = computed(d.prop, d.value, env.base);
        const b = computed(d.prop, m.value, env.now);
        if (a !== b || !!d.important !== !!m.important) problems.add(`${file}: ${key} ${d.prop} [${env.id}]\n    was ${a}\n    is  ${b}`);
      }
    }
    if (!rootOnly) left.forEach((x) => added(file, key, x));
  }
  for (const [key, decls] of after) if (!before.has(key)) decls.forEach((x) => added(file, key, x));
}
for (const [file, root] of now) {
  if (base.has(file)) continue;
  for (const [key, decls] of flatten(root)) if (key !== ':root') decls.forEach((x) => added(file, key, x));
}
function classicUses(text) {
  return [...now].some(([f, root]) => !['theme-fonts.css', 'theme-custom.css'].includes(f) && root.toString().includes(text));
}
function customOnly(key) { return key.split(' { ').pop().split(',').every((s) => /\.theme-custom(?![\w-])/.test(s)); }
function added(file, key, d) {
  if (customOnly(key)) return;
  // Fonts and movements under names no classic rule uses.
  if (file === 'theme-fonts.css' && key === '@font-face' && !classicUses('Companion ')) return;
  const frames = file === 'theme-custom.css' && /^@keyframes (theme-[\w-]+) \{/.exec(key);
  if (frames && !classicUses(frames[1])) return;
  const values = new Set(envs.map((e) => computed(d.prop, d.value, e.now)));
  const heading = d.prop === 'font-family' && key === 'h1, h2, h3' && [...values].every((v) => v === computed('font-family', bodyFont, envs[0].base));
  if (heading || [...values].every((v) => NO_OPS[d.prop]?.includes(v))) additions.add(`${file}: ${key} { ${d.prop}: ${d.value} }`);
  else problems.add(`${file}: ${key} has a new "${d.prop}: ${d.value}" = ${[...values].join(' | ')}`);
}

// Variables: same final value, and no name that used to be unset may come to life.
const usedUnset = new Set();
for (const root of base.values()) {
  root.walkDecls((d) => {
    for (const [, n] of d.value.matchAll(/var\((--[\w-]+)/g)) if (!local.has(n) && envs.every((e) => !e.base.has(n))) usedUnset.add(n);
  });
}
for (const env of envs) {
  for (const [name, value] of env.base) {
    compared++;
    if (!env.now.has(name)) {
      const still = [...now.entries()].some(([, r]) => r.toString().includes(`var(${name}`));
      if (still) problems.add(`${name} is gone but used`);
      continue;
    }
    const a = computed('--', value, env.base);
    const b = computed('--', env.now.get(name), env.now);
    if (a !== b) problems.add(`${name} [${env.id}]\n    was ${a}\n    is  ${b}`);
  }
}

// Components: the changed lines must be equal once the variables are filled in.
const env = envs[0];
const code = (s, e) => normal(resolve(s, e)).replaceAll(UNSET, 'inherit').replace(/(borderradius ?[:=] ?)'(\d+)px'/g, '$1$2');
const changed = git('diff', '--name-only', '--relative', BASE, '--', 'src/').split('\n').filter((f) => f.endsWith('.tsx') && !f.includes('__tests__'));
let inline = 0;
for (const f of changed) {
  let old;
  try { old = show(f).split('\n'); } catch { continue; }
  const cur = readFileSync(join(WEB, f), 'utf8').split('\n');
  if (old.length !== cur.length) { if (VERBOSE) console.log(`${f}: lines added or removed, not compared`); continue; }
  old.forEach((line, i) => {
    if (line === cur[i] || !/var\(--/.test(cur[i] + line)) return;
    inline++;
    if (code(line, env.base) !== code(cur[i], env.now)) problems.add(`${f}:${i + 1}\n    was ${line.trim()}\n    is  ${cur[i].trim()}`);
  });
}

if (VERBOSE) [...additions].forEach((a) => console.log(`no-op added  ${a}`));
[...problems].slice(0, 60).forEach((p) => console.log(p));
const revived = [...usedUnset].filter((n) => env.now.has(n));
console.log(`${compared} values compared in ${envs.length} theme x flair combinations, ${inline} inline style lines, ${additions.size} no-op additions, ${problems.size} differences`);
if (usedUnset.size) console.log(`never defined, so no effect (kept that way): ${[...usedUnset].filter((n) => !revived.includes(n)).join(', ')}; now defined: ${revived.join(', ') || 'none'}`);
process.exit(problems.size ? 1 : 0);
