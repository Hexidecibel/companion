import { PermissionModeService, MAX_PRESSES, type PermissionModeServiceDeps } from '../service';
import type { PermissionMode, PermissionModeState } from '../protocol';
import type { GuardedKeyResult } from '../../input-injector';

const RULE = '─'.repeat(80);
const FOOTER: Record<PermissionMode, string> = {
  auto: '⏵⏵ auto mode on (shift+tab to cycle)',
  manual: '⏸ manual mode on · ? for shortcuts',
  acceptEdits: '⏵⏵ accept edits on (shift+tab to cycle)',
  plan: '⏸ plan mode on (shift+tab to cycle)',
  bypassPermissions: '⏵⏵ bypass permissions on (shift+tab to cycle)',
};
const pane = (footer: string) => ['● Done.', RULE, '❯ ', RULE, `  ${footer}`].join('\n');
const CYCLE: PermissionMode[] = ['auto', 'manual', 'acceptEdits', 'plan'];
const BYPASS_CYCLE: PermissionMode[] = ['bypassPermissions', ...CYCLE];

function harness(cycle: PermissionMode[] = CYCLE, start: PermissionMode = 'auto') {
  const st = {
    mode: start,
    presses: 0,
    working: false,
    prompt: false,
    agent: 'claude' as 'claude' | 'codex',
    exists: true,
    /** Overrides the pane when set. */
    pane: null as string | null,
    stuckKey: false,
    guard: null as Extract<GuardedKeyResult, { ok: false }> | null,
    onPress: null as ((n: number) => void) | null,
    transcript: null as { mode: PermissionMode; seq: number; at?: number } | null,
    launch: undefined as ReturnType<PermissionModeServiceDeps['launchConfig']>,
    clock: 0,
    inFlight: 0,
    overlapped: false,
    held: false,
    attended: [] as boolean[],
  };
  const saved: PermissionMode[] = [];
  const captures = { n: 0 };
  const events: Array<PermissionModeState | null> = [];
  const visited: PermissionMode[] = [];
  const draw = () => st.pane ?? pane(FOOTER[st.mode]);
  const svc = new PermissionModeService({
    agentOf: () => st.agent,
    transcriptState: () => st.transcript,
    launchConfig: () => st.launch,
    saveMode: (_s, m, at) => {
      saved.push(m);
      if (st.launch)
        st.launch = { ...st.launch, launched: st.launch.launched ?? st.launch.mode, mode: m, at };
    },
    isWorking: () => st.working,
    hasPendingPrompt: () => st.prompt,
    sessionExists: async () => st.exists,
    capture: async () => {
      captures.n++;
      return draw();
    },
    withHold: async (_s, fn) => {
      st.held = true;
      try {
        return await fn();
      } finally {
        st.held = false;
      }
    },
    pressCycleKey: async (_s, check, opts) => {
      if (!st.held) throw new Error('pressed without the hold');
      st.attended.push(!!opts?.attended);
      if (st.guard && !(opts?.attended && st.guard.reason !== 'choice')) return st.guard;
      if (!check(draw())) return { ok: false, reason: 'blocked', message: 'no' };
      st.presses++;
      if (!st.stuckKey) st.mode = cycle[(cycle.indexOf(st.mode) + 1) % cycle.length];
      visited.push(st.mode);
      st.onPress?.(st.presses);
      return { ok: true };
    },
    broadcast: (_s, s) => events.push(s),
    now: () => st.clock,
    sleep: async (ms) => {
      st.clock += ms;
    },
    log: () => {},
  });
  return { svc, st, saved, events, visited, captures };
}
const set = (h: ReturnType<typeof harness>, mode: PermissionMode) =>
  h.svc.request({ sessionId: 's', mode });

describe('PermissionModeService switch', () => {
  it.each(CYCLE.slice(1))('auto -> %s, one verified press at a time', async (target) => {
    const h = harness();
    expect(await set(h, target)).toEqual({
      outcome: 'applied',
      state: { mode: target, source: 'pane' },
    });
    expect(h.st.presses).toBe(CYCLE.indexOf(target));
    expect(h.saved).toEqual([target]);
    // Modes passed through are not broadcast.
    expect(h.events).toEqual([{ mode: target, source: 'pane' }]);
  });

  it('already there: no key', async () => {
    const h = harness();
    expect(await set(h, 'auto')).toMatchObject({ outcome: 'unchanged' });
    expect(h.st.presses).toBe(0);
  });

  it.each([
    ['busy', { working: true }],
    ['busy', { pane: pane(FOOTER.auto + ' · esc to interrupt') }],
    ['prompt', { prompt: true }],
    ['no_session', { exists: false }],
    ['unsupported', { agent: 'codex' as const }],
    ['draft', { guard: { ok: false as const, reason: 'draft' as const, message: '' } }],
    ['typing', { guard: { ok: false as const, reason: 'typing' as const, message: '' } }],
    ['prompt', { guard: { ok: false as const, reason: 'choice' as const, message: '' } }],
  ])('refused: %s %j', async (reason, over) => {
    const h = harness();
    Object.assign(h.st, over);
    const r = await set(h, 'plan');
    expect(r).toMatchObject({ outcome: 'refused', reason });
    expect(r.message).toBeTruthy();
    expect(h.st.presses).toBe(0);
    expect(h.saved).toEqual([]);
  });

  it('refuses a mode outside the allowlist', async () => {
    const h = harness();
    expect(await set(h, 'dontAsk' as never)).toMatchObject({
      outcome: 'refused',
      reason: 'invalid',
    });
  });

  it('an unreadable footer presses nothing', async () => {
    const h = harness();
    h.st.pane = pane('? for shortcuts');
    expect(await set(h, 'plan')).toMatchObject({ outcome: 'not_applied', reason: 'not_verified' });
    expect(h.st.presses).toBe(0);
  });

  it('stops when the session starts working halfway, and says where it is', async () => {
    const h = harness();
    h.st.onPress = (n) => (h.st.working = n === 1);
    const r = await set(h, 'plan');
    expect(r).toMatchObject({
      outcome: 'not_applied',
      reason: 'busy',
      state: { mode: 'manual', source: 'pane' },
    });
    expect(r.message).toContain('Ask first');
    expect(h.st.presses).toBe(1);
    expect(h.saved).toEqual([]);
  });

  it('stops when a prompt appears halfway', async () => {
    const h = harness();
    h.st.onPress = (n) => (h.st.prompt = n === 2);
    expect(await set(h, 'plan')).toMatchObject({
      reason: 'prompt',
      state: { mode: 'acceptEdits' },
    });
    expect(h.st.presses).toBe(2);
  });

  it('stops and claims no mode when the footer becomes unreadable after a press', async () => {
    const h = harness();
    h.st.launch = { mode: 'auto' };
    h.st.transcript = { mode: 'auto', seq: 1 };
    h.st.onPress = () => (h.st.pane = pane('⏵⏵ some new mode on'));
    expect(await set(h, 'plan')).toMatchObject({
      outcome: 'not_applied',
      reason: 'not_verified',
      state: null,
    });
    expect(h.st.presses).toBe(1);
    // The next transcript record is news again.
    h.st.transcript = { mode: 'plan', seq: 2 };
    expect(h.svc.stateFor('s')).toEqual({ mode: 'plan', source: 'transcript' });
  });

  it('a key without effect is not repeated', async () => {
    const h = harness();
    h.st.stuckKey = true;
    expect(await set(h, 'plan')).toMatchObject({ reason: 'not_verified', state: { mode: 'auto' } });
    expect(h.st.presses).toBe(1);
  });

  it('target not in the cycle: back at the start after one lap', async () => {
    const h = harness(['auto', 'manual', 'acceptEdits']);
    expect(await set(h, 'plan')).toMatchObject({
      outcome: 'not_applied',
      reason: 'unavailable',
      state: { mode: 'auto' },
    });
    expect(h.st.presses).toBe(3);
  });

  it('never cycles forever when the start mode left the cycle', async () => {
    const h = harness(CYCLE, 'bypassPermissions');
    const four: PermissionMode[] = ['auto', 'manual', 'acceptEdits'];
    h.st.onPress = () => {
      h.st.mode = four[(h.st.presses - 1) % 3];
    };
    const r = await set(h, 'plan');
    expect(r).toMatchObject({ outcome: 'not_applied', reason: 'unavailable' });
    expect(h.st.presses).toBe(2 * MAX_PRESSES);
    expect(r.state?.mode).toBe(h.st.mode);
    expect(r.message).not.toContain('Bypass');
  });

  it('switches of one session run one after the other', async () => {
    const h = harness();
    const [a, b] = await Promise.all([set(h, 'plan'), set(h, 'manual')]);
    expect([a.outcome, b.outcome]).toEqual(['applied', 'applied']);
    expect(h.visited).toEqual(['manual', 'acceptEdits', 'plan', 'auto', 'manual']);
    expect(h.saved).toEqual(['plan', 'manual']);
  });
});

describe('never left in bypass on the way', () => {
  // accept edits -> plan -> bypass -> auto -> manual
  const start = (over: Partial<ReturnType<typeof harness>['st']> = {}) => {
    const h = harness(BYPASS_CYCLE, 'plan');
    Object.assign(h.st, over);
    return h;
  };

  it.each([
    ['the chat starts working', { working: true }],
    ['a prompt is pending in the transcript only', { prompt: true }],
    [
      'someone types',
      { guard: { ok: false as const, reason: 'typing' as const, message: 'typing' } },
    ],
  ])('%s: one more press, and the real mode is reported', async (_n, over) => {
    const h = start();
    h.st.onPress = (n) => n === 1 && Object.assign(h.st, over);
    const r = await set(h, 'manual');
    expect(r).toMatchObject({ outcome: 'not_applied', state: { mode: 'auto', source: 'pane' } });
    expect(r.message).toContain('Auto');
    expect(h.visited).toEqual(['bypassPermissions', 'auto']);
    expect(h.st.attended.pop()).toBe(true);
    expect(h.saved).toEqual([]);
  });

  it('the extra press lands on the target: applied', async () => {
    const h = start();
    h.st.onPress = (n) => (h.st.working = n === 1);
    expect(await set(h, 'auto')).toMatchObject({ outcome: 'applied', state: { mode: 'auto' } });
    expect(h.saved).toEqual(['auto']);
  });

  it('a box on screen: no key, and it says bypass', async () => {
    const h = start();
    h.st.onPress = () => (h.st.guard = { ok: false, reason: 'choice', message: 'box' });
    const r = await set(h, 'manual');
    expect(r).toMatchObject({ outcome: 'not_applied', state: { mode: 'bypassPermissions' } });
    expect(r.message).toContain('Bypass');
    expect(h.st.presses).toBe(1);
  });

  it('bypass as the start or the target is left alone', async () => {
    const from = harness(BYPASS_CYCLE, 'bypassPermissions');
    from.st.onPress = () => (from.st.working = true);
    await set(from, 'plan');
    expect(from.st.presses).toBe(1);
    const to = start();
    to.st.onPress = () => (to.st.working = true);
    expect(await set(to, 'bypassPermissions')).toMatchObject({ outcome: 'applied' });
    expect(to.st.presses).toBe(1);
  });
});

describe('bypass', () => {
  it('launched in another mode: disabled with the reason, no key', async () => {
    const h = harness();
    h.st.launch = { mode: 'auto' };
    const o = await h.svc.options('s');
    expect(o).toMatchObject({ canSwitch: true, current: { mode: 'auto', source: 'pane' } });
    expect(o.options.filter((x) => x.unavailable).map((x) => x.mode)).toEqual([
      'bypassPermissions',
    ]);
    expect(await set(h, 'bypassPermissions')).toMatchObject({
      outcome: 'refused',
      reason: 'unavailable',
    });
    expect(h.st.presses).toBe(0);
  });

  it('launched in bypass, now in plan: still reachable', async () => {
    const h = harness(BYPASS_CYCLE, 'plan');
    h.st.launch = { mode: 'plan', launched: 'bypassPermissions' };
    const o = await h.svc.options('s');
    expect(o.options.every((x) => !x.unavailable)).toBe(true);
    expect(o.note).toContain('plan mode');
    expect(await set(h, 'bypassPermissions')).toMatchObject({ outcome: 'applied' });
    expect(h.st.presses).toBe(1);
  });

  it('no launch flag: unknown until one lap proves it absent', async () => {
    const h = harness();
    h.st.launch = { mode: 'auto', launched: 'default' };
    expect((await h.svc.options('s')).options.some((x) => x.unavailable)).toBe(false);
    expect(await set(h, 'bypassPermissions')).toMatchObject({ reason: 'unavailable' });
    expect(h.st.mode).toBe('auto');
    expect((await h.svc.options('s')).options[0].unavailable).toBeTruthy();
    h.svc.forget('s');
    expect((await h.svc.options('s')).options[0].unavailable).toBeUndefined();
  });
});

describe('the saved mode', () => {
  const at = (mode: PermissionMode, t: number, launched?: PermissionMode) => ({
    mode,
    at: t,
    ...(launched ? { launched } : {}),
  });

  it('outranks transcript records from before the launch or the saved switch', () => {
    const h = harness();
    h.st.launch = at('bypassPermissions', 1000);
    h.st.transcript = { mode: 'manual', seq: 7, at: 900 };
    expect(h.svc.stateFor('s')).toEqual({ mode: 'bypassPermissions', source: 'launch' });
    h.st.transcript = { mode: 'plan', seq: 8, at: 1100 };
    expect(h.svc.stateFor('s')).toEqual({ mode: 'plan', source: 'transcript' });
  });

  it('launched without a flag: an old record says nothing either', () => {
    const h = harness();
    h.st.launch = { at: 1000 };
    h.st.transcript = { mode: 'plan', seq: 7, at: 900 };
    expect(h.svc.stateFor('s')).toBeNull();
  });

  it('follows a mode changed in the terminal (footer), once per change', () => {
    const h = harness();
    h.st.launch = at('bypassPermissions', 1);
    h.st.clock = 50;
    h.svc.notePane('s', 'bypassPermissions');
    expect(h.saved).toEqual([]);
    h.svc.notePane('s', 'plan');
    h.svc.notePane('s', 'plan');
    expect(h.saved).toEqual(['plan']);
    expect(h.st.launch).toEqual({ mode: 'plan', launched: 'bypassPermissions', at: 50 });
  });

  it('a footer that confirms the saved mode after a newer record moves its time on', () => {
    const h = harness();
    h.st.launch = at('plan', 10);
    h.st.transcript = { mode: 'manual', seq: 2, at: 20 };
    h.st.clock = 30;
    h.svc.notePane('s', 'plan');
    expect(h.st.launch?.at).toBe(30);
  });

  it('follows a mode the transcript recorded', () => {
    const h = harness();
    h.st.launch = at('bypassPermissions', 10);
    h.st.transcript = { mode: 'plan', seq: 2, at: 20 };
    h.svc.refresh('s');
    expect(h.st.launch).toMatchObject({ mode: 'plan', at: 20 });
  });

  it('modes passed through by a switch are not saved, where it stopped is', async () => {
    const h = harness(CYCLE, 'auto');
    h.st.launch = at('auto', 0);
    h.st.onPress = (n) => {
      h.svc.notePane('s', h.st.mode); // the capture feeds this in the daemon
      h.st.working = n === 2;
    };
    expect(await set(h, 'plan')).toMatchObject({ outcome: 'not_applied' });
    expect(h.saved).toEqual(['acceptEdits']);
  });

  it('a switch stuck in bypass on its way does not save bypass, not even later', async () => {
    const h = harness(BYPASS_CYCLE, 'plan');
    h.st.launch = at('plan', 0, 'bypassPermissions');
    h.st.onPress = () => (h.st.guard = { ok: false, reason: 'choice', message: 'box' });
    expect((await set(h, 'manual')).state?.mode).toBe('bypassPermissions');
    h.svc.notePane('s', 'bypassPermissions');
    expect(h.saved).toEqual([]);
    h.svc.notePane('s', 'auto');
    h.svc.notePane('s', 'bypassPermissions'); // the user's own Shift+Tab
    expect(h.saved).toEqual(['auto', 'bypassPermissions']);
  });
});

describe('lookOnce (after a recreate or a daemon restart)', () => {
  const settle = () => new Promise((r) => setImmediate(r));

  it('reads the footer once and reports it', async () => {
    const h = harness(CYCLE, 'plan');
    h.st.launch = { mode: 'auto', at: 0 };
    for (let i = 0; i < 5; i++) h.svc.lookOnce('s');
    await settle();
    h.svc.lookOnce('s');
    await settle();
    expect(h.captures.n).toBe(1);
    expect(h.svc.stateFor('s')).toEqual({ mode: 'plan', source: 'pane' });
    expect(h.events).toEqual([{ mode: 'plan', source: 'pane' }]);
    h.svc.forget('s');
    h.svc.lookOnce('s');
    await settle();
    expect(h.captures.n).toBe(2);
  });

  it('an unreadable screen is tried again later, a few times only', async () => {
    const h = harness();
    h.st.pane = '$ ';
    for (let i = 0; i < 100; i++) {
      h.svc.lookOnce('s');
      await settle();
      h.st.clock += 1000;
    }
    expect(h.captures.n).toBeGreaterThan(1);
    expect(h.captures.n).toBeLessThanOrEqual(6);
  });

  it('Codex: never', async () => {
    const h = harness();
    h.st.agent = 'codex';
    h.svc.lookOnce('s');
    await settle();
    expect(h.captures.n).toBe(0);
  });
});

describe('state', () => {
  it('launch < transcript < footer, until the transcript records something newer', () => {
    const h = harness();
    expect(h.svc.stateFor('s')).toBeNull();
    h.st.launch = { mode: 'bypassPermissions' };
    expect(h.svc.stateFor('s')).toEqual({ mode: 'bypassPermissions', source: 'launch' });
    h.st.transcript = { mode: 'auto', seq: 1 };
    expect(h.svc.stateFor('s')).toEqual({ mode: 'auto', source: 'transcript' });
    h.svc.notePane('s', 'plan');
    expect(h.svc.stateFor('s')).toEqual({ mode: 'plan', source: 'pane' });
    h.svc.notePane('s', 'plan');
    expect(h.events).toEqual([{ mode: 'plan', source: 'pane' }]);
    h.st.transcript = { mode: 'manual', seq: 2 };
    expect(h.svc.stateFor('s')).toEqual({ mode: 'manual', source: 'transcript' });
  });

  it('Codex has none', async () => {
    const h = harness();
    h.st.agent = 'codex';
    h.st.launch = { mode: 'bypassPermissions' };
    expect(await h.svc.options('s')).toMatchObject({
      current: null,
      options: [],
      canSwitch: false,
    });
  });

  it('launch options for a new session', () => {
    expect(harness().svc.launchOptions()).toMatchObject({ current: null, canSwitch: false });
    expect(harness().svc.launchOptions().options).toHaveLength(5);
  });
});
