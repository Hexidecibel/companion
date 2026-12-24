import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { THEME_KEY, THEME_SPEC_KEY, THEME_CACHE_KEY, FLAIR_KEY } from '../services/storageKeys';
import { removeFromStore, syncToStore } from '../services/persistentStorage';
import { applyTheme as applyCompiled, clearTheme, loadCompiler, writeCache } from '../themes/apply';
import type { CompiledTheme } from '../themes/compile';
import { showScene } from '../themes/scene';
import { validateSpec, type ThemeSpec } from '../themes/spec';

export type ThemeId = 'midnight' | 'ocean' | 'forest' | 'warm' | 'rose' | 'graphite';

/** Aurora flair: extra glow, gradient borders and motion on top of the theme. */
export type FlairLevel = 'off' | 'subtle' | 'full';

export interface ThemePreset {
  id: ThemeId;
  name: string;
  description: string;
  accentColor: string;
  secondaryColor: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: 'midnight', name: 'Midnight', description: 'Blue & purple', accentColor: '#3b82f6', secondaryColor: '#8b5cf6' },
  { id: 'ocean', name: 'Ocean', description: 'Teal & cyan', accentColor: '#06b6d4', secondaryColor: '#0ea5e9' },
  { id: 'forest', name: 'Forest', description: 'Green & emerald', accentColor: '#10b981', secondaryColor: '#22c55e' },
  { id: 'warm', name: 'Warm', description: 'Amber & orange', accentColor: '#f59e0b', secondaryColor: '#f97316' },
  { id: 'rose', name: 'Rose', description: 'Pink & magenta', accentColor: '#ec4899', secondaryColor: '#d946ef' },
  { id: 'graphite', name: 'Graphite', description: 'Charcoal & silver', accentColor: '#64748b', secondaryColor: '#cbd5e1' },
];

export const FLAIR_LEVELS: { id: FlairLevel; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'subtle', label: 'Subtle' },
  { id: 'full', label: 'Full' },
];

export const DEFAULT_FLAIR: FlairLevel = 'full';

interface ThemeContextValue {
  /** The saved theme: one of the classic six, or the id of `custom`. */
  theme: string;
  /** Choose and save a classic theme. False = it could not be saved, nothing changed. */
  setTheme: (id: ThemeId) => boolean;
  /** The saved compiled theme, if that is what is chosen. */
  custom: ThemeSpec | null;
  /** Choose and save a compiled theme. Input is validated; false = not valid, not loaded or not saved, and then nothing changed. */
  setCustomTheme: (spec: unknown) => Promise<boolean>;
  /** Show a theme (a spec, or the id of a classic one) without saving it; null goes back to the saved one. */
  previewTheme: (spec: unknown) => Promise<boolean>;
  presets: ThemePreset[];
  flair: FlairLevel;
  setFlair: (level: FlairLevel) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'midnight',
  setTheme: () => false,
  custom: null,
  setCustomTheme: async () => false,
  previewTheme: async () => false,
  presets: THEME_PRESETS,
  flair: DEFAULT_FLAIR,
  setFlair: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

function applyClassic(id: string) {
  const root = document.documentElement;
  clearTheme(root);
  // Remove all theme classes
  THEME_PRESETS.forEach(p => root.classList.remove(`theme-${p.id}`));
  // Add the selected one (midnight = no class, uses :root defaults)
  if (id !== 'midnight' && THEME_PRESETS.some(p => p.id === id)) {
    root.classList.add(`theme-${id}`);
  }
}

/** Sets data-flair on <html>; flair-tokens.css / flair.css key off it. */
export function applyFlair(level: FlairLevel) {
  document.documentElement.dataset.flair = level;
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function persist(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore (private mode / quota)
  }
  syncToStore(key, value);
}

function forget(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
  removeFromStore(key);
}

/**
 * Writes all of them or none, and reads them back: some web views lose a value
 * without an error. When there is no room, the first-paint cache goes first: it
 * can be made again.
 */
function save(entries: [key: string, value: string][]): boolean {
  const before = entries.map(([key]) => readStored(key));
  const put = (key: string, value: string | null) => {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      return false;
    }
    return readStored(key) === value;
  };
  const attempt = () => {
    if (entries.every(([key, value]) => put(key, value))) return true;
    const changed = entries.map(([key], i) => [key, before[i]] as const).filter(([key, old]) => readStored(key) !== old);
    // First make room, then put the old ones back.
    changed.forEach(([key]) => put(key, null));
    changed.forEach(([key, old]) => put(key, old));
    return false;
  };
  let ok = attempt();
  const cache = ok ? null : readStored(THEME_CACHE_KEY);
  if (cache !== null) {
    put(THEME_CACHE_KEY, null);
    ok = attempt();
    if (!ok) put(THEME_CACHE_KEY, cache);
  }
  if (ok) entries.forEach(([key, value]) => syncToStore(key, value));
  return ok;
}

interface Saved { theme: string; custom: ThemeSpec | null }

/** What was chosen before; anything unknown, damaged or half written is Midnight. */
export function loadTheme(): Saved {
  const id = readStored(THEME_KEY);
  if (id && THEME_PRESETS.some(p => p.id === id)) return { theme: id, custom: null };
  try {
    const custom = validateSpec(JSON.parse(readStored(THEME_SPEC_KEY) ?? 'null'));
    if (custom && custom.id === id) return { theme: custom.id, custom };
  } catch {
    // not JSON
  }
  return { theme: 'midnight', custom: null };
}

export function loadFlair(): FlairLevel {
  const saved = readStored(FLAIR_KEY);
  return FLAIR_LEVELS.some(l => l.id === saved) ? (saved as FlairLevel) : DEFAULT_FLAIR;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [{ theme, custom }, setSaved] = useState<Saved>(loadTheme);
  const [flair, setFlairState] = useState<FlairLevel>(loadFlair);
  // What is on screen, for work that finishes later than the click that asked for it.
  const now = useRef({ saved: { theme, custom } as Saved, shown: custom, flair, turn: 0 });

  /**
   * Compiles and shows a theme, unless another one was asked for in the meantime.
   * `first` runs once it is ready and before anything changes; false calls it off.
   */
  const show = useCallback(async (spec: ThemeSpec, first?: () => boolean): Promise<CompiledTheme | null> => {
    const turn = ++now.current.turn;
    try {
      const { compileTheme } = await loadCompiler();
      if (turn !== now.current.turn) return null;
      const compiled = compileTheme(spec);
      if (first && !first()) return null;
      applyClassic('midnight');
      applyCompiled(compiled, now.current.flair);
      void showScene(compiled.scene, now.current.flair);
      now.current.shown = spec;
      writeCache(compiled, spec);
      return compiled;
    } catch (err) {
      console.log('Theme could not be loaded:', err);
      return null;
    }
  }, []);

  const showClassic = useCallback((id: string) => {
    now.current.turn++;
    now.current.shown = null;
    applyClassic(id);
    void showScene(null, now.current.flair);
  }, []);

  const setTheme = useCallback((id: ThemeId) => {
    // The new id first: only then the old theme may go.
    if (!save([[THEME_KEY, id]])) return false;
    now.current.saved = { theme: id, custom: null };
    setSaved(now.current.saved);
    forget(THEME_SPEC_KEY);
    forget(THEME_CACHE_KEY);
    showClassic(id);
    return true;
  }, [showClassic]);

  const setCustomTheme = useCallback(async (input: unknown) => {
    const spec = validateSpec(input);
    if (!spec) return false;
    // Saved before it is shown: what cannot be saved is not "your theme now".
    const compiled = await show(spec, () => save([[THEME_SPEC_KEY, JSON.stringify(spec)], [THEME_KEY, spec.id]]));
    if (!compiled) return false;
    now.current.saved = { theme: spec.id, custom: spec };
    setSaved(now.current.saved);
    return true;
  }, [show]);

  const previewTheme = useCallback(async (input: unknown) => {
    if (input === null) {
      const { theme: id, custom: mine } = now.current.saved;
      if (mine) return !!(await show(mine));
      showClassic(id);
      return true;
    }
    if (typeof input === 'string') {
      const known = THEME_PRESETS.some(p => p.id === input);
      if (known) showClassic(input);
      return known;
    }
    const spec = validateSpec(input);
    return !!spec && !!(await show(spec));
  }, [show, showClassic]);

  const setFlair = useCallback((level: FlairLevel) => {
    setFlairState(level);
    now.current.flair = level;
    persist(FLAIR_KEY, level);
    applyFlair(level);
    if (now.current.shown) void show(now.current.shown);
  }, [show]);

  useEffect(() => {
    // A compiled theme from the first-paint cache is on screen already: keep it until the fresh one is ready.
    if (custom) void show(custom);
    else applyClassic(theme);
    applyFlair(flair);
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, custom, setCustomTheme, previewTheme, presets: THEME_PRESETS, flair, setFlair }}>
      {children}
    </ThemeContext.Provider>
  );
}
