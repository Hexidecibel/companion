import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Which files do not arrive: matched against the import() itself. */
let missing: RegExp | null = null;
let slow = 0;
vi.mock('../../../utils/loadPart', () => ({
  loadPart: async (load: () => Promise<unknown>) => {
    if (slow) await new Promise((go) => setTimeout(go, slow));
    if (missing?.test(String(load))) throw new TypeError('Failed to fetch dynamically imported module');
    return load();
  },
}));

import { ThemeProvider } from '../../../context/ThemeContext';
import { resetBackStack } from '../../../services/backStack';
import { DAILY_THEME_KEY, KEPT_THEMES_KEY, LAST_SEEN_KEY, SCENE_START_KEY, SCENES_PAUSED_KEY, THEME_CACHE_KEY, THEME_KEY, THEME_SPEC_KEY } from '../../../services/storageKeys';
import { PRESETS } from '../../../themes/presets';
import { forgetStart } from '../../../themes/sceneGuard';
import { eventBus } from '../../../utils/eventBus';
import { ThemeSectionPart } from '../ThemeBoundary';
import { DAILY_WITHIN_MS, ThemeStudioHost } from '../ThemeStudioHost';

const root = document.documentElement;
const start = () => render(<ThemeProvider><p>The chats</p><ThemeStudioHost /></ThemeProvider>);
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const appThere = () => expect(screen.getByText('The chats')).toBeTruthy();
const open = (how: { shuffle?: boolean } = {}) => act(() => eventBus.emit('open-themes', how));
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tryCard = async (name: RegExp) => {
  await screen.findByRole('dialog', { name: 'Themes' }, { timeout: 5000 });
  click(name);
  await screen.findByRole('region', { name: 'Trying a theme' }, { timeout: 5000 });
};

beforeEach(() => {
  missing = null;
  slow = 0;
  localStorage.clear();
  localStorage.setItem(THEME_KEY, 'ocean');
  resetBackStack();
  forgetStart();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-test-card]').forEach((e) => e.remove());
  root.className = '';
  root.removeAttribute('style');
  vi.restoreAllMocks();
});

describe('a file that does not arrive never takes the app down', () => {
  it.each([['the gallery', /ThemeStudio/], ['the bar after Keep', /ThemeNote/]])('%s: a sentence, a reload offered, the old theme stays', async (_, file) => {
    missing = file;
    start();
    open();
    await screen.findByRole('alertdialog', { name: 'Themes could not be loaded' });
    appThere();
    expect(root.className).toBe('theme-ocean');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    click('Cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // There again: opens as if nothing had been.
    missing = null;
    open();
    await tryCard(/^Phosphor/);
  });

  it('the compiler: a tap on a card says so', async () => {
    missing = /compile/;
    start();
    open();
    await screen.findByRole('dialog', { name: 'Themes' }, { timeout: 5000 });
    click(/^Phosphor/);
    await screen.findByRole('alertdialog', { name: 'Themes could not be loaded' });
    expect(root.className).toBe('theme-ocean');
    click('Cancel');
    expect(screen.getByRole('dialog', { name: 'Themes' })).toBeTruthy();
    cleanup();
    start();
    open({ shuffle: true });
    await screen.findByRole('alertdialog');
    expect(screen.queryByRole('region')).toBeNull();
  });

  it.each([/ThemeNote/, /daily/, /kept/, /compile/])('New look every day without %s: nothing happens, and it is still due', async (file) => {
    missing = file;
    localStorage.setItem(DAILY_THEME_KEY, JSON.stringify({ on: true, from: 'all', day: '2020-01-01', salt: 3 }));
    start();
    await wait(150);
    appThere();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(root.className).toBe('theme-ocean');
    expect(JSON.parse(localStorage.getItem(DAILY_THEME_KEY)!).day).toBe('2020-01-01');
  });

  it('Settings without its Theme part', async () => {
    missing = /ThemeSection/;
    render(<ThemeProvider><p>The chats</p><ThemeSectionPart /></ThemeProvider>);
    await screen.findByText(/Themes could not be loaded/);
    appThere();
  });

  it('a mistake inside the gallery ends in the same sentence', async () => {
    start();
    const now = vi.spyOn(Array.prototype, 'flatMap').mockImplementation(() => { throw new Error('a mistake'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { eventBus.emit('open-themes', {}); await new Promise((r) => setTimeout(r, 300)); });
    now.mockRestore();
    await screen.findByRole('alertdialog', { name: 'Themes could not be loaded' });
    appThere();
    expect(root.className).toBe('theme-ocean');
  });
});

describe('new look every day, only at the opening', () => {
  const due = () => localStorage.setItem(DAILY_THEME_KEY, JSON.stringify({ on: true, from: 'all', day: '2020-01-01', salt: 3 }));
  const nothing = () => {
    expect(screen.queryByText(/^Today: /)).toBeNull();
    expect(root.className).toBe('theme-ocean');
    expect(localStorage.getItem(THEME_KEY)).toBe('ocean');
    expect(JSON.parse(localStorage.getItem(DAILY_THEME_KEY)!).day).toBe('2020-01-01');
  };
  const card = (html: string) => {
    const div = document.createElement('div');
    div.dataset.testCard = '';
    div.innerHTML = html;
    document.body.append(div);
    return div;
  };

  it.each([
    ['approval, question, trust or auto mode', '<div class="prompt-guard"></div>'],
    ['plan', '<div class="plan-card"><span class="tool-status-pending"></span></div>'],
    ['terminal choice', '<div data-decision></div>'],
  ])('not while something waits for an answer: %s', async (_, html) => {
    due();
    const waits = card(html);
    start();
    await wait(200);
    nothing();
    // Answered: still not now, but at the next opening after a while away.
    waits.remove();
    await wait(200);
    nothing();
    localStorage.setItem(LAST_SEEN_KEY, '1');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await screen.findByText(/^Today: /, undefined, { timeout: 3000 });
  });

  it.each(['pointerdown', 'keydown', 'wheel'])('not after the first %s', async (type) => {
    due();
    slow = 40;
    start();
    window.dispatchEvent(new Event(type));
    await wait(400);
    nothing();
  });

  it('not when loading takes longer than the opening', async () => {
    due();
    slow = DAILY_WITHIN_MS;
    start();
    await wait(DAILY_WITHIN_MS * 3);
    nothing();
  });
});

describe('no room left on the device', () => {
  /** As a browser does it: one limit for everything together. */
  const limitTo = (limit: number) => {
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      const others = Object.entries({ ...this }).reduce((n, [a, b]) => n + (a === k ? 0 : a.length + b.length), 0);
      if (others + k.length + v.length > limit) throw new DOMException('full', 'QuotaExceededError');
      real.call(this, k, v);
    });
  };
  const used = () => Object.entries({ ...localStorage }).reduce((n, [k, v]) => n + k.length + v.length, 0);

  it('Keep says so, nothing is announced, and the old theme survives', async () => {
    const mine = { ...PRESETS.find((p) => p.id === 'noir')!, name: 'N', description: '' };
    localStorage.setItem(THEME_KEY, mine.id);
    localStorage.setItem(THEME_SPEC_KEY, JSON.stringify(mine));
    start();
    open();
    await tryCard(/^Blueprint/);
    // No cache to throw out, and Blueprint needs a little more room than Noir.
    localStorage.removeItem(THEME_CACHE_KEY);
    const before = { ...localStorage };
    limitTo(used());
    click('Keep');
    await screen.findAllByText(/Not saved: there is no room left/);
    expect(screen.queryByText(/^Kept/)).toBeNull();
    expect(screen.getByRole('region', { name: 'Trying a theme' })).toBeTruthy();
    expect({ ...localStorage }).toEqual(before);
    click('Back to mine');
    await waitFor(() => expect(root.style.getPropertyValue('--bg-primary')).toBe(mine.colors.bg));
  });

  it('a classic theme and a silent loss are noticed too', async () => {
    const mine = PRESETS.find((p) => p.id === 'noir')!;
    localStorage.setItem(THEME_KEY, mine.id);
    localStorage.setItem(THEME_SPEC_KEY, JSON.stringify(mine));
    start();
    open();
    await tryCard(/^Blueprint/);
    // No error, but nothing stored either.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
    click('Keep');
    await screen.findAllByText(/Not saved/);
    expect(localStorage.getItem(THEME_KEY)).toBe('noir');
    expect(JSON.parse(localStorage.getItem(THEME_SPEC_KEY)!)).toEqual(mine);
  });

  it('the first-paint cache makes room when that is enough', async () => {
    const noir = PRESETS.find((p) => p.id === 'noir')!;
    localStorage.setItem(THEME_KEY, noir.id);
    localStorage.setItem(THEME_SPEC_KEY, JSON.stringify(noir));
    start();
    open();
    await tryCard(/^Blueprint/);
    expect(localStorage.getItem(THEME_CACHE_KEY)).toBeTruthy();
    limitTo(used());
    click('Keep');
    await screen.findByText('Kept Blueprint', undefined, { timeout: 5000 });
    expect(localStorage.getItem(THEME_KEY)).toBe('blueprint');
  });
});

describe('Yours', () => {
  const base = PRESETS.find((p) => p.id === 'nebula')!;
  it('renaming the theme in use renames the saved copy as well', async () => {
    const mine = { ...base, id: 'c-aaa', name: 'Old name' };
    localStorage.setItem(THEME_KEY, mine.id);
    localStorage.setItem(THEME_SPEC_KEY, JSON.stringify(mine));
    localStorage.setItem(KEPT_THEMES_KEY, JSON.stringify([mine]));
    start();
    open();
    await screen.findByRole('dialog', { name: 'Themes' }, { timeout: 5000 });
    click('Rename Old name');
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'New name' } });
    click('Rename');
    await waitFor(() => expect(JSON.parse(localStorage.getItem(THEME_SPEC_KEY)!).name).toBe('New name'));
  });

  it('undo of Adjust gives back the entry it changed and touches no other', async () => {
    const [a, b] = [{ ...base, id: 'c-aaa', name: 'Aaa', corners: 'round' }, { ...base, id: 'c-bbb', name: 'Twin', corners: 'sharp' }];
    localStorage.setItem(KEPT_THEMES_KEY, JSON.stringify([a, b]));
    const list = () => JSON.parse(localStorage.getItem(KEPT_THEMES_KEY)!).map((s: { name: string; corners: string }) => `${s.name} ${s.corners}`);
    start();
    open();
    await screen.findByRole('dialog', { name: 'Themes' }, { timeout: 5000 });
    click('Adjust Aaa');
    fireEvent.click(await screen.findByRole('button', { name: 'Sharp' }));
    click('Done');
    await waitFor(() => expect(list()).toEqual(['Aaa sharp', 'Twin sharp']));
    click('Undo');
    expect(list()).toEqual(['Aaa round', 'Twin sharp']);
  });
});

describe('after a crash while a living background was starting', () => {
  it('says so once, and turns them on again', async () => {
    localStorage.setItem(SCENE_START_KEY, '1000 x');
    start();
    await screen.findByText('Living background stopped', undefined, { timeout: 5000 });
    expect(localStorage.getItem(SCENES_PAUSED_KEY)).toBe('told');
    click('Turn on again');
    expect(localStorage.getItem(SCENES_PAUSED_KEY)).toBeNull();
    expect(screen.queryByText('Living background stopped')).toBeNull();
  }, 10_000);
});
