/** Development page: any ThemeSpec live, on the page and scoped to cards. docs/themes.md. */
import '../src/styles/variables.css';
import '../src/styles/theme-tokens.css';
import '../src/styles/theme-fonts.css';
import '../src/styles/global.css';
import '../src/styles/flair-tokens.css';
import '../src/styles/flair.css';
import '../src/styles/theme-custom.css';
import samples from '../e2e/theme-shots/samples.json';
import { applyTheme, themeScope } from '../src/themes/apply';
import { compileTheme, type FlairId } from '../src/themes/compile';
import { BUBBLES, COLOR_KEYS, CORNERS, FONTS, MOTIONS, SURFACE_STYLES, TEXTURES, validateSpec, type ThemeSpec } from '../src/themes/spec';
import { randomSpec } from '../src/themes/__tests__/randomSpec';

const $ = (id: string) => document.getElementById(id)!;
const box = $('json') as HTMLTextAreaElement;
let spec = samples[0] as ThemeSpec;
let flair: FlairId = 'full';

// Fixed markup of ours; no text of a spec goes in here.
const DEMO = `
  <div class="msg-bubble msg-bubble-user">Make it use the last forecast we have. Привет, 你好, Ελλάδα.</div>
  <div class="msg-bubble msg-bubble-assistant">It now falls back to <code>yesterday</code> and says so.</div>
  <div class="msg-approval-prompt"><div class="approval-details"><div class="approval-details-title">Bash command</div><div class="approval-details-text">Build again</div></div>
    <div class="msg-options"><button class="msg-option-btn approve">Yes</button><button class="msg-option-btn always">Yes, and always</button><button class="msg-option-btn reject">No</button></div></div>
  <div class="lab-row"><span class="status-dot status-dot-waiting"></span>waiting <span class="status-dot status-dot-red"></span>error <span class="status-dot status-dot-green"></span>done
    <button class="btn-primary">Primary</button><input placeholder="Type here"></div>`;

function element(tag: string, props: Record<string, unknown> = {}, ...children: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

function show(next: unknown, from?: 'json') {
  const ok = validateSpec(next);
  if (!ok) { $('status').textContent = 'Not a valid theme: nothing changed.'; return; }
  spec = ok;
  const t = performance.now();
  const theme = compileTheme(spec);
  const ms = performance.now() - t;
  document.documentElement.dataset.flair = flair;
  applyTheme(theme, flair);
  $('status').textContent = `${spec.name}: ${Object.keys(theme.vars).length} variables in ${ms.toFixed(1)} ms${theme.near.length ? `; accent close to: ${theme.near.join(', ')}` : ''}`;
  if (from !== 'json') box.value = JSON.stringify(spec, null, 2);
  controls();
}

function controls() {
  const button = (label: string, onclick: () => void) => element('button', { type: 'button', className: 'btn-primary', textContent: label, onclick });
  $('pick').replaceChildren(
    button('Random', () => show(randomSpec(Math.random, 1))),
    button('Use in the app', () => {
      localStorage.setItem('companion_theme_spec', JSON.stringify(spec));
      localStorage.setItem('companion_theme', spec.id);
      location.href = import.meta.env.BASE_URL;
    }),
    select('flair', ['off', 'subtle', 'full'], flair, (v) => { flair = v as FlairId; show(spec); }),
  );
  $('colors').replaceChildren(...COLOR_KEYS.map((k) => element('label', { title: k }, element('input', {
    type: 'color', value: spec.colors[k], ariaLabel: k, onchange: (e: Event) => show({ ...spec, colors: { ...spec.colors, [k]: (e.target as HTMLInputElement).value } }),
  }))));
  const lists = { mode: ['dark', 'light'], corners: CORNERS, font: FONTS, texture: TEXTURES, textureStrength: ['0', '1', '2', '3'], surfaceStyle: SURFACE_STYLES, bubbles: BUBBLES, motion: MOTIONS };
  $('lists').replaceChildren(...Object.entries(lists).map(([k, list]) =>
    select(k, list, String(spec[k as keyof ThemeSpec]), (v) => show({ ...spec, [k]: k === 'textureStrength' ? Number(v) : v }))));
}

function select(name: string, list: readonly string[], value: string, change: (v: string) => void) {
  const s = element('select', { onchange: (e: Event) => change((e.target as HTMLSelectElement).value) }, ...list.map((v) => element('option', { value: v, textContent: v }))) as unknown as HTMLSelectElement;
  s.value = value;
  return element('label', {}, `${name} `, s);
}

/** A preview card: the theme on one element, the rest of the page keeps its own. */
function card(s: ThemeSpec) {
  const { className, style, ...attributes } = themeScope(compileTheme(s), 'full');
  const e = element('div', { className: `lab-card ${className}`, innerHTML: DEMO, title: s.name, onclick: () => show(s) });
  for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
  for (const [k, v] of Object.entries(style)) if (k.startsWith('--')) e.style.setProperty(k, v); else Object.assign(e.style, { [k]: v });
  return e;
}

box.oninput = () => {
  try { show(JSON.parse(box.value), 'json'); } catch { $('status').textContent = 'Not JSON.'; }
};
$('view').innerHTML = DEMO;
$('cards').append(...(samples as ThemeSpec[]).map(card), ...Array.from({ length: 12 }, (_, i) => card(randomSpec(Math.random, i))));
show(spec);
