import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, PULSE_GAIN, SceneLayer, WORK_GAIN, pulseAt } from '../layer';
import type { SceneLook } from '../look';
import { fakeGl, installGl } from './fakeGl';

const loads: string[] = [];
let slowLoad = 0;
vi.mock('../index', () => ({
  loadScene: async (id: string) => {
    loads.push(id);
    if (slowLoad) await new Promise((go) => setTimeout(go, slowLoad));
    return { code: 'vec3 scene(vec2 f) { return uA; }', still: 6, shifts: id === 'holo' };
  },
}));

const look = (id: SceneLook['id'] = 'borealis', accent = '#40ffa0'): SceneLook => ({ id, seed: 3, colors: { bg: '#05060a', accent, accent2: '#8060ff', spark: '#ffffff' }, cap: 0.86 });
const last = <T,>(list: readonly T[]): T => list[list.length - 1];
const canvases = () => document.querySelectorAll('canvas');
const queries: Record<string, { matches: boolean; hear: Set<() => void> }> = {};
const query = (q: string) => (queries[q] ??= { matches: false, hear: new Set() });
const setMedia = (q: string, matches: boolean) => { query(q).matches = matches; query(q).hear.forEach((f) => f()); };
let visible = 'visible';
const setVisible = (v: string) => { visible = v; document.dispatchEvent(new Event('visibilitychange')); };
const nav = (k: string, value: unknown) => Object.defineProperty(navigator, k, { configurable: true, value });
/** Screen refreshes per second of the pretend device, and a delay per frame. */
let frameMs = 1000 / 60;

describe('SceneLayer', () => {
  let layer: SceneLayer;
  let gl: ReturnType<typeof installGl>;
  const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const drawn = async (ms: number) => { const a = layer.frames; await go(ms); return layer.frames - a; };
  const show = async (l: SceneLook | null = look(), flair: 'off' | 'subtle' | 'full' = 'full') => { layer.show(l, flair); await go(50); };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
    frameMs = 1000 / 60;
    let id = 0;
    const pending = new Map<number, ReturnType<typeof setTimeout>>();
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => {
      const n = ++id;
      pending.set(n, setTimeout(() => f(performance.now()), frameMs - (performance.now() % frameMs) || frameMs));
      return n;
    });
    vi.stubGlobal('cancelAnimationFrame', (n: number) => clearTimeout(pending.get(n)));
    vi.stubGlobal('matchMedia', (q: string) => ({
      get matches() { return query(q).matches; },
      addEventListener: (_: string, f: () => void) => query(q).hear.add(f), removeEventListener: (_: string, f: () => void) => query(q).hear.delete(f),
    }));
    for (const k of Object.keys(queries)) delete queries[k];
    visible = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible });
    nav('hardwareConcurrency', 8);
    nav('deviceMemory', 8);
    loads.length = 0;
    slowLoad = 0;
    gl = installGl();
    layer = new SceneLayer();
  });
  afterEach(() => {
    layer.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('draws about 30 frames a second, and 15 after ten seconds without input', async () => {
    await show();
    window.dispatchEvent(new Event('pointerdown'));
    const busy = await drawn(5000);
    expect(busy).toBeGreaterThan(130);
    expect(busy).toBeLessThanOrEqual(151);
    await go(6000);
    const idle = await drawn(4000);
    expect(idle).toBeGreaterThan(50);
    expect(idle).toBeLessThanOrEqual(61);
    window.dispatchEvent(new Event('pointerdown'));
    expect(await drawn(1000)).toBeGreaterThan(25);
  });

  it('asks the screen no more often than it draws, also at 120 Hz', async () => {
    frameMs = 1000 / 120;
    await show();
    const raf = vi.fn(requestAnimationFrame);
    vi.stubGlobal('requestAnimationFrame', raf);
    const n = await drawn(2000);
    expect(n).toBeLessThanOrEqual(61);
    expect(raf.mock.calls.length).toBeLessThanOrEqual(n + 1);
  });

  it('is behind everything, out of reach for taps and screen readers', async () => {
    await show();
    const c = canvases()[0];
    expect(c.className).toBe('scene-canvas');
    expect(c.getAttribute('aria-hidden')).toBe('true');
    expect(document.body.firstElementChild).toBe(c);
  });

  it('does nothing at all while the page is hidden, and goes on without a jump', async () => {
    await show();
    await go(1000);
    const t = layer.state.time;
    setVisible('hidden');
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1); // only the end of the fade
    expect(await drawn(60_000)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    setVisible('visible');
    await go(100);
    expect(layer.state.time - t).toBeLessThan(0.3);
    expect(await drawn(1000)).toBeGreaterThan(25);
  });

  it('rests while the gallery covers the app', async () => {
    await show();
    layer.cover(true);
    expect(await drawn(5000)).toBe(0);
    layer.cover(false);
    expect(await drawn(1000)).toBeGreaterThan(25);
  });

  it.each([['Flair off', 'off', false], ['reduced motion', 'full', true]] as const)('%s: one still frame', async (_, flair, reduced) => {
    query('(prefers-reduced-motion: reduce)').matches = reduced;
    await show(look(), flair);
    expect(canvases().length).toBe(1);
    expect(layer.frames).toBeGreaterThan(0);
    expect(layer.state.time).toBe(6);
    expect(await drawn(10_000)).toBe(0);
    expect(layer.state.running).toBe(false);
  });

  it('reduced motion switched on later stops it, off again starts it', async () => {
    await show();
    setMedia('(prefers-reduced-motion: reduce)', true);
    await go(20);
    expect(await drawn(3000)).toBe(0);
    setMedia('(prefers-reduced-motion: reduce)', false);
    await go(20);
    expect(await drawn(1000)).toBeGreaterThan(25);
  });

  it('forced colours take the scene away, and it returns without them', async () => {
    await show();
    setMedia('(forced-colors: active)', true);
    expect(canvases().length).toBe(0);
    setMedia('(forced-colors: active)', false);
    await go(50);
    expect(canvases().length).toBe(1);
    expect(await drawn(1000)).toBeGreaterThan(25);
  });

  it('Subtle is slower and dimmer', async () => {
    await show();
    const [t0, g0] = [layer.state.time, last(gl.made[0].gains as number[])];
    await go(2000);
    const full = layer.state.time - t0;
    layer.show(look(), 'subtle');
    const t1 = layer.state.time;
    await go(2000);
    expect((layer.state.time - t1) / full).toBeCloseTo(0.5, 1);
    expect(last(gl.made[0].gains as number[])).toBeLessThan(g0 * 0.8);
    expect(gl.made.length).toBe(1);
  });

  it('a fast device keeps moving while typing and scrolling, a slow one holds still and then goes on', async () => {
    await show();
    const during = async () => {
      const a = layer.frames;
      for (let i = 0; i < 20; i++) { window.dispatchEvent(new Event(i % 2 ? 'keydown' : 'scroll')); await go(50); }
      return layer.frames - a;
    };
    expect(await during()).toBeGreaterThan(20);
    nav('deviceMemory', 4);
    expect(await during()).toBeLessThanOrEqual(1);
    const t = layer.state.time;
    await go(LIMITS.hold + 60);
    expect(layer.state.time - t).toBeLessThan(0.25);
    expect(await drawn(1000)).toBeGreaterThan(25);
  });

  it('coming back from idle does not look like a slow device', async () => {
    await show();
    await go(15_000);
    window.dispatchEvent(new Event('scroll'));
    expect(await drawn(1000)).toBeGreaterThan(20);
  });

  it('late frames for 3 s: fewer pixels, twice, then it stands still; showing the page again gives it one more try', async () => {
    await show();
    const widths = [canvases()[0].width];
    frameMs = 90;
    for (let i = 0; i < 20 && !layer.state.frozen; i++) {
      window.dispatchEvent(new Event('pointermove'));
      await go(1000);
      const w = canvases()[0].width;
      if (w !== last(widths)) widths.push(w);
    }
    expect(widths.length).toBe(3);
    expect(widths[1] / widths[0]).toBeCloseTo(0.7, 1);
    expect(widths[2] / widths[0]).toBeCloseTo(0.5, 1);
    expect(layer.state.frozen).toBe(true);
    expect(canvases().length).toBe(1);
    expect(await drawn(20_000)).toBe(0);
    frameMs = 1000 / 60;
    setVisible('hidden');
    setVisible('visible');
    expect(await drawn(1000)).toBeGreaterThan(25);
  });

  /** Frames so late that the scene ends up standing still. */
  const tooSlow = async () => {
    frameMs = 90;
    for (let i = 0; i < 20 && !layer.state.frozen; i++) { window.dispatchEvent(new Event('pointermove')); await go(1000); }
    expect(layer.state.frozen).toBe(true);
    frameMs = 1000 / 60;
  };

  it('being slow belongs to the scene: a lighter one starts fresh, the heavy one is not forgotten', async () => {
    await show(look('borealis'));
    const width = canvases()[0].width;
    await tooSlow();
    await show(look('holo'));
    expect(canvases()[0].width).toBe(width);
    expect(await drawn(1000)).toBeGreaterThan(25);
    // Chosen again: another go, but with few pixels from the start.
    await show(look('borealis'));
    expect(canvases()[0].width / width).toBeCloseTo(0.5, 1);
    expect(await drawn(1000)).toBeGreaterThan(25);
    // The same after a theme without a scene.
    await show(null);
    await show(look('borealis'));
    expect(canvases()[0].width / width).toBeCloseTo(0.5, 1);
  });

  it('a window that is never hidden tries again after two minutes; three goes in all, then it stays still', async () => {
    await show();
    for (let i = 0; i < LIMITS.tries; i++) {
      await tooSlow();
      expect(await drawn(LIMITS.retryAfter - 5000)).toBe(0);
      expect(await drawn(8000)).toBeGreaterThan(40);
    }
    await tooSlow();
    expect(await drawn(LIMITS.retryAfter * 3)).toBe(0);
    setVisible('hidden');
    setVisible('visible');
    await show(look('holo'));
    await show(look('borealis'));
    expect(await drawn(5000)).toBe(0);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
  });

  it('gets some of its pixels back after a good minute, once', async () => {
    await show();
    frameMs = 90;
    for (let i = 0; i < 10 && !layer.state.step; i++) { window.dispatchEvent(new Event('pointermove')); await go(1000); }
    expect(layer.state.step).toBe(1);
    frameMs = 1000 / 60;
    await go(LIMITS.betterAfter + 10_000);
    expect(layer.state.step).toBe(0);
    frameMs = 90;
    for (let i = 0; i < 10 && !layer.state.step; i++) { window.dispatchEvent(new Event('pointermove')); await go(1000); }
    frameMs = 1000 / 60;
    await go(LIMITS.betterAfter * 4);
    expect(layer.state.step).toBe(1);
  });

  it('says after every start whether there is a scene now', async () => {
    const said: boolean[] = [];
    layer.onStart = (up) => said.push(up);
    await show();
    await show(look('borealis', '#ff4080'));
    await show(look('borealis', '#ff4080'), 'subtle');
    expect(said).toEqual([true, true, true]);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    layer.destroy();
    gl = installGl(() => null);
    await show(look('holo'));
    expect(last(said)).toBe(false);
  });

  it('one long pause of the app is not a slow device', async () => {
    await show();
    for (let i = 0; i < 8; i++) {
      window.dispatchEvent(new Event('pointermove'));
      await go(900);
      frameMs = 400;
      await go(400);
      frameMs = 1000 / 60;
    }
    expect(layer.state.step).toBe(0);
  });

  it('half the resolution of the device at most, and never more than the pixel limit', async () => {
    for (const [w, h, dpr] of [[390, 844, 3], [1280, 800, 1], [1280, 800, 2], [3840, 2160, 1], [3440, 1440, 2]]) {
      vi.stubGlobal('innerWidth', w);
      vi.stubGlobal('innerHeight', h);
      vi.stubGlobal('devicePixelRatio', dpr);
      layer.destroy();
      await show();
      const c = canvases()[0];
      expect(c.width).toBeLessThanOrEqual((w * dpr) / 2 + 1);
      expect(c.width * c.height).toBeLessThanOrEqual(LIMITS.pixels * 1.01);
      expect(c.width / c.height).toBeCloseTo(w / h, 1);
    }
  });

  it('a soft keyboard neither reallocates nor moves the picture; a turned phone does', async () => {
    query('(pointer: coarse)').matches = true;
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    await show();
    const c = canvases()[0];
    const before = [c.width, c.height, c.style.height];
    for (const h of [800, 700, 600, 510]) { vi.stubGlobal('innerHeight', h); window.dispatchEvent(new Event('resize')); await go(300); }
    expect([c.width, c.height, c.style.height]).toEqual(before);
    vi.stubGlobal('innerWidth', 844);
    vi.stubGlobal('innerHeight', 390);
    window.dispatchEvent(new Event('resize'));
    await go(300);
    expect(c.width).toBeGreaterThan(c.height);
  });

  it('dragging a window edge resizes once, at the end', async () => {
    await show(look(), 'off');
    const set = vi.spyOn(HTMLCanvasElement.prototype, 'width', 'set');
    for (let w = 1000; w < 1400; w += 20) { vi.stubGlobal('innerWidth', w); window.dispatchEvent(new Event('resize')); await go(30); }
    await go(300);
    expect(set).toHaveBeenCalledTimes(1);
  });

  it('no WebGL, 16 bit numbers or a shader that will not build: no canvas, no error, no timers', async () => {
    const cases = [() => null, () => fakeGl({ getShaderPrecisionFormat: () => ({ precision: 10 }) }), () => fakeGl({ getProgramParameter: () => false })];
    vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const make of cases) {
      gl = installGl(make);
      await show();
      expect(canvases().length).toBe(0);
      expect(document.documentElement.dataset.sceneOn).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
      layer.destroy();
    }
  });

  it('drawn by the processor: one still frame, unless asked otherwise', async () => {
    gl = installGl((o) => (o.failIfMajorPerformanceCaveat ? null : fakeGl()));
    await show();
    expect(layer.frames).toBeGreaterThan(0);
    expect(await drawn(3000)).toBe(0);
    localStorage.setItem('companion_scene_software', '1');
    await show();
    expect(await drawn(1000)).toBeGreaterThan(25);
  });

  it('a lost context shows the gradient, a returned one the scene; after the third loss it stays away', async () => {
    await show();
    await go(1000);
    expect(document.documentElement.dataset.sceneOn).toBe('');
    for (let i = 1; i <= 3; i++) {
      const c = canvases()[0];
      const lost = new Event('webglcontextlost', { cancelable: true });
      last(gl.made).lost = true;
      c.dispatchEvent(lost);
      expect(lost.defaultPrevented).toBe(true);
      expect(document.documentElement.dataset.sceneOn).toBeUndefined();
      expect(await drawn(2000)).toBe(0);
      if (i === 3) break;
      expect(c.style.opacity).toBe('0');
      c.dispatchEvent(new Event('webglcontextrestored'));
      await go(1000);
      expect(canvases().length).toBe(1);
      expect(await drawn(1000)).toBeGreaterThan(25);
    }
    expect(canvases().length).toBe(0);
  });

  it('never more than one canvas and one context, however fast themes are flipped; old ones are given back', async () => {
    slowLoad = 30;
    const ids = ['borealis', 'holo', 'chrome', 'deepsea'] as const;
    let most = 0;
    for (let i = 0; i < 40; i++) {
      layer.show(i % 7 === 6 ? null : look(ids[i % 4], i % 3 ? '#40ffa0' : '#ff4080'), 'full');
      await go(i % 5 === 0 ? 100 : 10);
      most = Math.max(most, canvases().length);
      expect(gl.made.filter((g) => !g.released).length).toBeLessThanOrEqual(1);
    }
    expect(most).toBe(1);
    await show(null);
    await go(2000);
    expect(canvases().length).toBe(0);
    expect(gl.made.every((g) => g.released === 1)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a theme chosen while another one loads: only the last is shown', async () => {
    slowLoad = 200;
    layer.show(look('holo'), 'full');
    await go(50);
    layer.show(look('chrome'), 'full');
    await go(100);
    layer.show(look('deepsea'), 'full');
    await go(400);
    expect(loads).toEqual(['holo', 'chrome', 'deepsea']);
    expect(canvases().length).toBe(1);
    slowLoad = 200;
    layer.show(look('holo'), 'full');
    layer.show(null, 'full');
    await go(500);
    expect(canvases().length).toBe(0);
  });

  it('the same scene in other colours keeps its canvas and program', async () => {
    await show();
    await show(look('borealis', '#ff4080'));
    expect(loads).toEqual(['borealis']);
    expect(gl.made.length).toBe(1);
  });

  it('after two hours the clock starts again behind a fade', async () => {
    await show();
    layer.pin(LIMITS.wrap - 0.5);
    layer.pin(null);
    await go(700);
    expect(canvases()[0].style.opacity).toBe('0');
    await go(LIMITS.fade + 100);
    expect(layer.state.time).toBeLessThan(10);
    expect(canvases()[0].style.opacity).toBe('1');
  });

  describe('reaction', () => {
    const gains = () => gl.made[0].gains as number[];
    const steps = (list: number[]) => Math.max(...list.slice(1).map((g, i) => Math.abs(g - list[i])));

    it('grows a little brighter while Claude works, slowly', async () => {
      await show();
      const calm = last(gains());
      gains().length = 0;
      layer.setWorking(true);
      await go(1000);
      expect(last(gains()) / calm).toBeLessThan(1 + WORK_GAIN * 0.5);
      await go(9000);
      expect(last(gains()) / calm).toBeCloseTo(1 + WORK_GAIN, 1);
      expect(steps(gains())).toBeLessThan(0.01);
      layer.setWorking(false);
      await go(14_000);
      expect(last(gains()) / calm).toBeCloseTo(1, 1);
    });

    it('one soft pulse when a turn ends, however many end at once: far below three flashes a second', async () => {
      await show();
      const calm = last(gains());
      gains().length = 0;
      for (let i = 0; i < 12; i++) { layer.turnEnded(); await go(500); window.dispatchEvent(new Event('pointermove')); }
      const list = gains();
      expect(Math.max(...list) / calm).toBeGreaterThan(1 + PULSE_GAIN * 0.9);
      expect(Math.max(...list) / calm).toBeLessThanOrEqual(1 + PULSE_GAIN + 0.001);
      expect(steps(list)).toBeLessThan(0.02);
      const tops = list.filter((g, i) => i > 0 && g > list[i - 1] && g > (list[i + 1] ?? g)).length;
      expect(tops).toBe(1);
    });

    it('nothing reacts with Flair off', async () => {
      await show(look(), 'off');
      layer.setWorking(true);
      layer.turnEnded();
      expect(await drawn(5000)).toBe(0);
    });

    it('the pulse begins and ends at nothing', () => {
      expect([pulseAt(-1), pulseAt(0), pulseAt(4.2)]).toEqual([0, 0, 0]);
      expect(pulseAt(1.2)).toBeCloseTo(1);
      expect(pulseAt(1.19)).toBeCloseTo(pulseAt(1.21), 2);
    });
  });
});
