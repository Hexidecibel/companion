/**
 * Puts a compiled theme on an element, and keeps the copy the first-paint
 * script in index.html reads. The compiler itself is loaded only when a theme
 * needs it. Values go in through style properties one by one, never as CSS text.
 */
import { THEME_CACHE_KEY, THEME_SPEC_KEY } from '../services/storageKeys';
import { loadPart } from '../utils/loadPart';
import type { CompiledTheme, FlairId, ThemeVars } from './compile';
import { validateSpec, type ThemeSpec } from './spec';

export const loadCompiler = () => loadPart(() => import('./compile'));

/** Changes with every change to the compiler or the variables (vite.config.ts), so an old cache is never used. */
export const CACHE_VERSION: string = __THEME_CACHE_VERSION__;

/** Variables other code sets on <html>: not ours to remove. */
const NOT_OURS = /^--(app-height|font-scale|fs-|safe-)/;

/** Everything to set for a Flair level. */
export function themeVars(theme: CompiledTheme, flair: FlairId): ThemeVars {
  return flair === 'off' ? theme.vars : { ...theme.vars, ...theme.flair[flair] };
}

/** For a preview card in React: <div {...themeScope(theme, flair)}>. Its own background, colour and font are set too. */
export function themeScope(theme: CompiledTheme, flair: FlairId) {
  return {
    className: 'theme-custom',
    'data-theme-motion': theme.motion,
    style: {
      ...themeVars(theme, flair),
      backgroundColor: 'var(--bg-primary)', backgroundImage: 'var(--texture-image)', backgroundSize: 'var(--texture-size)',
      color: 'var(--text-primary)', fontFamily: 'var(--font-ui)',
    } as Record<string, string>,
  };
}

export function clearTheme(root: HTMLElement = document.documentElement): void {
  if (!root.classList.contains('theme-custom')) return;
  const names = Array.from({ length: root.style.length }, (_, i) => root.style.item(i));
  for (const n of names) if (n.startsWith('--') && !NOT_OURS.test(n)) root.style.removeProperty(n);
  root.classList.remove('theme-custom');
  delete root.dataset.themeMotion;
  delete root.dataset.themeScene;
}

export function applyTheme(theme: CompiledTheme, flair: FlairId, root: HTMLElement = document.documentElement): void {
  clearTheme(root);
  for (const [name, value] of Object.entries(themeVars(theme, flair))) root.style.setProperty(name, value);
  root.dataset.themeMotion = theme.motion;
  // Opens up headers and gaps (theme-custom.css); the scene itself comes later, from themes/scene.ts.
  if (theme.scene) root.dataset.themeScene = theme.scene.id;
  root.classList.add('theme-custom');
}

export interface ThemeCache {
  v: string;
  id: string;
  /** The stored spec this was made from, as text: if they differ, the cache is of another theme. */
  spec: string;
  motion: string;
  /** Scene id, or '' */
  scene: string;
  vars: ThemeVars;
  flair: { subtle: ThemeVars; full: ThemeVars };
  /** Number of variables per Flair level, so a lost part is noticed. */
  count: Record<FlairId, number>;
}

export function cacheText(theme: CompiledTheme, specText: string): string {
  const n = Object.keys(theme.vars).length;
  const cache: ThemeCache = {
    v: CACHE_VERSION, id: theme.id, spec: specText, motion: theme.motion, scene: theme.scene?.id ?? '', vars: theme.vars, flair: theme.flair,
    count: { off: n, subtle: n + Object.keys(theme.flair.subtle).length, full: n + Object.keys(theme.flair.full).length },
  };
  return JSON.stringify(cache);
}

/** Not synced to the app's own store: it can always be made again. */
export function writeCache(theme: CompiledTheme, spec: ThemeSpec): void {
  try {
    const specText = localStorage.getItem(THEME_SPEC_KEY);
    // Only the saved theme: a preview must not come back after a restart. The saved text may have its keys in another order.
    if (!specText || JSON.stringify(validateSpec(JSON.parse(specText))) !== JSON.stringify(validateSpec(spec))) return;
    localStorage.setItem(THEME_CACHE_KEY, cacheText(theme, specText));
  } catch {
    // full, blocked or damaged: the next start paints Midnight first
  }
}
