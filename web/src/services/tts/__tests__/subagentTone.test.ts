import { describe, expect, it } from 'vitest';
import { InboxChimeTracker } from '../heraldSpeech';
import { toneKindOf } from '../tonePolicy';
import type { HeraldInboxItem } from '../../../types/herald';

const item = (id: string, kind: 'group_done' | 'failed'): HeraldInboxItem => ({
  id,
  serverId: 's',
  sessionId: 'out4',
  sessionName: 'Out4',
  priority: 'finished',
  headline: 'h',
  createdAt: 1,
  heard: false,
  subagents: { kind, agentIds: ['a1'], names: ['Bob'], total: 1, failed: kind === 'failed' ? 1 : 0 },
});

describe('subagent inbox tones', () => {
  it('group done = finished, failed = error', () => {
    expect(toneKindOf(item('g', 'group_done'))).toBe('finished');
    expect(toneKindOf(item('f', 'failed'))).toBe('error');
  });

  it('an agent item plays its chime once', () => {
    const t = new InboxChimeTracker();
    t.handleEvent({ kind: 'inbox', inbox: [] }, 'push');
    expect(t.handleEvent({ kind: 'inbox', inbox: [item('f', 'failed')] }, 'push')).toBe('finished');
    expect(t.handleEvent({ kind: 'inbox', inbox: [item('f', 'failed')] }, 'push')).toBeNull();
    expect(t.handleEvent({ kind: 'inbox', inbox: [item('g', 'group_done')] }, 'push')).toBe('finished');
  });
});
