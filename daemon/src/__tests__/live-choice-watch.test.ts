import {
  AFTER_ANSWER_DELAY_MS,
  LIVE_INTERVAL_MS,
  LiveChoiceWatch,
  PROBE_SCHEDULE_MS,
  PROBE_WORKING_INTERVAL_MS,
  PROBE_WORKING_MAX_MS,
  liveChoiceStateSig,
} from '../live-choice-watch';
import type { TerminalChoicePrompt } from '../types';

const box = (over: Partial<TerminalChoicePrompt> = {}): TerminalChoicePrompt => ({
  question: 'Which drink?',
  header: 'Drink',
  options: [{ label: 'Water' }, { label: 'Tea' }],
  auq: { screen: 'question', cursor: 0 },
  ...over,
});

function setup() {
  let current: TerminalChoicePrompt | null | undefined = null;
  const capture = jest.fn(async () => 'pane');
  const emitUpdate = jest.fn();
  const onAppeared = jest.fn();
  const w = new LiveChoiceWatch({
    capture,
    note: () => current,
    emitUpdate,
    onAppeared,
  });
  return {
    w,
    capture,
    emitUpdate,
    onAppeared,
    show: (b: TerminalChoicePrompt | null | undefined) => {
      current = b;
    },
  };
}

async function advance(ms: number): Promise<void> {
  await jest.advanceTimersByTimeAsync(ms);
}

describe('LiveChoiceWatch', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('probe: finds a box that appears after a transcript write and emits once', async () => {
    const t = setup();
    t.w.probe('s');
    await advance(PROBE_SCHEDULE_MS[0]);
    expect(t.capture).toHaveBeenCalledTimes(1);
    expect(t.emitUpdate).not.toHaveBeenCalled();
    t.show(box());
    await advance(PROBE_SCHEDULE_MS[1] - PROBE_SCHEDULE_MS[0]);
    expect(t.emitUpdate).toHaveBeenCalledTimes(1);
    expect(t.w.isWatching('s')).toBe(true);
    // Unchanged box: no further updates while it stays.
    await advance(LIVE_INTERVAL_MS * 3);
    expect(t.emitUpdate).toHaveBeenCalledTimes(1);
    t.w.stopAll();
  });

  it('a box that is being looked at again is no news, and does not end the one before it', async () => {
    const t = setup();
    t.show(box());
    t.w.probe('s');
    await advance(PROBE_SCHEDULE_MS[0]);
    expect(t.emitUpdate).toHaveBeenCalledTimes(1);
    t.show(undefined);
    await advance(LIVE_INTERVAL_MS * 2);
    expect(t.w.isWatching('s')).toBe(true);
    expect(t.emitUpdate).toHaveBeenCalledTimes(1);
    expect(t.onAppeared).toHaveBeenCalledTimes(1);
    t.w.stopAll();
  });

  it('a box that newly appears raises onAppeared once (needs_input), not on later changes', async () => {
    const t = setup();
    t.w.probe('s');
    await advance(PROBE_SCHEDULE_MS[0]);
    expect(t.onAppeared).not.toHaveBeenCalled();
    t.show(box());
    await advance(PROBE_SCHEDULE_MS[1] - PROBE_SCHEDULE_MS[0]);
    expect(t.onAppeared).toHaveBeenCalledTimes(1);
    expect(t.onAppeared).toHaveBeenCalledWith(
      's',
      expect.objectContaining({ question: 'Which drink?' })
    );
    t.show(box({ question: 'Which sides?', header: 'Sides' }));
    await advance(LIVE_INTERVAL_MS);
    expect(t.onAppeared).toHaveBeenCalledTimes(1);
    // Gone, then a fresh box on a later probe: a new appearance.
    t.show(null);
    await advance(LIVE_INTERVAL_MS);
    t.show(box({ question: 'Ship it?' }));
    t.w.probe('s');
    await advance(PROBE_SCHEDULE_MS[0]);
    expect(t.onAppeared).toHaveBeenCalledTimes(2);
    t.w.stopAll();
  });

  it('a box seen right after an answer (watch) is not a new appearance', async () => {
    const t = setup();
    t.show(box({ question: 'Next one?' }));
    t.w.watch('s');
    await advance(AFTER_ANSWER_DELAY_MS);
    expect(t.onAppeared).not.toHaveBeenCalled();
    t.w.stopAll();
  });

  describe('auto mode boxes', () => {
    const auto = (command: string, countdown = true) =>
      box({ autoMode: { kind: 'confirm', command, ...(countdown ? { countdown } : {}) } });

    it('a second box in place of the first is a new appearance; a key press in it is not', async () => {
      const t = setup();
      t.show(auto('rm a'));
      t.w.follow('s', auto('rm a'));
      expect(t.onAppeared).toHaveBeenCalledTimes(1);
      t.show(auto('rm a', false));
      await advance(LIVE_INTERVAL_MS);
      expect(t.onAppeared).toHaveBeenCalledTimes(1);
      t.show(auto('rm b'));
      await advance(LIVE_INTERVAL_MS * 3);
      expect(t.onAppeared).toHaveBeenCalledTimes(2);
      expect(t.onAppeared).toHaveBeenLastCalledWith('s', auto('rm b'));
      t.w.stopAll();
    });

    it('also right after the first was answered, but not the answered one itself', async () => {
      const t = setup();
      t.show(auto('rm a'));
      t.w.follow('s', auto('rm a'));
      t.w.watch('s');
      await advance(AFTER_ANSWER_DELAY_MS);
      expect(t.onAppeared).toHaveBeenCalledTimes(1);
      t.show(auto('rm b'));
      await advance(LIVE_INTERVAL_MS);
      expect(t.onAppeared).toHaveBeenCalledTimes(2);
      t.w.stopAll();
    });
  });

  it('probe gives up after the schedule when no box shows', async () => {
    const t = setup();
    t.w.probe('s');
    await advance(PROBE_SCHEDULE_MS[PROBE_SCHEDULE_MS.length - 1] + 5000);
    expect(t.capture).toHaveBeenCalledTimes(PROBE_SCHEDULE_MS.length);
    expect(t.emitUpdate).not.toHaveBeenCalled();
    expect(t.w.isWatching('s')).toBe(false);
  });

  it('live: a change in the terminal (checks, next question) emits; a cursor move does not', async () => {
    const t = setup();
    t.show(box());
    t.w.follow('s', box());
    t.emitUpdate.mockClear();
    await advance(LIVE_INTERVAL_MS);
    expect(t.emitUpdate).not.toHaveBeenCalled();
    t.show(box({ auq: { screen: 'question', cursor: 1 } }));
    await advance(LIVE_INTERVAL_MS);
    expect(t.emitUpdate).not.toHaveBeenCalled();
    t.show(box({ question: 'Which sides?', header: 'Sides' }));
    await advance(LIVE_INTERVAL_MS);
    expect(t.emitUpdate).toHaveBeenCalledTimes(1);
    // Box goes away (answered in the terminal): one update, then the probe looks on.
    t.show(null);
    await advance(LIVE_INTERVAL_MS);
    expect(t.emitUpdate).toHaveBeenCalledTimes(2);
    expect(t.w.isWatching('s')).toBe(false);
    const calls = t.capture.mock.calls.length;
    await advance(60 * 60 * 1000);
    expect(t.capture.mock.calls.length).toBe(calls + PROBE_SCHEDULE_MS.length);
    expect(t.emitUpdate).toHaveBeenCalledTimes(2);
  });

  it('a question that follows the box before it reaches the chat within 2 s', async () => {
    // Seen in the browser: 11-24 s, when no transcript write restarted the probe in between.
    for (const gap of [900, 4000, 13_000, 25_000]) {
      const t = setup();
      t.show(box());
      t.w.follow('s', box());
      // A write while the box is up; then it is answered in the terminal.
      t.w.probe('s');
      t.show(null);
      await advance(LIVE_INTERVAL_MS + gap);
      t.emitUpdate.mockClear();
      t.onAppeared.mockClear();
      t.show(box({ question: 'And now?' }));
      await advance(2000);
      expect([gap, t.emitUpdate.mock.calls.length]).toEqual([gap, 1]);
      expect(t.onAppeared).toHaveBeenCalledTimes(1);
      t.w.stopAll();
    }
  });

  it("a box another client's capture saw is news to all, once per state", async () => {
    const t = setup();
    t.show(box());
    t.w.follow('s', box());
    expect(t.emitUpdate).toHaveBeenCalledTimes(1);
    // Every client refetches now, and each refetch reports the same box.
    for (let i = 0; i < 20; i++) t.w.follow('s', box());
    expect(t.emitUpdate).toHaveBeenCalledTimes(1);
    t.w.follow('s', box({ question: 'Which sides?' }));
    expect(t.emitUpdate).toHaveBeenCalledTimes(2);
    expect(t.capture).not.toHaveBeenCalled();
    t.w.stopAll();
  });

  it('looks on while the session works, slowly and not for ever', async () => {
    const capture = jest.fn(async () => 'pane');
    let working = true;
    const w = new LiveChoiceWatch({
      capture,
      note: () => null,
      emitUpdate: jest.fn(),
      isWorking: () => working,
    });
    w.probe('s');
    await advance(60 * 60 * 1000);
    const max = PROBE_SCHEDULE_MS.length + PROBE_WORKING_MAX_MS / PROBE_WORKING_INTERVAL_MS;
    expect(capture.mock.calls.length).toBeGreaterThan(max / 2);
    expect(capture.mock.calls.length).toBeLessThanOrEqual(max);
    working = false;
    capture.mockClear();
    w.probe('s');
    await advance(60 * 60 * 1000);
    expect(capture).toHaveBeenCalledTimes(PROBE_SCHEDULE_MS.length);
  });

  it('permission boxes: each new one is announced, the same one is not', async () => {
    const ask = (identity: string): TerminalChoicePrompt => ({
      question: 'Do you want to proceed?',
      options: [{ label: 'Yes' }, { label: 'No' }],
      approval: { title: 'Bash command', command: identity },
      identity,
    });
    const t = setup();
    t.show(ask('ls'));
    t.w.probe('s');
    await advance(PROBE_SCHEDULE_MS[0] + LIVE_INTERVAL_MS * 3);
    expect(t.onAppeared).toHaveBeenCalledTimes(1);
    t.show(ask('rm -rf ~/work'));
    await advance(LIVE_INTERVAL_MS * 3);
    expect(t.onAppeared).toHaveBeenCalledTimes(2);
    expect(t.emitUpdate).toHaveBeenCalledTimes(2);
    t.w.stopAll();
  });

  it('watch after an answer: always emits the first look', async () => {
    const t = setup();
    t.show(box());
    t.w.watch('s');
    await advance(AFTER_ANSWER_DELAY_MS);
    expect(t.emitUpdate).toHaveBeenCalledTimes(1);
    t.w.stopAll();
  });

  it('never runs two captures at once for a session', async () => {
    let release: (v: string) => void = () => {};
    const capture = jest.fn(() => new Promise<string>((r) => (release = r)));
    const w = new LiveChoiceWatch({ capture, note: () => box(), emitUpdate: jest.fn() });
    w.watch('s');
    await advance(AFTER_ANSWER_DELAY_MS);
    await advance(LIVE_INTERVAL_MS * 3);
    expect(capture).toHaveBeenCalledTimes(1);
    release('pane');
    w.stopAll();
  });

  it('state signature ignores the cursor, not the checks or the typed Other text', () => {
    const a = box({ multiSelect: true, options: [{ label: 'A', selected: false }] });
    const moved = { ...a, auq: { ...a.auq!, cursor: 'submit' as const } };
    const checked = { ...a, options: [{ label: 'A', selected: true }] };
    const typed = { ...a, auq: { ...a.auq!, other: { number: 2, text: 'x' } } };
    expect(liveChoiceStateSig(moved)).toBe(liveChoiceStateSig(a));
    expect(liveChoiceStateSig(checked)).not.toBe(liveChoiceStateSig(a));
    expect(liveChoiceStateSig(typed)).not.toBe(liveChoiceStateSig(a));
  });
});
