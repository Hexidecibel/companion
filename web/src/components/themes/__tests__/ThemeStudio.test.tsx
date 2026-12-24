import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../../context/ThemeContext';
import { backLayerCount, handleBackPress, openBackLayer, resetBackStack } from '../../../services/backStack';
import { DAILY_THEME_KEY, KEPT_THEMES_KEY, LAST_SEEN_KEY, THEME_KEY } from '../../../services/storageKeys';
import { localDay } from '../../../themes/daily';
import { eventBus } from '../../../utils/eventBus';
import { layoutRows } from '../ThemeGallery';
import { ThemeStudioHost } from '../ThemeStudioHost';

const root = document.documentElement;
const start = () => render(<ThemeProvider><ThemeStudioHost /></ThemeProvider>);
const openGallery = async () => {
  start();
  act(() => eventBus.emit('open-themes', {}));
  await screen.findByRole('dialog', { name: 'Themes' }, { timeout: 5000 });
};
const tryCard = async (name: RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await screen.findByRole('region', { name: 'Trying a theme' }, { timeout: 5000 });
};
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(THEME_KEY, 'ocean');
  resetBackStack();
});
afterEach(() => { cleanup(); root.className = ''; root.removeAttribute('style'); });

describe('theme gallery', () => {
  it('shows the groups that have something in them', async () => {
    await openGallery();
    const titles = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(titles[0]).toBe('Styled');
    expect(titles).not.toContain('Showpieces');
    expect(titles).not.toContain('Yours');
  });

  it('trying saves nothing; back to mine and closing restore the old theme', async () => {
    const went = vi.fn();
    const off = eventBus.on('go-dashboard', went);
    await openGallery();
    await tryCard(/^Phosphor/);
    expect(went).toHaveBeenCalledTimes(1);
    expect(root.classList.contains('theme-custom')).toBe(true);
    expect(localStorage.getItem(THEME_KEY)).toBe('ocean');
    click('Back to mine');
    await waitFor(() => expect(root.className).toBe('theme-ocean'));
    await tryCard(/^Noir/);
    cleanup();
    await waitFor(() => expect(root.className).toBe('theme-ocean'));
    off();
  });

  it('Android back closes what is open in the app first, then the theme, then the gallery', async () => {
    await openGallery();
    await tryCard(/^Phosphor/);
    const chat = vi.fn();
    const closed = openBackLayer(() => { chat(); closed(); }, 20);
    act(() => handleBackPress(() => {}));
    expect(chat).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('region', { name: 'Trying a theme' })).toBeTruthy();
    act(() => handleBackPress(() => {}));
    await waitFor(() => expect(root.className).toBe('theme-ocean'));
    expect(screen.queryByRole('region')).toBeNull();
    act(() => handleBackPress(() => {}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(backLayerCount()).toBe(0);
  });

  it('Keep saves a classic theme as itself, and Undo takes it back', async () => {
    await openGallery();
    fireEvent.click(screen.getByRole('button', { name: 'Light' })); // fewer rows: brings nothing classic
    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    await tryCard(/^Phosphor/);
    click('Keep');
    await screen.findByText('Kept Phosphor', undefined, { timeout: 5000 });
    expect(localStorage.getItem(THEME_KEY)).toBe('phosphor');
    expect(localStorage.getItem(KEPT_THEMES_KEY)).toBeNull();
    click('Undo');
    await waitFor(() => expect(localStorage.getItem(THEME_KEY)).toBe('ocean'));
    expect(root.className).toBe('theme-ocean');
  });

  it('flipping: Next, More like this, previous, Keep puts an endless one under Yours', async () => {
    start();
    act(() => eventBus.emit('open-themes', { shuffle: true }));
    const bar = await screen.findByRole('region', { name: 'Trying a theme' }, { timeout: 5000 });
    const name = () => bar.querySelector('.tb-name')!.textContent!;
    const first = name();
    click('Next');
    await waitFor(() => expect(name()).not.toBe(first));
    const second = name();
    click('More like this');
    await waitFor(() => expect(name()).not.toBe(second));
    click('Previous theme');
    await waitFor(() => expect(name()).toBe(second));
    click('Keep');
    await screen.findByText(`Kept ${second}`, undefined, { timeout: 5000 });
    expect(JSON.parse(localStorage.getItem(KEPT_THEMES_KEY)!)).toHaveLength(1);
    expect(localStorage.getItem(THEME_KEY)).toMatch(/^c-/);
  });
});

describe('new look every day', () => {
  const daily = (day: string) => localStorage.setItem(DAILY_THEME_KEY, JSON.stringify({ on: true, from: 'all', day, salt: 3 }));

  it('changes at the first opening of a day, offers Undo once, and stays quiet afterwards', async () => {
    daily('2020-01-01');
    start();
    await screen.findByText(/^Today: /, undefined, { timeout: 5000 });
    expect(localStorage.getItem(THEME_KEY)).not.toBe('ocean');
    expect(JSON.parse(localStorage.getItem(DAILY_THEME_KEY)!).day).toBe(localDay());
    click('Undo');
    await waitFor(() => expect(root.className).toBe('theme-ocean'));
    cleanup();
    start();
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    expect(screen.queryByText(/^Today: /)).toBeNull();
    expect(localStorage.getItem(THEME_KEY)).toBe('ocean');
  });

  it('never while the app is in use, nor when it is off', async () => {
    daily('2020-01-01');
    localStorage.setItem(LAST_SEEN_KEY, String(Date.now() - 60_000));
    start();
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    expect(localStorage.getItem(THEME_KEY)).toBe('ocean');
    cleanup();
    localStorage.clear();
    localStorage.setItem(THEME_KEY, 'ocean');
    start();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(localStorage.getItem(LAST_SEEN_KEY)).toBeNull();
    expect(localStorage.getItem(THEME_KEY)).toBe('ocean');
  });
});

describe('rows of the gallery', () => {
  it('stand one under the other without overlap and count every card once', () => {
    const { rows, height } = layoutRows([{ cards: 3, tools: true }, { cards: 0, tools: false }, { cards: 6, tools: false }], 24, 2);
    const cards = rows.filter((r) => !r.title);
    expect(cards.reduce((n, r) => n + r.count, 0)).toBe(33);
    cards.reduce((next, r) => { expect(r.from).toBe(next); return next + r.count; }, 0);
    for (let i = 1; i < rows.length; i++) expect(rows[i].top).toBeGreaterThanOrEqual(rows[i - 1].top + rows[i - 1].height);
    expect(height).toBeGreaterThan(rows[rows.length - 1].top + rows[rows.length - 1].height);
    expect(rows.filter((r) => r.title)).toHaveLength(3); // the empty group is not there
  });
});
