import { describe, it, expect } from 'vitest';
import { subscribeKeyCheck, markKeyMatched, describeKeyCheck, type KeyCheckEntry } from '../keyCheck';

describe('keyCheck', () => {
  it('records keydowns only while subscribed, and marks matches', () => {
    const seen: KeyCheckEntry[] = [];
    const unsub = subscribeKeyCheck((e) => seen.push(e));
    const ev = new KeyboardEvent('keydown', { key: '1', code: 'Digit1', ctrlKey: true, altKey: true });
    window.dispatchEvent(ev);
    markKeyMatched(ev, 'Mod+Alt+1');
    expect(seen).toHaveLength(2);
    expect(seen[0].matched).toBeNull();
    expect(seen[1].matched).toBe('Mod+Alt+1');
    expect(describeKeyCheck(seen[0])).toBe('Ctrl+Alt + key "1", code Digit1');
    // A handler that runs before the recorder (same window capture phase)
    // records and marks the event; the recorder then leaves it alone.
    const early = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', ctrlKey: true });
    markKeyMatched(early, 'Session switcher');
    window.dispatchEvent(early);
    expect(seen[seen.length - 1].matched).toBe('Session switcher');
    expect(seen[seen.length - 1].key).toBe('Tab');
    const count = seen.length;
    unsub();
    markKeyMatched(new KeyboardEvent('keydown', { key: 'x' }), 'nope');
    expect(seen).toHaveLength(count);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA' }));
    expect(seen).toHaveLength(count);
  });
});
