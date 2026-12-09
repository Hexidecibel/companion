import { describe, expect, it } from 'vitest';
import { nestChildSessions, sessionTitle } from '../threadTree';
import type { SessionSummary } from '../../types';

const s = (id: string, parentId?: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  name: id,
  projectPath: '/p',
  status: 'idle',
  lastActivity: 0,
  ...(parentId ? { thread: { parentId } } : {}),
  ...extra,
});

describe('nestChildSessions', () => {
  it('nests children (and grandchildren) under their top-level parent', () => {
    const t = nestChildSessions([s('main'), s('a', 'main'), s('b', 'main'), s('a1', 'a'), s('solo')]);
    expect(t.topLevel.map((x) => x.id)).toEqual(['main', 'solo']);
    expect(t.childrenOf.get('main')?.map((c) => [c.session.id, c.depth])).toEqual([
      ['a', 1],
      ['a1', 2],
      ['b', 1],
    ]);
    expect(t.childrenOf.has('solo')).toBe(false);
  });

  it('keeps a child top level when its parent is not listed', () => {
    const t = nestChildSessions([s('orphan', 'gone')]);
    expect(t.topLevel.map((x) => x.id)).toEqual(['orphan']);
  });

  it('survives a parent cycle', () => {
    const t = nestChildSessions([s('x', 'y'), s('y', 'x')]);
    expect(t.topLevel.map((x) => x.id).sort()).toEqual(['x', 'y']);
  });

  it('prefers the stored thread title', () => {
    expect(sessionTitle(s('n', undefined, { friendlyName: 'F', thread: { title: 'T' } }))).toBe('T');
    expect(sessionTitle(s('n', undefined, { friendlyName: 'F' }))).toBe('F');
    expect(sessionTitle(s('n'))).toBe('n');
  });
});
