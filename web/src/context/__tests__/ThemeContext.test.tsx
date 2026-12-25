import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';

vi.mock('../../services/persistentStorage', () => ({
  syncToStore: vi.fn(),
  removeFromStore: vi.fn(),
}));

import { removeFromStore, syncToStore } from '../../services/persistentStorage';
import samples from '../../../e2e/theme-shots/samples.json';
import * as compiler from '../../themes/apply';
import type { ThemeSpec } from '../../themes/spec';
import {
  ThemeProvider,
  useTheme,
  THEME_PRESETS,
  DEFAULT_FLAIR,
  loadFlair,
  loadTheme,
  type FlairLevel,
  type ThemeId,
} from '../ThemeContext';

let api: ReturnType<typeof useTheme>;

function Probe() {
  api = useTheme();
  return (
    <div>
      <span data-testid="theme">{api.theme}</span>
      <span data-testid="flair">{api.flair}</span>
    </div>
  );
}

function mount() {
  return render(
    <ThemeProvider>
      <Probe />
    </ThemeProvider>,
  );
}

const root = () => document.documentElement;

describe('ThemeContext flair', () => {
  beforeEach(() => {
    localStorage.clear();
    root().className = '';
    delete root().dataset.flair;
    vi.mocked(syncToStore).mockClear();
  });

  it('defaults to Full and applies data-flair on mount', () => {
    mount();
    expect(DEFAULT_FLAIR).toBe('full');
    expect(screen.getByTestId('flair').textContent).toBe('full');
    expect(root().dataset.flair).toBe('full');
  });

  it('restores a stored level', () => {
    localStorage.setItem('companion_flair', 'subtle');
    mount();
    expect(screen.getByTestId('flair').textContent).toBe('subtle');
    expect(root().dataset.flair).toBe('subtle');
  });

  it('falls back to Full for an unknown stored value', () => {
    localStorage.setItem('companion_flair', 'sparkly');
    expect(loadFlair()).toBe('full');
    mount();
    expect(root().dataset.flair).toBe('full');
  });

  it.each<FlairLevel>(['off', 'subtle', 'full'])('setFlair(%s) updates state, root and storage', (level) => {
    mount();
    act(() => api.setFlair(level));
    expect(screen.getByTestId('flair').textContent).toBe(level);
    expect(root().dataset.flair).toBe(level);
    expect(localStorage.getItem('companion_flair')).toBe(level);
    expect(syncToStore).toHaveBeenCalledWith('companion_flair', level);
  });
});

describe('ThemeContext themes', () => {
  beforeEach(() => {
    localStorage.clear();
    root().className = '';
    vi.mocked(syncToStore).mockClear();
  });

  it('includes the Graphite preset', () => {
    const graphite = THEME_PRESETS.find(p => p.id === 'graphite');
    expect(graphite).toMatchObject({ name: 'Graphite', accentColor: '#64748b' });
    expect(THEME_PRESETS).toHaveLength(6);
  });

  it('setTheme switches the root class and persists', () => {
    mount();
    act(() => api.setTheme('graphite' as ThemeId));
    expect(root().classList.contains('theme-graphite')).toBe(true);
    expect(localStorage.getItem('companion_theme')).toBe('graphite');
    expect(syncToStore).toHaveBeenCalledWith('companion_theme', 'graphite');

    act(() => api.setTheme('midnight'));
    expect(root().classList.contains('theme-graphite')).toBe(false);
    expect(localStorage.getItem('companion_theme')).toBe('midnight');
  });

  it('restores a stored theme and ignores unknown ids', () => {
    localStorage.setItem('companion_theme', 'graphite');
    const { unmount } = mount();
    expect(root().classList.contains('theme-graphite')).toBe(true);
    unmount();

    root().className = '';
    localStorage.setItem('companion_theme', 'neon');
    mount();
    expect(screen.getAllByTestId('theme').slice(-1)[0]?.textContent).toBe('midnight');
  });
});

describe('ThemeContext compiled themes', () => {
  const [phosphor, paper, neon] = samples as ThemeSpec[];
  const bg = () => root().style.getPropertyValue('--bg-primary');
  const left = () => Array.from({ length: root().style.length }, (_, i) => root().style.item(i)).filter((n) => n.startsWith('--'));
  const midnight = () => {
    expect(root().className).toBe('');
    expect(left()).toEqual([]);
    expect(root().dataset.themeMotion).toBeUndefined();
  };
  const store = (id: string, spec: unknown) => {
    localStorage.setItem('companion_theme', id);
    localStorage.setItem('companion_theme_spec', typeof spec === 'string' ? spec : JSON.stringify(spec));
  };
  const settle = () => act(async () => { await compiler.loadCompiler(); await Promise.resolve(); });

  beforeEach(() => {
    localStorage.clear();
    root().removeAttribute('style');
    root().className = '';
    delete root().dataset.themeMotion;
    vi.mocked(syncToStore).mockClear();
    vi.mocked(removeFromStore).mockClear();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('setCustomTheme shows, saves and syncs; the cache is saved but not synced', async () => {
    mount();
    act(() => api.setTheme('ocean'));
    await act(async () => { expect(await api.setCustomTheme(phosphor)).toBe(true); });
    expect(root().className).toBe('theme-custom');
    expect(bg()).toBe(phosphor.colors.bg);
    expect(api.theme).toBe(phosphor.id);
    expect(api.custom).toEqual(phosphor);
    expect(loadTheme()).toEqual({ theme: phosphor.id, custom: phosphor });
    expect(syncToStore).toHaveBeenCalledWith('companion_theme', phosphor.id);
    expect(syncToStore).toHaveBeenCalledWith('companion_theme_spec', JSON.stringify(phosphor));
    expect(JSON.parse(localStorage.getItem('companion_theme_cache')!).id).toBe(phosphor.id);
    expect(syncToStore).not.toHaveBeenCalledWith('companion_theme_cache', expect.anything());
  });

  it('a classic theme afterwards removes every trace', async () => {
    mount();
    await act(async () => { await api.setCustomTheme(neon); });
    act(() => api.setTheme('midnight'));
    midnight();
    expect(api.custom).toBeNull();
    expect(localStorage.getItem('companion_theme_spec')).toBeNull();
    expect(localStorage.getItem('companion_theme_cache')).toBeNull();
    expect(removeFromStore).toHaveBeenCalledWith('companion_theme_spec');
  });

  it('comes back after a restart, and makes a lost cache again', async () => {
    store(paper.id, paper);
    mount();
    expect(api.theme).toBe(paper.id);
    await settle();
    expect(bg()).toBe(paper.colors.bg);
    expect(localStorage.getItem('companion_theme_cache')).not.toBeNull();
  });

  it.each([
    ['damaged JSON', phosphor.id, '{'],
    ['an invalid spec', phosphor.id, { ...phosphor, mode: 'x' }],
    ['the spec of another theme', phosphor.id, paper],
    ['no spec', phosphor.id, 'null'],
    ['a spec with a classic id', 'ocean2', { ...phosphor, id: 'ocean' }],
  ])('%s is Midnight', async (_, id, spec) => {
    store(id, spec);
    mount();
    await settle();
    expect(api.theme).toBe('midnight');
    midnight();
  });

  it('refuses an invalid theme and changes nothing', async () => {
    mount();
    await act(async () => { await api.setCustomTheme(phosphor); });
    const before = root().getAttribute('style');
    await act(async () => { expect(await api.setCustomTheme({ ...neon, font: 'comic' })).toBe(false); });
    await act(async () => { expect(await api.previewTheme('x')).toBe(false); });
    expect(root().getAttribute('style')).toBe(before);
    expect(api.theme).toBe(phosphor.id);
  });

  it('a preview is not saved, and null goes back to the saved theme', async () => {
    mount();
    act(() => api.setTheme('rose'));
    await act(async () => { await api.previewTheme(neon); });
    expect(bg()).toBe(neon.colors.bg);
    expect(root().className).toBe('theme-custom');
    expect(localStorage.getItem('companion_theme')).toBe('rose');
    expect(localStorage.getItem('companion_theme_cache')).toBeNull();
    await act(async () => { await api.previewTheme(null); });
    expect(root().className).toBe('theme-rose');
    expect(left()).toEqual([]);

    await act(async () => { await api.setCustomTheme(phosphor); });
    await act(async () => { await api.previewTheme(neon); });
    expect(JSON.parse(localStorage.getItem('companion_theme_cache')!).id).toBe(phosphor.id);
    await act(async () => { await api.previewTheme(null); });
    expect(bg()).toBe(phosphor.colors.bg);
  });

  it('the last choice wins, however the loading goes', async () => {
    mount();
    await act(async () => {
      const slow = api.setCustomTheme(neon);
      api.setTheme('forest');
      expect(await slow).toBe(false);
    });
    expect(root().className).toBe('theme-forest');
    expect(left()).toEqual([]);
    expect(api.theme).toBe('forest');
    expect(localStorage.getItem('companion_theme')).toBe('forest');

    await act(async () => { await Promise.all([api.setCustomTheme(neon), api.setCustomTheme(paper)]); });
    expect(bg()).toBe(paper.colors.bg);
    expect(api.theme).toBe(paper.id);
  });

  it('a change of Flair changes the variables with it', async () => {
    mount();
    await act(async () => { await api.setCustomTheme(neon); });
    expect(left().some((n) => n.startsWith('--flair-'))).toBe(true);
    act(() => api.setFlair('off'));
    await settle();
    expect(left().some((n) => n.startsWith('--flair-'))).toBe(false);
    expect(bg()).toBe(neon.colors.bg);
  });

  it('if the compiler cannot be loaded, nothing changes and nothing is saved', async () => {
    vi.spyOn(compiler, 'loadCompiler').mockRejectedValue(new Error('offline'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mount();
    await act(async () => { expect(await api.setCustomTheme(neon)).toBe(false); });
    midnight();
    expect(api.theme).toBe('midnight');
    expect(localStorage.getItem('companion_theme_spec')).toBeNull();
  });

  it('a stored theme survives a start without the compiler', async () => {
    vi.spyOn(compiler, 'loadCompiler').mockRejectedValue(new Error('offline'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    store(neon.id, neon);
    mount();
    await act(async () => { await Promise.resolve(); });
    midnight();
    expect(loadTheme().theme).toBe(neon.id);
  });
});
