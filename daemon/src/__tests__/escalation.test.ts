import { EscalationService, EscalationEvent } from '../escalation';
import { NotificationStore } from '../notification-store';
import { PushNotificationService } from '../push';
import { NotificationEventType, DEFAULT_ESCALATION_CONFIG } from '../types';

// Mock NotificationStore — in-memory, no filesystem
function createMockStore(
  overrides?: Partial<ReturnType<NotificationStore['getEscalation']>>,
  // Tests written before bells behave like bell "on"; bell tests pass 'auto'.
  opts: { defaultBell?: 'off' | 'on' | 'auto' } = {}
): NotificationStore {
  const defaultBell = opts.defaultBell ?? 'on';
  const bells = new Map<string, { mode: 'off' | 'on' | 'auto'; armedUntil?: number }>();
  const config = { ...DEFAULT_ESCALATION_CONFIG, ...overrides };
  const devices = new Map<
    string,
    { token: string; deviceId: string; registeredAt: number; lastSeen: number }
  >();
  const mutedSessions = new Set<string>();
  const history: unknown[] = [];

  return {
    getEscalation: () => ({ ...config }),
    setEscalation: jest.fn(),
    getDevices: () => Array.from(devices.values()),
    setDevice: (d: { token: string; deviceId: string; registeredAt: number; lastSeen: number }) => {
      devices.set(d.deviceId, d);
    },
    removeDevice: (id: string) => devices.delete(id),
    getDeviceCount: () => devices.size,
    updateDeviceLastSeen: jest.fn(),
    getMutedSessions: () => Array.from(mutedSessions),
    isSessionMuted: (id: string) => mutedSessions.has(id) || bells.get(id)?.mode === 'off',
    setSessionMuted: (id: string, muted: boolean) => {
      if (muted) mutedSessions.add(id);
      else mutedSessions.delete(id);
    },
    getSessionBell: (id: string) => ({ ...(bells.get(id) ?? { mode: defaultBell }) }),
    setSessionBell: (id: string, mode: 'off' | 'on' | 'auto') => {
      const bell = { ...(bells.get(id) ?? {}), mode };
      bells.set(id, bell);
      return { ...bell };
    },
    armSessionBell: (id: string, until: number) => {
      const bell = { ...(bells.get(id) ?? { mode: defaultBell }), armedUntil: until };
      bells.set(id, bell);
      return { ...bell };
    },
    addHistoryEntry: jest.fn((entry) => ({ ...entry, id: 'test-id', timestamp: Date.now() })),
    getHistory: () => ({ entries: history as any[], total: history.length }),
    clearHistory: () => {
      history.length = 0;
    },
    flush: jest.fn(),
    getDevice: jest.fn(),
  } as unknown as NotificationStore;
}

// Mock PushNotificationService
function createMockPush(): PushNotificationService & {
  sendToAllDevicesCalls: Array<{
    preview: string;
    eventType: NotificationEventType;
    sessionId?: string;
    sessionName?: string;
  }>;
  consolidatedCalls: Array<{ title: string; body: string }>;
  nextResult: { sent: number; failed: number };
} {
  const sendToAllDevicesCalls: Array<{
    preview: string;
    eventType: NotificationEventType;
    sessionId?: string;
    sessionName?: string;
  }> = [];
  const consolidatedCalls: Array<{ title: string; body: string }> = [];
  type SendResult = { sent: number; failed: number };
  const mock: Record<string, unknown> & { nextResult: SendResult } = {
    sendToAllDevicesCalls,
    consolidatedCalls,
    nextResult: { sent: 1, failed: 0 },
    sendToAllDevices: jest.fn(
      (
        preview: string,
        eventType: NotificationEventType,
        sessionId?: string,
        sessionName?: string
      ): Promise<SendResult> => {
        sendToAllDevicesCalls.push({ preview, eventType, sessionId, sessionName });
        return Promise.resolve(mock.nextResult);
      }
    ),
    sendConsolidatedNotification: jest.fn((title: string, body: string): Promise<SendResult> => {
      consolidatedCalls.push({ title, body });
      return Promise.resolve(mock.nextResult);
    }),
    registerDevice: jest.fn(),
    unregisterDevice: jest.fn(),
    isEnabled: () => true,
    getRegisteredDeviceCount: () => 0,
    getStore: jest.fn(),
    sendTestNotification: jest.fn(),
    updateDeviceLastSeen: jest.fn(),
    getTitleForEvent: (eventType: NotificationEventType) => {
      const map: Record<NotificationEventType, string> = {
        needs_input: 'Needs your input',
        waiting_for_input: 'Waiting for input',
        error_detected: 'Ended with an error',
        session_completed: 'Session completed',
        worker_waiting: 'Worker needs input',
        worker_error: 'Worker error',
        work_group_ready: 'Work group ready to merge',
        usage_warning: 'Usage warning',
      };
      return map[eventType];
    },
  };
  return mock as unknown as PushNotificationService & {
    sendToAllDevicesCalls: typeof sendToAllDevicesCalls;
    consolidatedCalls: typeof consolidatedCalls;
    nextResult: { sent: number; failed: number };
  };
}

function makeEvent(overrides?: Partial<EscalationEvent>): EscalationEvent {
  return {
    eventType: 'needs_input',
    sessionId: 'session-1',
    sessionName: 'test-session',
    content: 'Claude is waiting for your input',
    ...overrides,
  };
}

describe('EscalationService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('handleEvent', () => {
    it('should broadcast when event type is enabled', () => {
      const store = createMockStore();
      const push = createMockPush();
      const service = new EscalationService(store, push);

      const result = service.handleEvent(makeEvent());

      expect(result.shouldBroadcast).toBe(true);
      expect(result.pendingEvent).toBeDefined();
      expect(result.pendingEvent?.eventType).toBe('needs_input');
      service.destroy();
    });

    it('should not broadcast when event type is disabled', () => {
      const store = createMockStore();
      // Disable needs_input in the config
      (store.getEscalation as jest.Mock) = jest.fn(() => ({
        ...DEFAULT_ESCALATION_CONFIG,
        events: { ...DEFAULT_ESCALATION_CONFIG.events, needs_input: false },
      }));
      const push = createMockPush();
      const service = new EscalationService(store, push);

      const result = service.handleEvent(makeEvent());

      expect(result.shouldBroadcast).toBe(false);
      service.destroy();
    });

    it('should not broadcast when session is muted', () => {
      const store = createMockStore();
      store.setSessionMuted('session-1', true);
      const push = createMockPush();
      const service = new EscalationService(store, push);

      const result = service.handleEvent(makeEvent({ sessionId: 'session-1' }));

      expect(result.shouldBroadcast).toBe(false);
      service.destroy();
    });

    it('should log to history on broadcast', () => {
      const store = createMockStore();
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent());

      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(store.addHistoryEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'needs_input',
          tier: 'browser',
          sessionId: 'session-1',
        })
      );
      service.destroy();
    });
  });

  describe('push delivery result', () => {
    const pushEntries = (store: NotificationStore) =>
      // eslint-disable-next-line @typescript-eslint/unbound-method
      (store.addHistoryEntry as jest.Mock).mock.calls.filter(([e]) => e.tier === 'push');

    it('records a push history entry only when a device accepted it', async () => {
      const store = createMockStore({ pushDelaySeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.handleEvent(makeEvent());
      await Promise.resolve();
      await Promise.resolve();
      expect(pushEntries(store)).toHaveLength(1);
      service.destroy();
    });

    it('records nothing when every device failed (e.g. Firebase not set up)', async () => {
      const store = createMockStore({ pushDelaySeconds: 0 });
      const push = createMockPush();
      push.nextResult = { sent: 0, failed: 3 };
      const service = new EscalationService(store, push);
      service.handleEvent(makeEvent());
      await Promise.resolve();
      await Promise.resolve();
      expect(pushEntries(store)).toHaveLength(0);
      service.destroy();
    });
  });

  describe('rate limit (push-only backstop)', () => {
    it('never blocks the in-app tier: a new episode right after still broadcasts', () => {
      const store = createMockStore({ rateLimitSeconds: 60, pushDelaySeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      expect(service.handleEvent(makeEvent({ episodeKey: 'a' })).shouldBroadcast).toBe(true);
      expect(service.handleEvent(makeEvent({ episodeKey: 'b' })).shouldBroadcast).toBe(true);
      // ...but only the first pushed at once.
      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });

    describe('a new prompt within the window is pushed when it ends', () => {
      const setup = (over = {}) => {
        const push = createMockPush();
        const store = createMockStore({ rateLimitSeconds: 60, pushDelaySeconds: 0, ...over });
        const service = new EscalationService(store, push);
        const ask = (key: string, extra = {}) =>
          service.handleEvent(
            makeEvent({
              eventType: 'needs_input',
              episodeKey: key,
              content: `box ${key}`,
              ...extra,
            })
          );
        const bodies = () => push.consolidatedCalls.map((c) => c.body);
        const pass = (s: number) => jest.advanceTimersByTimeAsync(s * 1000);
        return { push, store, service, ask, bodies, pass };
      };
      const text = (k: string) => expect.stringContaining(`box ${k}`);

      it('once, at the end of the window, and the same prompt never again', async () => {
        const t = setup();
        t.ask('a');
        await t.pass(10);
        t.ask('b');
        await t.pass(5);
        t.ask('b');
        await t.pass(44);
        expect(t.bodies()).toEqual([text('a')]);
        await t.pass(2);
        expect(t.bodies()).toEqual([text('a'), text('b')]);
        t.ask('b');
        t.ask('a');
        await t.pass(300);
        expect(t.bodies()).toHaveLength(2);
        t.service.destroy();
      });

      it('a burst is one push, for the last prompt', async () => {
        const t = setup();
        for (let i = 0; i < 20; i++) {
          t.ask(`${i}`);
          await t.pass(2);
        }
        await t.pass(120);
        expect(t.bodies()).toEqual([text('0'), text('19')]);
        t.service.destroy();
      });

      describe('two sessions', () => {
        const other = { sessionId: 'other', sessionName: 'Other' };
        const waiting = async () => {
          const t = setup();
          t.ask('a');
          await t.pass(10);
          t.ask('b'); // held for 50 s
          return t;
        };

        it("one's push leaves the other's held one, and counts only itself", async () => {
          const t = await waiting();
          t.ask('c', other);
          expect(t.bodies()).toEqual([text('a'), text('c')]);
          await t.pass(49);
          expect(t.bodies()).toHaveLength(2);
          await t.pass(2);
          expect(t.bodies()).toEqual([text('a'), text('c'), text('b')]);
          t.service.destroy();
        });

        it('each is looked at before its own push', async () => {
          const t = await waiting();
          const checked: string[] = [];
          t.service.setStillOpenCheck(async (id) => (checked.push(id), id === 'other'));
          t.ask('c', other);
          t.ask('d', other); // held too
          await t.pass(120);
          expect(checked.sort()).toEqual([makeEvent().sessionId, 'other'].sort());
          expect(t.bodies()).toEqual([text('a'), text('c'), text('d')]);
          t.service.destroy();
        });
      });

      it('keeps nothing of a prompt that was answered, or pushed', async () => {
        const t = setup();
        const kept = () => {
          const s = t.service as unknown as Record<string, { size: number }>;
          return s.pendingEvents.size + s.promptKeys.size + s.timers.size;
        };
        t.ask('a');
        expect(kept()).toBe(0);
        t.ask('b');
        expect(kept()).toBe(3);
        t.service.acknowledgeSession(makeEvent().sessionId);
        expect(kept()).toBe(0);
        t.service.destroy();
      });

      it('a steady stream stays at one per window', async () => {
        const t = setup();
        for (let i = 0; i < 100; i++) {
          t.ask(`${i}`);
          await t.pass(6);
        }
        expect(t.bodies().length).toBeGreaterThanOrEqual(9);
        expect(t.bodies().length).toBeLessThanOrEqual(11);
        t.service.destroy();
      });

      it('dropped when answered; the window still counts for the next one', async () => {
        const t = setup();
        t.ask('a');
        await t.pass(5);
        t.ask('b');
        t.service.acknowledgeSession('session-1');
        await t.pass(10);
        t.ask('c');
        await t.pass(44);
        expect(t.bodies()).toEqual([text('a')]);
        await t.pass(2);
        expect(t.bodies()).toEqual([text('a'), text('c')]);
        t.service.destroy();
      });

      it('dropped when the prompt is no longer up, muted or being viewed at the end', async () => {
        for (const how of ['gone', 'muted', 'viewed']) {
          const t = setup();
          const keys: string[][] = [];
          t.service.setStillOpenCheck(async (_id, k) => (keys.push([...k]), how !== 'gone'));
          t.ask('a');
          expect(keys).toEqual([]);
          t.ask('b');
          t.ask('b2', { sameAs: ['b'] }); // the same prompt under another key
          if (how === 'muted') t.store.setSessionMuted('session-1', true);
          if (how === 'viewed') t.service.setViewedCheck(() => true);
          await t.pass(120);
          expect(t.bodies()).toHaveLength(1);
          if (how !== 'muted') expect(keys).toEqual([['b', 'b2']]);
          t.service.destroy();
        }
      });

      it('a check that fails does not cost the push', async () => {
        const t = setup();
        t.service.setStillOpenCheck(() => Promise.reject(new Error('x')));
        t.ask('a');
        t.ask('b');
        await t.pass(61);
        expect(t.bodies()).toHaveLength(2);
        t.service.destroy();
      });

      it('answered while the check runs: dropped', async () => {
        const t = setup();
        let done!: (v: boolean) => void;
        t.service.setStillOpenCheck(() => new Promise((r) => (done = r)));
        t.ask('a');
        t.ask('b');
        await t.pass(61);
        t.service.acknowledgeSession('session-1');
        done(true);
        await t.pass(1);
        expect(t.bodies()).toHaveLength(1);
        t.service.destroy();
      });

      it('with a grace delay: a prompt that replaces one not pushed yet takes its place', async () => {
        const t = setup({ pushDelaySeconds: 30 });
        t.ask('a');
        await t.pass(10);
        t.ask('b');
        await t.pass(29);
        expect(t.bodies()).toEqual([]);
        await t.pass(2);
        expect(t.bodies()).toEqual([text('b')]);
        t.ask('c'); // pushed at 40: the window ends at 100
        await t.pass(55);
        expect(t.bodies()).toHaveLength(1);
        await t.pass(5);
        expect(t.bodies()).toEqual([text('b'), text('c')]);
        t.service.destroy();
      });

      it('an urgent one goes at once and replaces the held one', async () => {
        const t = setup();
        t.ask('a');
        t.ask('b');
        t.ask('c', { immediate: true });
        await t.pass(120);
        expect(t.bodies()).toEqual([text('a'), text('c')]);
        t.service.destroy();
      });

      it('a finished turn within the window is still not pushed', async () => {
        const t = setup({ pushOnDone: true });
        t.ask('a');
        t.ask('m', { eventType: 'waiting_for_input' });
        await t.pass(120);
        expect(t.bodies()).toHaveLength(1);
        t.service.destroy();
      });
    });

    it('is per session', () => {
      const store = createMockStore({ rateLimitSeconds: 60, pushDelaySeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.handleEvent(makeEvent({ sessionId: 'session-1' }));
      service.handleEvent(makeEvent({ sessionId: 'session-2' }));
      expect(push.consolidatedCalls).toHaveLength(2);
      service.destroy();
    });

    it('does nothing when set to 0', () => {
      const store = createMockStore({ rateLimitSeconds: 0, pushDelaySeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.handleEvent(makeEvent({ episodeKey: 'a' }));
      service.handleEvent(makeEvent({ episodeKey: 'b' }));
      expect(push.consolidatedCalls).toHaveLength(2);
      service.destroy();
    });
  });

  describe('needs-you episodes', () => {
    it('notifies at most once per episode (same key: no new history, no second push)', () => {
      const store = createMockStore({ pushDelaySeconds: 0, rateLimitSeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      expect(service.handleEvent(makeEvent({ episodeKey: 'prompt:x' })).shouldBroadcast).toBe(true);
      expect(service.handleEvent(makeEvent({ episodeKey: 'prompt:x' })).shouldBroadcast).toBe(
        false
      );
      expect(push.consolidatedCalls).toHaveLength(1);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(
        (store.addHistoryEntry as jest.Mock).mock.calls.filter(([e]) => e.tier === 'browser')
      ).toHaveLength(1);
      service.destroy();
    });

    it('the same wait under another key (transcript first, then the box) is told once', () => {
      const store = createMockStore({ pushDelaySeconds: 0, rateLimitSeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.handleEvent(makeEvent({ episodeKey: 'prompt:guess' }));
      const box = makeEvent({ episodeKey: 'prompt:box', sameAs: ['prompt:guess'] });
      expect(service.handleEvent(box).shouldBroadcast).toBe(false);
      expect(service.handleEvent(makeEvent({ episodeKey: 'prompt:box' })).shouldBroadcast).toBe(
        false
      );
      // Another box is news.
      expect(service.handleEvent(makeEvent({ episodeKey: 'prompt:next' })).shouldBroadcast).toBe(
        true
      );
      expect(push.consolidatedCalls).toHaveLength(2);
      service.destroy();
    });

    it('a new wait after the session worked again (acknowledged) is a new episode', () => {
      const store = createMockStore({ pushDelaySeconds: 0, rateLimitSeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.handleEvent(makeEvent({ episodeKey: 'prompt:x' }));
      service.acknowledgeSession('session-1');
      expect(service.handleEvent(makeEvent({ episodeKey: 'prompt:x' })).shouldBroadcast).toBe(true);
      expect(push.consolidatedCalls).toHaveLength(2);
      service.destroy();
    });
  });

  describe('done vs needs you', () => {
    it('a finished turn (waiting_for_input) is in-app only by default', () => {
      const store = createMockStore({ pushDelaySeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      const r = service.handleEvent(makeEvent({ eventType: 'waiting_for_input' }));
      expect(r.shouldBroadcast).toBe(true);
      jest.advanceTimersByTime(600_000);
      expect(push.consolidatedCalls).toHaveLength(0);
      expect(service.getPendingEvents()).toHaveLength(0);
      service.destroy();
    });

    it('pushOnDone makes a finished turn push too', () => {
      const store = createMockStore({ pushDelaySeconds: 0, pushOnDone: true });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.handleEvent(makeEvent({ eventType: 'waiting_for_input' }));
      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });

    it('needs_input pushes with its own title', () => {
      const store = createMockStore({ pushDelaySeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.handleEvent(
        makeEvent({ eventType: 'needs_input', content: 'Allow Bash: rm -rf dist?' })
      );
      expect(push.consolidatedCalls).toEqual([
        { title: 'Needs your input', body: 'test-session: Allow Bash: rm -rf dist?' },
      ]);
      service.destroy();
    });
  });

  describe('client presence (being viewed)', () => {
    it('no push while the session is on screen; in-app still shows it', () => {
      const push = createMockPush();
      const service = new EscalationService(
        createMockStore({ pushDelaySeconds: 0, rateLimitSeconds: 0 }),
        push
      );
      service.setViewedCheck((id) => id === 'session-1');
      expect(service.handleEvent(makeEvent()).shouldBroadcast).toBe(true);
      expect(push.consolidatedCalls).toHaveLength(0);
      service.handleEvent(makeEvent({ sessionId: 'session-2', episodeKey: 'x' }));
      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });

    it('opening the session during the grace delay drops the push and keeps the episode', () => {
      const push = createMockPush();
      const service = new EscalationService(
        createMockStore({ pushDelaySeconds: 45, rateLimitSeconds: 0 }),
        push
      );
      let viewed = false;
      service.setViewedCheck(() => viewed);
      service.handleEvent(makeEvent({ episodeKey: 'q' }));
      viewed = true;
      jest.advanceTimersByTime(45_000);
      expect(push.consolidatedCalls).toHaveLength(0);
      viewed = false;
      // Same prompt: already seen, not notified again.
      expect(service.handleEvent(makeEvent({ episodeKey: 'q' })).shouldBroadcast).toBe(false);
      service.destroy();
    });

    it('cancelPushes cancels scheduled pushes for that session only', () => {
      const push = createMockPush();
      const service = new EscalationService(
        createMockStore({ pushDelaySeconds: 45, rateLimitSeconds: 0 }),
        push
      );
      service.handleEvent(makeEvent({ episodeKey: 'a' }));
      service.handleEvent(makeEvent({ sessionId: 'session-2', episodeKey: 'b' }));
      expect(service.cancelPushes('session-1')).toBe(1);
      jest.advanceTimersByTime(45_000);
      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });
  });

  describe('session bell', () => {
    const cfg = { pushDelaySeconds: 0, rateLimitSeconds: 0 };

    it('auto and unarmed: in-app only, no push', () => {
      const push = createMockPush();
      const service = new EscalationService(createMockStore(cfg, { defaultBell: 'auto' }), push);
      expect(service.handleEvent(makeEvent()).shouldBroadcast).toBe(true);
      expect(push.consolidatedCalls).toHaveLength(0);
      service.destroy();
    });

    it('auto and armed by an interaction: pushes; expired window: does not', () => {
      const store = createMockStore({ ...cfg, bellAutoWindowMinutes: 10 }, { defaultBell: 'auto' });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      const bell = service.noteUserInteraction('session-1');
      expect(bell.mode).toBe('auto');
      expect(bell.armedUntil).toBe(Date.now() + 10 * 60_000);
      service.handleEvent(makeEvent({ episodeKey: 'a' }));
      expect(push.consolidatedCalls).toHaveLength(1);

      jest.advanceTimersByTime(10 * 60_000 + 1);
      service.acknowledgeSession('session-1');
      service.handleEvent(makeEvent({ episodeKey: 'b' }));
      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });

    it('on: pushes without an interaction', () => {
      const store = createMockStore(cfg, { defaultBell: 'auto' });
      store.setSessionBell('session-1', 'on');
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.handleEvent(makeEvent());
      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });

    it('off: nothing at all, even when armed', () => {
      const store = createMockStore(cfg, { defaultBell: 'auto' });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.noteUserInteraction('session-1');
      store.setSessionBell('session-1', 'off');
      expect(service.handleEvent(makeEvent()).shouldBroadcast).toBe(false);
      expect(push.consolidatedCalls).toHaveLength(0);
      service.destroy();
    });

    it('an interaction resets the episode and cancels a pending push', () => {
      const store = createMockStore(
        { pushDelaySeconds: 45, rateLimitSeconds: 0 },
        { defaultBell: 'on' }
      );
      const push = createMockPush();
      const service = new EscalationService(store, push);
      service.handleEvent(makeEvent({ episodeKey: 'q1' }));
      service.noteUserInteraction('session-1');
      jest.advanceTimersByTime(45_000);
      expect(push.consolidatedCalls).toHaveLength(0);
      // Same prompt again after the interaction is a new episode.
      service.handleEvent(makeEvent({ episodeKey: 'q1' }));
      jest.advanceTimersByTime(45_000);
      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });

    it('session-less events (work group ready, usage) are not gated by auto arming', () => {
      const push = createMockPush();
      const service = new EscalationService(createMockStore(cfg, { defaultBell: 'auto' }), push);
      service.handleEvent(
        makeEvent({ eventType: 'work_group_ready', sessionId: 'workgroup:g1', content: 'ready' })
      );
      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });
  });

  describe('push escalation', () => {
    it('should send push after delay', () => {
      const store = createMockStore({ pushDelaySeconds: 300 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent());
      expect(push.consolidatedCalls).toHaveLength(0);

      // Advance to push time
      jest.advanceTimersByTime(300_000);

      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });

    it('should send push immediately when pushDelaySeconds is 0', () => {
      const store = createMockStore({ pushDelaySeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent());

      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });

    it('should not send push if acknowledged before timer fires', () => {
      const store = createMockStore({ pushDelaySeconds: 300 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent({ sessionId: 'session-1' }));

      // User acknowledges (views session) before push timer
      jest.advanceTimersByTime(100_000);
      service.acknowledgeSession('session-1');

      // Push timer fires but event is acknowledged
      jest.advanceTimersByTime(200_000);

      expect(push.consolidatedCalls).toHaveLength(0);
      service.destroy();
    });
  });

  describe('consolidated notifications', () => {
    it('should consolidate multiple pending events into one push', () => {
      const store = createMockStore({ pushDelaySeconds: 300, rateLimitSeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      // Multiple events from different sessions
      service.handleEvent(makeEvent({ sessionId: 's1', sessionName: 'Project A' }));
      service.handleEvent(makeEvent({ sessionId: 's2', sessionName: 'Project B' }));
      service.handleEvent(
        makeEvent({
          sessionId: 's3',
          sessionName: 'Project C',
          eventType: 'error_detected',
        })
      );

      // First timer fires — should consolidate all pending
      jest.advanceTimersByTime(300_000);

      expect(push.consolidatedCalls).toHaveLength(1);
      const call = push.consolidatedCalls[0];
      expect(call.title).toContain('3 sessions need attention');
      expect(call.body).toContain('2 waiting');
      expect(call.body).toContain('1 error');

      service.destroy();
    });

    it('should send specific message for single event', () => {
      const store = createMockStore({ pushDelaySeconds: 300 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent({ sessionName: 'My Session' }));

      jest.advanceTimersByTime(300_000);

      expect(push.consolidatedCalls).toHaveLength(1);
      const call = push.consolidatedCalls[0];
      expect(call.title).toBe('Needs your input');
      expect(call.body).toContain('My Session');

      service.destroy();
    });

    it('should not send already-acknowledged events in consolidated push', () => {
      const store = createMockStore({ pushDelaySeconds: 300, rateLimitSeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent({ sessionId: 's1', sessionName: 'Project A' }));
      service.handleEvent(makeEvent({ sessionId: 's2', sessionName: 'Project B' }));

      // Acknowledge s1
      service.acknowledgeSession('s1');

      // Timer fires — only s2 should be in the push
      jest.advanceTimersByTime(300_000);

      expect(push.consolidatedCalls).toHaveLength(1);
      const call = push.consolidatedCalls[0];
      // Single event — specific message
      expect(call.title).toBe('Needs your input');
      expect(call.body).toContain('Project B');

      service.destroy();
    });
  });

  describe('acknowledgeSession', () => {
    it('should cancel pending push for acknowledged session', () => {
      const store = createMockStore({ pushDelaySeconds: 300 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent({ sessionId: 'session-1' }));
      service.acknowledgeSession('session-1');

      jest.advanceTimersByTime(300_000);

      expect(push.consolidatedCalls).toHaveLength(0);
      service.destroy();
    });

    it('should not affect other sessions when acknowledging one', () => {
      const store = createMockStore({ pushDelaySeconds: 300, rateLimitSeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent({ sessionId: 's1', sessionName: 'Proj A' }));
      service.handleEvent(makeEvent({ sessionId: 's2', sessionName: 'Proj B' }));

      service.acknowledgeSession('s1');

      jest.advanceTimersByTime(300_000);

      // Only s2 should have triggered push
      expect(push.consolidatedCalls).toHaveLength(1);
      expect(push.consolidatedCalls[0].body).toContain('Proj B');
      service.destroy();
    });
  });

  describe('quiet hours', () => {
    it('should suppress push during quiet hours', () => {
      const store = createMockStore({ pushDelaySeconds: 0 });
      // Override getEscalation to enable quiet hours
      const origGet = store.getEscalation.bind(store);
      (store as any).getEscalation = () => ({
        ...origGet(),
        quietHours: { enabled: true, start: '00:00', end: '23:59' },
      });

      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent());

      // Push should not be sent (we're always in quiet hours with 00:00-23:59)
      expect(push.consolidatedCalls).toHaveLength(0);
      service.destroy();
    });

    it('should allow push outside quiet hours', () => {
      const store = createMockStore({ pushDelaySeconds: 0 });
      const origGet = store.getEscalation.bind(store);
      // Quiet hours from 03:00 to 03:01 — almost never active
      (store as any).getEscalation = () => ({
        ...origGet(),
        quietHours: { enabled: false, start: '03:00', end: '03:01' },
      });

      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent());

      expect(push.consolidatedCalls).toHaveLength(1);
      service.destroy();
    });
  });

  describe('getPendingEvents', () => {
    it('should return only unacknowledged, unsent events', () => {
      const store = createMockStore({ pushDelaySeconds: 300, rateLimitSeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent({ sessionId: 's1' }));
      service.handleEvent(makeEvent({ sessionId: 's2' }));

      expect(service.getPendingEvents()).toHaveLength(2);

      service.acknowledgeSession('s1');

      expect(service.getPendingEvents()).toHaveLength(1);
      expect(service.getPendingEvents()[0].sessionId).toBe('s2');

      service.destroy();
    });
  });

  describe('multiple event types', () => {
    it('should handle all enabled event types', () => {
      const store = createMockStore({ rateLimitSeconds: 0 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      // These are enabled by default
      const enabledTypes: NotificationEventType[] = [
        'waiting_for_input',
        'error_detected',
        'worker_waiting',
        'worker_error',
        'work_group_ready',
      ];

      for (const eventType of enabledTypes) {
        const result = service.handleEvent(
          makeEvent({
            eventType,
            sessionId: `session-${eventType}`,
          })
        );
        expect(result.shouldBroadcast).toBe(true);
      }

      // session_completed is disabled by default
      const result = service.handleEvent(
        makeEvent({
          eventType: 'session_completed',
          sessionId: 'session-completed',
        })
      );
      expect(result.shouldBroadcast).toBe(false);

      service.destroy();
    });
  });

  describe('error_detected (turn ended on an error)', () => {
    const errorEvent = (o: Partial<EscalationEvent> = {}) =>
      makeEvent({ eventType: 'error_detected', content: 'Bash: FAIL auth.test.ts', ...o });

    it('broadcasts and pushes after the push delay with the tool + line preview', () => {
      const store = createMockStore({ pushDelaySeconds: 30 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      expect(service.handleEvent(errorEvent()).shouldBroadcast).toBe(true);
      jest.advanceTimersByTime(29_000);
      expect(push.consolidatedCalls).toHaveLength(0);
      jest.advanceTimersByTime(2_000);
      expect(push.consolidatedCalls).toEqual([
        { title: 'Ended with an error', body: 'test-session: Bash: FAIL auth.test.ts' },
      ]);
      service.destroy();
    });

    it('the same error is notified once; another session or a new error still is', () => {
      const store = createMockStore({ rateLimitSeconds: 60 });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      expect(service.handleEvent(errorEvent()).shouldBroadcast).toBe(true);
      expect(service.handleEvent(errorEvent()).shouldBroadcast).toBe(false);
      expect(service.handleEvent(makeEvent()).shouldBroadcast).toBe(true); // needs you right after
      expect(service.handleEvent(errorEvent({ sessionId: 'other' })).shouldBroadcast).toBe(true);
      service.destroy();
    });

    it('does nothing when the error type is toggled off, or the session is muted', () => {
      const store = createMockStore({
        events: { ...DEFAULT_ESCALATION_CONFIG.events, error_detected: false },
        pushDelaySeconds: 0,
      });
      const push = createMockPush();
      const service = new EscalationService(store, push);
      expect(service.handleEvent(errorEvent()).shouldBroadcast).toBe(false);
      expect(push.consolidatedCalls).toHaveLength(0);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(store.addHistoryEntry).not.toHaveBeenCalled();
      service.destroy();

      const store2 = createMockStore({ pushDelaySeconds: 0 });
      store2.setSessionMuted('session-1', true);
      const service2 = new EscalationService(store2, push);
      expect(service2.handleEvent(errorEvent()).shouldBroadcast).toBe(false);
      expect(push.consolidatedCalls).toHaveLength(0);
      service2.destroy();
    });
  });

  describe('cleanup', () => {
    it('should destroy cleanly with pending timers', () => {
      const store = createMockStore({ pushDelaySeconds: 300 });
      const push = createMockPush();
      const service = new EscalationService(store, push);

      service.handleEvent(makeEvent({ sessionId: 's1' }));
      service.handleEvent(makeEvent({ sessionId: 's2' }));

      // Should not throw
      service.destroy();

      // Timers should be cancelled — advancing should not trigger push
      jest.advanceTimersByTime(300_000);
      expect(push.consolidatedCalls).toHaveLength(0);
    });
  });
});

describe('immediate events (a prompt that runs out)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('push at once and past the rate limit, others wait', () => {
    const push = createMockPush();
    const store = createMockStore({ pushDelaySeconds: 300, rateLimitSeconds: 60 });
    store.setDevice({ token: 't', deviceId: 'd', registeredAt: 1, lastSeen: 1 });
    const service = new EscalationService(store, push);
    service.handleEvent(makeEvent({ sessionId: 'other', content: 'first' }));
    expect(push.consolidatedCalls).toHaveLength(0);
    service.handleEvent(makeEvent({ content: 'rm 1', immediate: true }));
    service.handleEvent(makeEvent({ content: 'rm 2', immediate: true }));
    const bodies = () => push.consolidatedCalls.map((c) => c.body);
    expect(bodies()).toEqual(['test-session: rm 1', 'test-session: rm 2']);
    jest.advanceTimersByTime(300_000);
    expect(bodies()[2]).toBe('test-session: first');
    service.destroy();
  });

  it('a muted session stays quiet', () => {
    const push = createMockPush();
    const store = createMockStore();
    store.setSessionMuted('session-1', true);
    const service = new EscalationService(store, push);
    service.handleEvent(makeEvent({ immediate: true }));
    expect(push.consolidatedCalls).toHaveLength(0);
    service.destroy();
  });
});
