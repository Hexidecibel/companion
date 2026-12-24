/**
 * Font stacks per ThemeSpec.font. The five bundled fonts are Latin only and
 * have names of our own ("Companion ..."): a plain name such as "JetBrains Mono"
 * already stands in the classic stacks and would change those. Letters a bundled
 * font does not have come from the next family in the list, so every stack goes
 * on with system fonts of the same kind. The files are declared in
 * styles/theme-fonts.css; the browser fetches one only when a page uses it.
 */
import type { FontId } from './spec';

const SANS = "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans', sans-serif";
const SERIF = "Georgia, 'Noto Serif', 'Times New Roman', serif";
const MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Monaco, 'Cascadia Code', Consolas, 'Noto Sans Mono', monospace";
const ROUNDED = `ui-rounded, 'SF Pro Rounded', ${SANS}`;
/** Same order as the classic mono stacks: a named font first, so a bare "monospace" never shrinks the text. */
const CODE = `'SF Mono', 'Cascadia Code', Menlo, Monaco, Consolas, ${MONO}`;

export interface FontSet { ui: string; heading: string; mono: string }

export const FONT_SETS: Record<FontId, FontSet> = {
  system: { ui: SANS, heading: SANS, mono: CODE },
  mono: { ui: `'Companion Mono', ${MONO}`, heading: `'Companion Mono', ${MONO}`, mono: `'Companion Mono', ${MONO}` },
  humanist: { ui: `'Companion Humanist', ${SANS}`, heading: `'Companion Humanist', ${SANS}`, mono: CODE },
  serif: { ui: `'Companion Serif', ${SERIF}`, heading: `'Companion Serif', ${SERIF}`, mono: CODE },
  grotesk: { ui: `'Companion Grotesk', ${SANS}`, heading: `'Companion Grotesk', ${SANS}`, mono: CODE },
  rounded: { ui: `'Companion Rounded', ${ROUNDED}`, heading: `'Companion Rounded', ${ROUNDED}`, mono: CODE },
};

/** The names a font value may contain (the first-paint cache is checked against the characters only). */
export const BUNDLED = ['Companion Mono', 'Companion Humanist', 'Companion Serif', 'Companion Grotesk', 'Companion Rounded'];
