/** Development page: many themes as gallery cards, numbered. docs/themes.md. */
import '../src/styles/variables.css';
import '../src/styles/theme-tokens.css';
import '../src/styles/theme-fonts.css';
import '../src/styles/global.css';
import '../src/styles/flair-tokens.css';
import '../src/styles/theme-gallery.css';
import { createRoot } from 'react-dom/client';
import { ThemePicture } from '../src/components/themes/ThemeCard';
import { classicLook, specLook, type Look } from '../src/components/themes/look';
import { THEME_PRESETS } from '../src/context/ThemeContext';
import { EndlessFeed, themeLike, type Filter } from '../src/themes/endless';
import { PRESETS } from '../src/themes/presets';
import { threeOf } from '../src/themes/tweak';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => Number(q.get(k) ?? d);
const [from, count, cols] = [num('from', 0), num('count', 30), num('cols', 5)];
let looks: { look: Look; note: string }[];
// Answers of the AI (daemon/scripts/theme-probe.js), as the app would show them: a row of three per description.
const described = (window as unknown as { __described?: { description: string; themes?: unknown[]; error?: string }[] }).__described;
if (described) {
  looks = [];
} else if (q.has('presets')) {
  looks = [...PRESETS.map(specLook), ...THEME_PRESETS.map(classicLook)].map((look) => ({ look, note: look.description }));
} else if (q.has('like')) {
  const base = PRESETS.find((p) => p.id === q.get('like'))!;
  looks = [{ look: specLook(base), note: 'the base' }, ...Array.from({ length: count - 1 }, (_, i) => ({ look: specLook(themeLike(base, i)), note: '' }))];
} else {
  const feed = new EndlessFeed(num('seed', 1), (q.get('filter')?.split(',') ?? []) as Filter[]);
  looks = Array.from({ length: count }, (_, i) => {
    const t = feed.get(from + i);
    return { look: specLook(t.spec), note: `${t.family} / ${t.spec.texture}${t.spec.textureStrength} / ${t.spec.font}` };
  });
}
const sheet = document.getElementById('sheet')!;
sheet.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
if (described) sheet.style.gridTemplateColumns = '150px repeat(3, 250px) 24px 150px repeat(3, 250px)';
createRoot(sheet).render(described ? described.flatMap((r, i) => {
  const three = threeOf(r.themes);
  return [
    <div className="cell" key={`${i}`} style={{ font: '600 14px/19px sans-serif', alignSelf: 'center', overflowWrap: 'anywhere' }}>{r.description}{three.length ? '' : `: ${r.error}`}</div>,
    ...[0, 1, 2].map((k) => (
      <div className="cell" key={`${i}-${k}`}>{three[k] && <><ThemePicture look={specLook(three[k])} /><p><b>{three[k].name}</b> {three[k].scene ?? three[k].texture} / {three[k].font}</p></>}</div>
    )),
    ...(i % 2 ? [] : [<span key={`${i}-gap`} />]),
  ];
}) : looks.map(({ look, note }, i) => (
  <div className="cell" key={look.id}><ThemePicture look={look} /><p><b>{from + i + 1}</b> {look.name} <span>{note}</span></p></div>
)));
