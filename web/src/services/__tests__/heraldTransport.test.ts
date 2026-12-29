import { describe, expect, it } from 'vitest';
import { dropStuckItems } from '../heraldTransport';
import type { HeraldEvent } from '../../types/herald';

const item = (id: string, over: object = {}) => ({
  id, serverId: 'local', sessionId: id, sessionName: id, priority: 'finished', headline: 'h', createdAt: 1, heard: false, ...over,
});

describe('inbox items of a daemon that still detects stuck sessions', () => {
  const inbox = [
    item('done'),
    item('s', { stuck: { kind: 'loop', kinds: ['loop'], findingId: 'f', summary: 's', count: 5 } }),
    item('agent', { subagents: { kind: 'stuck', agentIds: [], names: [], total: 1, failed: 0, stuckKind: 'loop' } }),
    item('failed', { subagents: { kind: 'failed', agentIds: [], names: [], total: 1, failed: 1 } }),
  ];
  const ids = (l: Array<{ id: string }>) => l.map((i) => i.id);

  it('are dropped from live pushes and snapshots; everything else stays', () => {
    const push = dropStuckItems({ kind: 'inbox', inbox } as HeraldEvent);
    expect(push.kind === 'inbox' && ids(push.inbox)).toEqual(['done', 'failed']);
    const snap = dropStuckItems({ kind: 'state', state: { inbox, messages: [] } } as unknown as HeraldEvent);
    expect(snap.kind === 'state' && ids(snap.state.inbox)).toEqual(['done', 'failed']);
  });

  it('other events pass through untouched', () => {
    const e = { kind: 'busy', busy: true } as unknown as HeraldEvent;
    expect(dropStuckItems(e)).toBe(e);
  });
});
