import { describe, it, expect, vi, beforeEach } from 'vitest';

const sent: Array<{ serverId: string; msg: unknown }> = [];
let connected = true;
const changeHandlers: Array<() => void> = [];

vi.mock('../ConnectionManager', () => ({
  connectionManager: {
    getSnapshots: () => [{ serverId: 'a' }, { serverId: 'b' }],
    getConnection: (serverId: string) => ({
      isConnected: () => connected,
      send: (msg: unknown) => {
        sent.push({ serverId, msg });
        return Promise.resolve();
      },
    }),
    onChange: (h: () => void) => {
      changeHandlers.push(h);
      return () => {};
    },
  },
}));

import { presenceFor, setPresenceSessions } from '../presence';

describe('presence', () => {
  beforeEach(() => {
    sent.length = 0;
    connected = true;
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });

  it('presenceFor picks the server sessions and is never visible with nothing on screen', () => {
    const list = [
      { serverId: 'a', sessionId: 's1' },
      { serverId: 'b', sessionId: 's2' },
      { serverId: 'a', sessionId: 's3' },
    ];
    expect(presenceFor('a', list, true)).toEqual({ sessionId: 's1', sessionIds: ['s1', 's3'], visible: true });
    expect(presenceFor('c', list, true)).toEqual({ sessionId: null, sessionIds: [], visible: false });
  });

  it('tells the right daemon, only on change, clears the old one, and re-sends after a reconnect', () => {
    setPresenceSessions([{ serverId: 'a', sessionId: 's1' }]);
    expect(sent).toEqual([
      { serverId: 'a', msg: { type: 'client_presence', payload: { sessionId: 's1', sessionIds: ['s1'], visible: true } } },
    ]);
    setPresenceSessions([{ serverId: 'a', sessionId: 's1' }]);
    expect(sent).toHaveLength(1);

    setPresenceSessions([{ serverId: 'b', sessionId: 's2' }]);
    expect(sent.slice(1)).toEqual([
      { serverId: 'a', msg: { type: 'client_presence', payload: { sessionId: null, sessionIds: [], visible: false } } },
      { serverId: 'b', msg: { type: 'client_presence', payload: { sessionId: 's2', sessionIds: ['s2'], visible: true } } },
    ]);

    sent.length = 0;
    connected = false;
    changeHandlers.forEach((h) => h());
    connected = true;
    changeHandlers.forEach((h) => h());
    expect(sent).toEqual([
      { serverId: 'b', msg: { type: 'client_presence', payload: { sessionId: 's2', sessionIds: ['s2'], visible: true } } },
    ]);
  });
});
