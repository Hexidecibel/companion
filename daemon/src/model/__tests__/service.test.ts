import fs from 'fs';
import os from 'os';
import path from 'path';
import { ModelService, PENDING_TTL_MS, type ModelServiceDeps } from '../service';
import type { TranscriptModelState } from '../transcript-state';
import type { SessionModelState } from '../protocol';

const FIX = path.join(__dirname, '../../__tests__/fixtures/cc-contract');
const fixture = (n: string) => fs.readFileSync(path.join(FIX, `${n}.txt`), 'utf-8');
const IDLE = '\n\n❯ \n────\n  ⏵⏵ auto mode on\n';

interface Harness {
  svc: ModelService;
  sent: string[];
  keys: string[];
  saved: Array<{ model?: string; effort?: string }>;
  events: Array<SessionModelState | null>;
  set: (
    o: Partial<{
      working: boolean;
      panes: string[];
      transcript: TranscriptModelState | null;
      choice: boolean;
      onSend: (() => void) | null;
    }>
  ) => void;
  clock: { t: number };
  dir: string;
}

function harness(agent: 'claude' | 'codex' = 'claude'): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msvc-'));
  const st = {
    working: false,
    panes: [IDLE] as string[],
    transcript: {
      model: 'claude-opus-5-5',
      effort: 'medium',
      at: 1,
    } as TranscriptModelState | null,
    choice: false,
    onSend: null as (() => void) | null,
  };
  const clock = { t: 1000 };
  const sent: string[] = [];
  const keys: string[] = [];
  const saved: Array<{ model?: string; effort?: string }> = [];
  const events: Array<SessionModelState | null> = [];
  let launch: { model?: string; effort?: string } | undefined;
  const nextPane = () => (st.panes.length > 1 ? st.panes.shift()! : st.panes[0]);
  const deps: ModelServiceDeps = {
    agentOf: () => agent,
    configDirOf: () => dir,
    transcriptState: () => st.transcript,
    launchConfig: () => launch,
    saveConfig: (_s, v) => {
      launch = v;
      saved.push(v);
    },
    isWorking: () => st.working,
    sessionExists: async () => true,
    send: async (_s, text) => {
      sent.push(text);
      st.onSend?.();
      return { ok: true };
    },
    capture: async () => nextPane(),
    pressKey: async (_s, k) => {
      keys.push(k);
    },
    hasChoiceBox: () => st.choice,
    broadcast: (_s, s) => events.push(s),
    now: () => clock.t,
    sleep: async (ms) => {
      clock.t += ms;
    },
    log: () => {},
  };
  return {
    svc: new ModelService(deps),
    sent,
    keys,
    saved,
    events,
    clock,
    dir,
    set: (o) => Object.assign(st, o),
  };
}

let h: Harness;
afterEach(() => {
  h?.svc.dispose();
  if (h) fs.rmSync(h.dir, { recursive: true, force: true });
});

describe('ModelService', () => {
  it('state comes from the transcript with a label', () => {
    h = harness();
    expect(h.svc.stateFor('s')).toMatchObject({
      id: 'claude-opus-5-5',
      label: 'Opus 5.5',
      effort: 'medium',
      source: 'transcript',
    });
  });

  it('options: Claude can switch, Codex cannot', async () => {
    h = harness();
    const o = await h.svc.options('s');
    expect(o.canSwitch).toBe(true);
    expect(o.models.length).toBeGreaterThan(0);
    h.svc.dispose();
    fs.rmSync(h.dir, { recursive: true, force: true });
    h = harness('codex');
    const c = await h.svc.options('s');
    expect(c.canSwitch).toBe(false);
    expect(c.note).toMatch(/new Codex sessions/);
    expect((await h.svc.request({ sessionId: 's', model: 'gpt-x' })).reason).toBe('unsupported');
  });

  it('rejects invalid / unknown values without typing anything', async () => {
    h = harness();
    expect((await h.svc.request({ sessionId: 's', model: 'sonnet; rm -rf' })).reason).toBe(
      'invalid'
    );
    expect((await h.svc.request({ sessionId: 's', model: 'notamodel' })).reason).toBe('invalid');
    expect((await h.svc.request({ sessionId: 's', effort: 'turbo' })).reason).toBe('invalid');
    expect(h.sent).toEqual([]);
  });

  it('applies a switch verified on the pane, saves it, restores settings.json', async () => {
    h = harness();
    const file = path.join(h.dir, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ theme: 'dark' }, null, 2) + '\n');
    h.set({
      panes: [IDLE, fixture('model-cc2.1.347-fresh')],
      // the CLI saves the default while the switch runs
      onSend: () =>
        fs.writeFileSync(file, JSON.stringify({ theme: 'dark', model: 'sonnet' }, null, 2) + '\n'),
    });
    const r = await h.svc.request({ sessionId: 's', model: 'sonnet' });
    expect(r.outcome).toBe('applied');
    expect(h.sent).toEqual(['/model sonnet']);
    expect(h.saved).toEqual([{ model: 'sonnet', effort: undefined }]);
    expect(r.state).toMatchObject({ id: 'claude-sonnet-5-5', source: 'switch' });
    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual({ theme: 'dark' });
    expect(h.events.at(-1)).toMatchObject({ id: 'claude-sonnet-5-5' });
  });

  it('answers the "Switch model?" box with its Yes row', async () => {
    h = harness();
    h.set({
      panes: [
        IDLE,
        fixture('model-cc2.1.347-confirm-box'),
        fixture('model-cc2.1.347-after-confirm'),
      ],
    });
    const r = await h.svc.request({ sessionId: 's', model: 'haiku' });
    expect(h.keys).toEqual(['1']);
    expect(r.outcome).toBe('applied');
  });

  it('reports the CLI error text when the command fails', async () => {
    h = harness();
    // live capture of a refused /effort, re-labelled as the command we send
    const pane = fixture('effort-cc2.1.347-errors').replace('/effort bogus', '/effort xhigh');
    h.set({ panes: [IDLE, pane] });
    const r = await h.svc.request({ sessionId: 's', effort: 'xhigh' });
    expect(r).toMatchObject({ outcome: 'not_applied', reason: 'not_verified' });
    expect(r.message).toMatch(/^Unknown option/);
    expect(h.saved).toEqual([]);
  });

  it('is not_verified when nothing shows up', async () => {
    h = harness();
    const r = await h.svc.request({ sessionId: 's', effort: 'high' });
    expect(r).toMatchObject({ outcome: 'not_applied', reason: 'not_verified' });
    expect(h.saved).toEqual([]);
  });

  it('accepts the transcript as proof', async () => {
    h = harness();
    const svcSend = h.sent;
    h.set({
      onSend: () =>
        h.set({
          transcript: {
            model: 'claude-opus-5-5',
            effort: 'medium',
            at: 1,
            switched: { effort: 'high', at: h.clock.t + 10 },
          },
        }),
    });
    const r = await h.svc.request({ sessionId: 's', effort: 'high' });
    expect(svcSend).toEqual(['/effort high']);
    expect(r.outcome).toBe('applied');
    expect(r.state?.effort).toBe('high');
  });

  it('refuses while a choice box is open', async () => {
    h = harness();
    h.set({ choice: true });
    expect((await h.svc.request({ sessionId: 's', model: 'sonnet' })).reason).toBe('prompt');
    expect(h.sent).toEqual([]);
  });

  it('busy: refuses without whenIdle, queues with it, fires on idle, expires', async () => {
    h = harness();
    h.set({ working: true });
    expect((await h.svc.request({ sessionId: 's', model: 'sonnet' })).reason).toBe('busy');
    const q = await h.svc.request({ sessionId: 's', model: 'sonnet', whenIdle: true });
    expect(q.outcome).toBe('queued');
    expect(q.state?.pending).toMatchObject({ model: 'sonnet' });
    // replaced by a newer request
    await h.svc.request({ sessionId: 's', model: 'haiku', whenIdle: true });
    expect(h.svc.stateFor('s')?.pending?.model).toBe('haiku');
    // still working: nothing happens
    await h.svc.onIdle('s');
    expect(h.sent).toEqual([]);
    h.set({
      working: false,
      panes: [
        IDLE,
        fixture('model-cc2.1.347-confirm-box'),
        fixture('model-cc2.1.347-after-confirm'),
      ],
    });
    await h.svc.onIdle('s');
    expect(h.sent).toEqual(['/model haiku']);
    expect(h.svc.stateFor('s')?.pending).toBeUndefined();

    h.set({ working: true });
    await h.svc.request({ sessionId: 's', effort: 'high', whenIdle: true });
    h.clock.t += PENDING_TTL_MS + 1;
    h.set({ working: false });
    await h.svc.onIdle('s');
    expect(h.sent).toEqual(['/model haiku']);
  });

  it('cancel drops the pending switch', async () => {
    h = harness();
    h.set({ working: true });
    await h.svc.request({ sessionId: 's', effort: 'high', whenIdle: true });
    expect((await h.svc.request({ sessionId: 's', cancel: true })).outcome).toBe('cancelled');
    expect(h.svc.stateFor('s')?.pending).toBeUndefined();
  });

  it('unchanged when already on that model/effort', async () => {
    h = harness();
    expect((await h.svc.request({ sessionId: 's', effort: 'medium' })).outcome).toBe('unchanged');
  });

  it('a newer turn in the transcript overrides a confirmed switch', async () => {
    h = harness();
    h.set({ panes: [IDLE, fixture('model-cc2.1.347-fresh')] });
    await h.svc.request({ sessionId: 's', model: 'sonnet' });
    h.set({ transcript: { model: 'claude-haiku-5-5', at: h.clock.t + 5000 } });
    expect(h.svc.stateFor('s')).toMatchObject({ id: 'claude-haiku-5-5', source: 'transcript' });
  });
});
