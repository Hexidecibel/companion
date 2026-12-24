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

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => Number(q.get(k) ?? d);
const [from, count, cols] = [num('from', 0), num('count', 30), num('cols', 5)];
let looks: { look: Look; note: string }[];
if (q.has('presets')) {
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
createRoot(sheet).render(looks.map(({ look, note }, i) => (
  <div className="cell" key={look.id}><ThemePicture look={look} /><p><b>{from + i + 1}</b> {look.name} <span>{note}</span></p></div>
)));
