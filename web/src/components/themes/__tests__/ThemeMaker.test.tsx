import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocketResponse } from '../../../types';

type Reply = Partial<WebSocketResponse> | Error | Promise<Partial<WebSocketResponse>>;
const net = vi.hoisted(() => ({
  up: [] as { id: string; name: string }[],
  replies: {} as Record<string, (server: string, payload: unknown) => unknown>,
  asked: [] as { server: string; type: string; payload: { prompt?: string; base?: unknown; avoid?: unknown[] } }[],
  tell: new Set<() => void>(),
}));
vi.mock('../../../services/ConnectionManager', () => {
  const connection = (id: string) => ({
    sendRequest: async (type: string, payload: never) => {
      net.asked.push({ server: id, type, payload });
      const r = (await net.replies[type]?.(id, payload)) ?? { success: false, error: `Unknown message type: ${type}` };
      if (r instanceof Error) throw r;
      return { type, success: true, ...(r as object) };
    },
    send: async (m: { type: string; payload: never }) => { net.asked.push({ server: id, ...m }); },
  });
  return { connectionManager: {
    getSnapshots: () => net.up.map((s) => ({ serverId: s.id, serverName: s.name, state: { status: 'connected' }, gitEnabled: true })),
    getConnection: (id: string) => (net.up.some((s) => s.id === id) ? connection(id) : undefined),
    onChange: (f: () => void) => { net.tell.add(f); return () => net.tell.delete(f); },
  } };
});

import { ThemeProvider } from '../../../context/ThemeContext';
import { handleBackPress, resetBackStack } from '../../../services/backStack';
import { KEPT_THEMES_KEY, THEME_KEY } from '../../../services/storageKeys';
import { readThemeCode, themeCode } from '../../../themes/code';
import { keepTheme, loadKept } from '../../../themes/kept';
import { PRESETS } from '../../../themes/presets';
import type { ThemeSpec } from '../../../themes/spec';
import { eventBus } from '../../../utils/eventBus';
import { forgetMaker } from '../ThemeMaker';
import { ThemeStudioHost } from '../ThemeStudioHost';

const root = document.documentElement;
const preset = (id: string) => PRESETS.find((p) => p.id === id)!;
const three = ['phosphor', 'paper', 'synthwave'].map(preset);
const can = { payload: { available: true, provider: 'Anthropic', model: 'claude-haiku-4-5' } };
const reply = (type: string, r: Reply | ((server: string, payload: unknown) => Reply)) => { net.replies[type] = typeof r === 'function' ? r : () => r; };
const generated = () => net.asked.filter((a) => a.type === 'theme_generate');
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const words = () => screen.getByRole('textbox', { name: 'Describe it' }) as HTMLTextAreaElement;
const write = (v: string) => fireEvent.change(words(), { target: { value: v } });
const cards = () => within(screen.getByRole('group', { name: 'Your three themes' })).getAllByRole('button');
const names = () => cards().map((c) => c.textContent!.replace(/.*Open/, ''));

async function open(ready = true) {
  render(<ThemeProvider><ThemeStudioHost /></ThemeProvider>);
  act(() => eventBus.emit('open-themes', { make: true }));
  await screen.findByRole('dialog', { name: 'Make a theme' }, { timeout: 5000 });
  if (ready) await screen.findByText(/Your words are sent to Anthropic/);
}
async function make(text = 'rainy Tokyo') {
  write(text);
  click('Make three');
  await screen.findByRole('group', { name: 'Your three themes' });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(THEME_KEY, 'ocean');
  resetBackStack();
  forgetMaker();
  net.up = [{ id: 's1', name: 'Studio' }];
  net.asked.length = 0;
  net.replies = {};
  reply('theme_status', can);
  reply('theme_generate', { payload: { themes: three } });
});
afterEach(() => { cleanup(); root.className = ''; root.removeAttribute('style'); });

describe('describing a theme', () => {
  it('says where the words go, and shows three without touching the theme or saving', async () => {
    await open();
    expect(screen.getByText(/claude-haiku-4-5\), the AI that Herald uses on Studio/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Make three' }) as HTMLButtonElement).disabled).toBe(true);
    await make();
    expect(names()).toEqual(['Phosphor', 'Paper', 'Synthwave']);
    expect(generated()[0].payload).toEqual({ prompt: 'rainy Tokyo' });
    expect(screen.getAllByRole('status').map((s) => s.textContent).join()).toContain('Three themes: Phosphor, Paper, Synthwave.');
    expect(root.className).toBe('theme-ocean');
    expect(localStorage.getItem(KEPT_THEMES_KEY)).toBeNull();
  });

  it('a bad answer or an error changes nothing: theme, cards and words stay', async () => {
    await open();
    await make();
    for (const bad of [
      { payload: { themes: [{ v: 1, name: 'x', colors: { bg: 'red' } }] } }, { payload: { themes: 'no' } }, { payload: null }, new Error('Connection lost'), new Error('Request timeout'),
      { success: false, error: 'This server is already making themes.', payload: { code: 'busy' } }, { success: false, error: 'Too many.', payload: { code: 'rate_limited', retryAfterMs: 600_000 } },
    ] as Reply[]) {
      reply('theme_generate', bad);
      click('Try again');
      const alert = await screen.findByRole('alert');
      expect(alert.textContent!.length).toBeGreaterThan(8);
      expect(words().value).toBe('rainy Tokyo');
      expect(names()).toEqual(['Phosphor', 'Paper', 'Synthwave']);
      expect(root.className).toBe('theme-ocean');
    }
    expect(screen.getByRole('alert').textContent).toBe('Too many. Next one in 10 min.');
  });

  it('"Try again" tells what was shown; "Change it" sends the chosen one', async () => {
    await open();
    await make();
    click('Try again');
    await waitFor(() => expect(generated()).toHaveLength(2));
    expect(generated()[1].payload.avoid).toHaveLength(3);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
    fireEvent.click(cards()[1]);
    fireEvent.click(screen.getByRole('checkbox', { name: /Change Paper/ }));
    write('greener');
    click('Change it');
    await waitFor(() => expect(generated()).toHaveLength(3));
    expect((generated()[2].payload.base as ThemeSpec).name).toBe('Paper');
    expect(generated()[2].payload.avoid).toBeUndefined();
  });

  it('Stop, or leaving, drops the late answer and stops the server; the words are still there next time', async () => {
    let answer!: (r: Partial<WebSocketResponse>) => void;
    reply('theme_generate', () => new Promise((r) => { answer = r; }));
    await open();
    write('late');
    click('Make three');
    click('Stop');
    expect(net.asked[net.asked.length - 1].type).toBe('theme_cancel');
    await act(async () => answer({ payload: { themes: three } }));
    expect(screen.queryByRole('group', { name: 'Your three themes' })).toBeNull();
    click('Make three');
    act(() => handleBackPress(() => {}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(net.asked.filter((a) => a.type === 'theme_cancel')).toHaveLength(2);
    await act(async () => answer({ payload: { themes: three } }));
    act(() => eventBus.emit('open-themes', { make: true }));
    await screen.findByRole('dialog', { name: 'Make a theme' });
    expect(words().value).toBe('late');
    expect(screen.queryByRole('group', { name: 'Your three themes' })).toBeNull();
  });

  it('darker, wilder, more like this and undo work without the server', async () => {
    await open();
    await make();
    const before = net.asked.length;
    for (const how of ['Darker', 'Calmer', 'Wilder', 'More like this', 'More like this']) click(how);
    expect(names()[0]).toBe('Phosphor');
    expect(new Set(names()).size).toBe(3);
    for (let i = 0; i < 5; i++) click('Undo');
    expect(names()).toEqual(['Phosphor', 'Paper', 'Synthwave']);
    expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true);
    for (let i = 0; i < 12; i++) click('Darker');
    expect(screen.getAllByText('Phosphor cannot get any darker.').length).toBeGreaterThan(0);
    expect(net.asked).toHaveLength(before);
  });

  it('see it on the app, Next through the three, Back to the same place, Keep', async () => {
    await open();
    await make();
    click('See it on the app');
    const bar = await screen.findByRole('region', { name: 'Trying a theme' }, { timeout: 5000 });
    const name = () => bar.querySelector('.tb-name')!.textContent;
    expect(name()).toBe('Phosphor');
    expect(localStorage.getItem(THEME_KEY)).toBe('ocean');
    click('Next');
    await waitFor(() => expect(name()).toBe('Paper'));
    act(() => handleBackPress(() => {}));
    await waitFor(() => expect(root.className).toBe('theme-ocean'));
    expect(cards()[1].getAttribute('aria-pressed')).toBe('true');
    click('Keep Paper');
    await screen.findByText('Kept Paper', undefined, { timeout: 5000 });
    expect(loadKept().map((s) => s.name)).toEqual(['Paper']);
    expect(localStorage.getItem(THEME_KEY)).toMatch(/^c-/);
  });

  it('adjusting changes the card; back leaves it', async () => {
    await open();
    await make();
    click('Adjust Phosphor');
    const sheet = await screen.findByRole('dialog', { name: 'Adjust' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stars' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Pink' }));
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Name' }), { target: { value: 'Mine' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(names()).toEqual(['Mine', 'Paper', 'Synthwave']);
    click('Adjust Mine');
    act(() => handleBackPress(() => {}));
    expect(screen.queryByRole('dialog', { name: 'Adjust' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Make a theme' })).toBeTruthy();
  });
});

describe('where it cannot be done', () => {
  const says = async (text: RegExp) => {
    await open(false);
    await screen.findByText(text);
    write('sea');
    expect((screen.getByRole('button', { name: 'Make three' }) as HTMLButtonElement).disabled).toBe(true);
    // A code still works.
    fireEvent.change(screen.getByRole('textbox', { name: 'Or paste a code' }), { target: { value: themeCode(preset('noir')) } });
    expect(screen.getByRole('button', { name: 'Keep Noir' })).toBeTruthy();
  };
  it('no connection', async () => { net.up = []; await says(/Not connected to a server/); });
  it('an old daemon', async () => { net.replies = {}; await says(/Studio is too old for this/); });
  it('no provider', async () => { reply('theme_status', { payload: { available: false, code: 'no_provider', message: 'Herald has no AI provider.' } }); await says(/no AI provider\. Endless themes work/); });
  it('budget used up', async () => { reply('theme_status', { payload: { available: false, code: 'budget', message: 'Budget used up.' } }); await says(/Budget used up\. Endless/); });

  it('several servers: Herald\u2019s own if it can, visible, and changeable', async () => {
    net.up = [{ id: 'old', name: 'Attic' }, { id: 'a', name: 'Studio' }, { id: 'b', name: 'Garden' }];
    localStorage.setItem('herald_host_server_id', 'b');
    reply('theme_status', (s) => (s === 'old' ? { success: false, error: 'Unknown message type: theme_status' } : can));
    await open();
    const box = screen.getByRole('combobox', { name: 'Ask' }) as HTMLSelectElement;
    await waitFor(() => expect(box.value).toBe('b'));
    expect(Array.from(box.options).map((o) => o.textContent)).toEqual(['Attic (not possible)', 'Studio', 'Garden']);
    fireEvent.change(box, { target: { value: 'a' } });
    await make();
    expect(generated()[0].server).toBe('a');
    fireEvent.change(box, { target: { value: 'old' } });
    expect(screen.getByText(/Attic is too old/)).toBeTruthy();
  });

  it('a server that comes back is asked again', async () => {
    net.up = [];
    await open(false);
    net.up = [{ id: 's1', name: 'Studio' }];
    act(() => net.tell.forEach((f) => f()));
    await screen.findByText(/Your words are sent to Anthropic/);
  });
});

describe('codes and kept themes', () => {
  it('a bad code says so, a good one shows the theme first and saves nothing until Keep', async () => {
    await open();
    const box = screen.getByRole('textbox', { name: 'Or paste a code' });
    fireEvent.change(box, { target: { value: 'cmp1:abc' } });
    expect(screen.getByText(/incomplete or damaged/)).toBeTruthy();
    fireEvent.change(box, { target: { value: `Look:\n${themeCode(preset('contour')).replace(/(.{30})/g, '$1\n')}` } });
    expect(screen.getByText('Contour. Nothing is saved yet.')).toBeTruthy();
    expect(localStorage.getItem(KEPT_THEMES_KEY)).toBeNull();
    click('Keep Contour');
    await screen.findByText('Kept Contour', undefined, { timeout: 5000 });
    expect(loadKept()[0].colors).toEqual(preset('contour').colors);
  });

  it('under Yours: copy the code, adjust in place, undo', async () => {
    const wrote = vi.fn(async (_: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: wrote }, configurable: true });
    keepTheme(preset('noir'));
    keepTheme({ ...preset('contour'), name: 'Hills' });
    render(<ThemeProvider><ThemeStudioHost /></ThemeProvider>);
    act(() => eventBus.emit('open-themes', {}));
    await screen.findByRole('dialog', { name: 'Themes' }, { timeout: 5000 });
    click('Copy the code of Hills');
    await screen.findByText(/Code for Hills copied/);
    expect(readThemeCode(wrote.mock.calls[0][0])).toMatchObject({ spec: { name: 'Hills' } });
    click('Adjust Hills');
    click('Round');
    click('Done');
    expect(loadKept().map((s) => [s.name, s.corners])).toEqual([['Hills', 'round'], ['Noir', 'sharp']]);
    click('Undo');
    expect(loadKept().map((s) => [s.name, s.corners])).toEqual([['Hills', 'soft'], ['Noir', 'sharp']]);
  });
});
