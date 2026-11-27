import { describe, it, expect } from 'vitest';
import { applyBellChange, applyMuteChange, bellFor, bellIndicator, type BellMap } from '../useSessionBell';

describe('session bell state', () => {
  const now = 1_000_000;

  it('defaults to auto (no indicator) and shows on / armed / off', () => {
    const bells: BellMap = new Map();
    expect(bellFor(bells, 'x')).toEqual({ mode: 'auto' });
    expect(bellIndicator({ mode: 'auto' }, now)).toBeNull();
    expect(bellIndicator({ mode: 'auto', armedUntil: now + 1 }, now)).toBe('armed');
    expect(bellIndicator({ mode: 'auto', armedUntil: now - 1 }, now)).toBeNull();
    expect(bellIndicator({ mode: 'on' }, now)).toBe('on');
    expect(bellIndicator({ mode: 'off', armedUntil: now + 1 }, now)).toBe('off');
  });

  it('applies session_bell_changed and drops plain auto entries', () => {
    let bells: BellMap = new Map();
    bells = applyBellChange(bells, { sessionId: 'a', mode: 'auto', armedUntil: now + 5 });
    bells = applyBellChange(bells, { sessionId: 'b', mode: 'on' });
    expect(bellFor(bells, 'a')).toEqual({ mode: 'auto', armedUntil: now + 5 });
    bells = applyBellChange(bells, { sessionId: 'b', mode: 'auto' });
    expect(bells.has('b')).toBe(false);
  });

  it('maps legacy mute changes: muted = off, unmuted = auto, unmuting a non-off bell is a no-op', () => {
    let bells: BellMap = new Map([['on1', { mode: 'on' as const }]]);
    bells = applyMuteChange(bells, 'm', true);
    expect(bellFor(bells, 'm').mode).toBe('off');
    bells = applyMuteChange(bells, 'm', false);
    expect(bellFor(bells, 'm').mode).toBe('auto');
    bells = applyMuteChange(bells, 'on1', false);
    expect(bellFor(bells, 'on1').mode).toBe('on');
  });
});

describe('bell menu items', () => {
  it('offers Auto / On / Off with the current mode disabled', async () => {
    const { bellMenuItems } = await import('../../components/SessionBellIcon');
    const picked: string[] = [];
    const items = bellMenuItems({ mode: 'on' }, (m) => picked.push(m));
    expect(items.map((i) => i?.label)).toEqual(['Bell: Auto', 'Bell: On (current)', 'Bell: Off']);
    expect(items.map((i) => i?.disabled)).toEqual([false, true, false]);
    items[2]?.onClick();
    expect(picked).toEqual(['off']);
  });
});
