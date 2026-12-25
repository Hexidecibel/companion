import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPart } from '../loadPart';

const links = () => [...document.head.querySelectorAll('link')];
const answer = async (event: 'load' | 'error') => { await vi.waitFor(() => expect(links()).toHaveLength(1)); links()[0].dispatchEvent(new Event(event)); };

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 100 }); });
afterEach(() => { vi.useRealTimers(); document.head.innerHTML = ''; });

describe('loadPart', () => {
  it('tries once more after a moment, and no further', async () => {
    const second = vi.fn().mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue('part');
    expect(await loadPart(second)).toBe('part');
    expect(second).toHaveBeenCalledTimes(2);
    const never = vi.fn().mockRejectedValue(new Error('gone'));
    await expect(loadPart(never)).rejects.toThrow('gone');
    expect(never).toHaveBeenCalledTimes(2);
  });

  it('never gives a part without its styles: Vite asks for them only once', async () => {
    // As Vite does it: the first import() fails for the styles, every later one "works".
    let asked = 0;
    const load = async () => { if (!asked++) throw new Error('Unable to preload CSS for /web/assets/g.css'); return 'part'; };
    const first = loadPart(load);
    const failed = expect(first).rejects.toThrow('/web/assets/g.css');
    await answer('error');
    await failed;
    expect(asked).toBe(1);
    // Opened again later, now that they are there.
    const again = loadPart(load);
    await answer('load');
    expect(await again).toBe('part');
    expect(await loadPart(load)).toBe('part');
  });
});
