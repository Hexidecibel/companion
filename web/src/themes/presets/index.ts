/** The hand-made themes. Data only (styled.json); the order is the order in the gallery. */
import { validateSpec, type ThemeSpec } from '../spec';
import styled from './styled.json';

export const PRESETS: readonly ThemeSpec[] = styled.map((s) => validateSpec(s)).filter((s) => s !== null);
export const STYLED = PRESETS.filter((s) => s.mode === 'dark');
export const LIGHT = PRESETS.filter((s) => s.mode === 'light');
/** Themes with a scene. Empty until there are scenes; the gallery hides an empty group. */
export const SHOWPIECES: readonly ThemeSpec[] = [];
