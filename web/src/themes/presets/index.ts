/** The hand-made themes. Data only (styled.json, showpieces.json); the order is the order in the gallery. */
import { validateSpec, type ThemeSpec } from '../spec';
import showpieces from './showpieces.json';
import styled from './styled.json';

const read = (list: readonly unknown[]): readonly ThemeSpec[] => list.map((s) => validateSpec(s)).filter((s) => s !== null);
const plain = read(styled);
export const STYLED = plain.filter((s) => s.mode === 'dark');
export const LIGHT = plain.filter((s) => s.mode === 'light');
/** Themes with a scene behind the app (themes/scenes). */
export const SHOWPIECES = read(showpieces);
export const PRESETS: readonly ThemeSpec[] = [...SHOWPIECES, ...plain];
