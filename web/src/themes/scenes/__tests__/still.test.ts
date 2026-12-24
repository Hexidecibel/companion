import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThemeSpec } from '../../spec';
import { SHOWPIECES } from '../../presets';
import { fakeGl, installGl } from './fakeGl';

const make = async () => {
  vi.resetModules();
  return import('../still');
};
const ask = (m: Awaited<ReturnType<typeof make>>, s: ThemeSpec) => new Promise<string>((go) => { m.requestStill(s, go); });

describe('still pictures of scenes', () => {
  beforeEach(() => {
    let n = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((go) => { setTimeout(() => go(new Blob(['x']))); });
    URL.createObjectURL = () => `blob:${n++}`;
    URL.revokeObjectURL = () => undefined;
  });
  afterEach(() => vi.restoreAllMocks());

  it('all come from one context that is off the page and given back', async () => {
    const { made } = installGl();
    const m = await make();
    const urls = await Promise.all(SHOWPIECES.map((s) => ask(m, s)));
    expect(new Set(urls).size).toBe(SHOWPIECES.length);
    expect(made).toHaveLength(1);
    expect(made[0].draws).toBe(SHOWPIECES.length);
    expect(document.querySelector('canvas')).toBeNull();
    await vi.waitFor(() => expect(made[0].released).toBe(1), { timeout: 3000 });
    expect(m.readyStill(SHOWPIECES[0])).toBe(urls[0]);
  });

  it('a card that scrolled away is not drawn', async () => {
    const { made } = installGl();
    const m = await make();
    const told = vi.fn();
    m.requestStill(SHOWPIECES[1], told)();
    await ask(m, SHOWPIECES[0]);
    expect(told).not.toHaveBeenCalled();
    expect(made[0].draws).toBe(1);
  });

  it('nothing is drawn while the cards scroll', async () => {
    const { made } = installGl();
    const m = await make();
    const told = vi.fn();
    m.requestStill(SHOWPIECES[0], told);
    for (let i = 0; i < 12; i++) {
      document.dispatchEvent(new Event('scroll'));
      await new Promise((go) => setTimeout(go, 40));
    }
    expect(made).toHaveLength(0);
    await vi.waitFor(() => expect(told).toHaveBeenCalledTimes(1), { timeout: 2000 });
  });

  it('without WebGL nothing is told and it is tried only once', async () => {
    const { spy } = installGl(() => null);
    const m = await make();
    const told = vi.fn();
    m.requestStill(SHOWPIECES[0], told);
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    await new Promise((go) => setTimeout(go, 50));
    const calls = spy.mock.calls.length;
    m.requestStill(SHOWPIECES[1], told);
    await new Promise((go) => setTimeout(go, 50));
    expect(spy.mock.calls.length).toBe(calls);
    expect(told).not.toHaveBeenCalled();
  });

  it('a shader that does not compile leaves the others alone', async () => {
    let n = 0;
    installGl(() => fakeGl({ getProgramParameter: () => n++ > 0 }));
    const m = await make();
    const told = vi.fn();
    m.requestStill(SHOWPIECES[0], told);
    await ask(m, SHOWPIECES[1]);
    expect(told).not.toHaveBeenCalled();
  });
});
