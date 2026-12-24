/** Boxes that look the same are told apart, and one that stays keeps its identity. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BoxAppearances } from '../box-appearance';
import { claudeTerminal } from '../agents/claude/terminal';
import { mayBeFor } from '../agents/claude/box-tools';
import { InputInjector } from '../input-injector';
import { normalizeChoice } from '../pending-prompt';

const real = (f: string) =>
  fs.readFileSync(path.join(__dirname, `fixtures/approval/cc2.1.358-${f}.txt`), 'utf8');
const detect = (p: string) => claudeTerminal.detectActiveChoicePrompt(p)!;
const TOUCH = real('bash-touch-w80x24');
const TALL = real('bash-tall-w80x24');
const ROWS = Array.from({ length: 40 }, (_, i) => `row ${i + 1}`).join('\n');
/** Its counter, as Claude draws it: right-aligned on the title line. */
const counted = (p: string, n: string) => p.replace(/^(.*Bash command.*)$/m, `$1          ${n}`);

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-'));
  file = path.join(dir, 'a.jsonl');
  fs.writeFileSync(file, '');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function world(known = true) {
  const t = { now: Date.parse('2026-12-24T00:00:00Z') };
  const make = () => {
    const b = new BoxAppearances(() => t.now);
    if (known) b.transcriptOf = () => file;
    return b;
  };
  let b = make();
  const look = (pane: string | null, ms = 100) => {
    t.now += ms;
    return b.observe('s', pane === null ? null : detect(pane))?.appearance;
  };
  let n = 0;
  const line = (o: object, to = file) => {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const timestamp = new Date(t.now).toISOString();
    fs.appendFileSync(to, JSON.stringify({ timestamp, ...o }) + '\n');
  };
  const started = (name: string, input: object, id = `t${++n}`) =>
    line({ type: 'call-started', toolUseId: id, name, input });
  return {
    t,
    look,
    line,
    started,
    box: () => b,
    restart: () => (b = make()),
  };
}

describe('a box that stays keeps its identity', () => {
  it('whatever else the transcript gets meanwhile', () => {
    const w = world();
    const first = w.look(TOUCH);
    w.line({ type: 'ai-title', title: 'x' });
    w.line({ type: 'queue-operation', operation: 'enqueue' });
    w.started('Bash', { command: 'sleep 100' });
    w.started('Write', { file_path: '/x/y', content: 'touch x' });
    const sub = path.join(dir, 'a/subagents/agent-1.jsonl');
    const use = { type: 'tool_use', id: 's1', name: 'Bash', input: { command: 'npm test' } };
    w.line({ type: 'assistant', message: { content: [use] } }, sub);
    const result = { type: 'tool_result', tool_use_id: 's1', content: 'ok' };
    w.line({ type: 'user', message: { content: [result] } }, sub);
    for (let i = 0; i < 200; i++) expect(w.look(TOUCH, 1000)).toEqual(first);
  });

  it('also when the call itself is written late, and when the counter shows up', () => {
    const w = world();
    const first = w.look(TOUCH);
    const use = { type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'touch x' } };
    w.line({ type: 'assistant', message: { content: [use] } });
    expect(w.look(TOUCH)).toEqual(first);
    expect(w.look(counted(TOUCH, '1 of 2'))).toEqual(first);
    expect(w.look(counted(TOUCH, '1 of 3'))).toEqual(first);
  });

  it('drawn over for a moment: a new signature, but the same episode (no second push)', () => {
    const w = world();
    const first = w.look(TOUCH)!;
    expect(w.look(null)).toBeUndefined();
    const again = w.look(TOUCH)!;
    expect(again.id).not.toBe(first.id);
    expect(again.episode).toBe(first.episode);
    expect(again.repeat).toBeUndefined();
  });
});

describe('another box that looks the same', () => {
  it.each([
    ['short', TOUCH, 'touch x'],
    ['tall, another hidden first line', TALL, `cat > other.txt <<'EOF'\n${ROWS}\nEOF`],
  ])('the call before it started: %s', (_n, pane, command) => {
    const w = world();
    const first = w.look(pane)!;
    w.t.now += 50;
    w.started('Bash', { command });
    const next = w.look(pane)!;
    expect(next.id).not.toBe(first.id);
    expect(next.episode).not.toBe(first.episode);
    expect(next.repeat).toBe(true);
    // And that one stays.
    expect(w.look(pane)).toEqual(next);
  });

  it('a refused one: its result', () => {
    const w = world();
    const first = w.look(TOUCH)!;
    w.t.now += 50;
    const use = { type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'touch x' } };
    w.line({ type: 'assistant', message: { content: [use] } });
    const result = { type: 'tool_result', tool_use_id: 'x', is_error: true };
    w.line({ type: 'user', message: { content: [result] } });
    expect(w.look(TOUCH)!.id).not.toBe(first.id);
  });

  it("a sub-agent's: its own transcript, also one not seen before", () => {
    const w = world();
    const first = w.look(TOUCH)!;
    w.t.now += 50;
    const sub = path.join(dir, 'a/subagents/agent-1.jsonl');
    const use = { type: 'tool_use', id: 's1', name: 'Bash', input: { command: 'touch x' } };
    const result = { type: 'tool_result', tool_use_id: 's1', content: '' };
    w.line({ type: 'assistant', message: { content: [use] } }, sub);
    w.line({ type: 'user', message: { content: [result] } }, sub);
    fs.utimesSync(sub, w.t.now / 1000, w.t.now / 1000 + 1);
    expect(w.look(TOUCH)!.id).not.toBe(first.id);
  });

  it('the counter moved on', () => {
    const w = world(false);
    const first = w.look(counted(TOUCH, '1 of 2'))!;
    expect(w.look(counted(TOUCH, '2 of 2'))!.id).not.toBe(first.id);
  });

  it('a counted box whose command before it ends late keeps its identity', () => {
    const w = world();
    w.look(counted(TOUCH, '1 of 2'));
    const second = w.look(counted(TOUCH, '2 of 2'));
    w.t.now += 50;
    w.started('Bash', { command: 'touch x' });
    expect(w.look(counted(TOUCH, '2 of 2'))).toEqual(second);
  });

  it('still says it is new after half a repaint, or a moment under an overlay', () => {
    const w = world();
    const first = w.look(TOUCH)!;
    w.t.now += 50;
    w.started('Bash', { command: 'touch x' });
    const next = w.look(TOUCH)!;
    for (const between of [null, real('edit-w80x24')]) {
      w.look(between);
      const again = w.look(TOUCH)!;
      expect(again).toMatchObject({ episode: next.episode, repeat: true });
    }
    expect(next.episode).not.toBe(first.episode);
  });

  it('a key was sent and it was gone for a moment: another request', () => {
    const w = world();
    const first = w.look(TOUCH)!;
    w.box().pressed('s', true);
    w.look(null);
    const next = w.look(TOUCH)!;
    expect(next.episode).not.toBe(first.episode);
    expect(next.repeat).toBe(true);
  });
});

it('the next box is drawn before the transcript has grown: noticed as soon as it has', () => {
  const w = world();
  const first = w.look(TOUCH)!;
  w.box().pressed('s', true);
  // Not yet written: it cannot be told apart, but it is spent, so nothing answers it.
  expect(w.look(TOUCH, 10)!.id).toBe(first.id);
  expect(w.box().isSpent('s')).toBe(true);
  w.started('Bash', { command: 'touch x' });
  expect(w.look(TOUCH, 10)!.id).not.toBe(first.id);
  expect(w.box().isSpent('s')).toBe(false);
});

it('an older capture that arrives late changes nothing', () => {
  const w = world();
  const old = `${TOUCH}\n`;
  w.box().captured('s', old, w.t.now);
  const now = w.look(real('edit-w80x24'));
  const late = w.box().observe('s', detect(old), old)!.appearance!;
  expect(w.look(real('edit-w80x24'))).toEqual(now);
  expect(late.id).not.toBe(now!.id);
});

it('no identity survives a daemon restart', () => {
  const w = world();
  const first = w.look(TOUCH)!;
  w.restart();
  expect(w.look(TOUCH)!.id).not.toBe(first.id);
});

it('a raw key nobody watches spends it only for a while', () => {
  const w = world();
  const first = w.look(TOUCH)!;
  w.box().pressed('s', false);
  expect(w.look(TOUCH)!.id).toBe(first.id);
  expect(w.box().isSpent('s')).toBe(true);
  expect(w.look(TOUCH, 3000)!.id).not.toBe(first.id);
  expect(w.box().isSpent('s')).toBe(false);
});

it('every kind of box carries it in its signature', () => {
  const b = new BoxAppearances();
  const read = (f: string) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
  for (const pane of [
    TOUCH,
    real('plan-w80x24'),
    real('mcp-w80x24'),
    read('permission-mode/removal-cc2.1.357-w120.txt'),
    read('cc-contract/auq-cc2.1.358-single-w120-s1.txt'),
  ]) {
    const sig = () => normalizeChoice(b.observe('s', detect(pane)))!.signature;
    const a = sig();
    expect(sig()).toBe(a);
    b.observe('s', null);
    expect(sig()).not.toBe(a);
  }
});

it('which calls a box may be for', () => {
  const may = (f: string, name: string, input: object) =>
    mayBeFor(detect(real(f)), name, input as Record<string, unknown>);
  expect(may('bash-touch-w80x24', 'Bash', { command: 'touch x' })).toBe(true);
  expect(may('bash-touch-w80x24', 'Bash', { command: 'git status' })).toBe(false);
  expect(may('bash-touch-w80x24', 'Edit', {})).toBe(false);
  expect(may('edit-w80x24', 'Edit', { file_path: '/q/a.txt' })).toBe(true);
  expect(may('edit-w80x24', 'Edit', { file_path: '/q/other.md' })).toBe(false);
  expect(may('plan-w80x24', 'ExitPlanMode', {})).toBe(true);
  expect(may('mcp-w80x24', 'mcp__notes__x', { text: 'hello world' })).toBe(true);
  expect(may('mcp-w80x24', 'Bash', { command: 'hello world' })).toBe(false);
});

describe('from the tap to the key', () => {
  /** `onKey` draws what comes after the digit; the transcript is the real thing. */
  function live(pane: string, onKey: (w: ReturnType<typeof world>) => string | null) {
    const w = world();
    const keys: string[] = [];
    let screen: string | null = pane;
    const inj = new InputInjector('s', {
      now: () => w.t.now,
      sleep: async (ms: number) => void (w.t.now += ms),
    });
    inj.boxes.transcriptOf = () => file;
    Object.assign(inj, {
      runTmux: async (a: string[]) => {
        w.t.now += 5;
        if (a[0] === 'send-keys') {
          keys.push(a[3]);
          screen = onKey(w);
        }
        return { status: 0, stdout: a[0] === 'capture-pane' ? (screen ?? '● Done.') : '' };
      },
    });
    const sig = async () => {
      const p = await inj.captureTmuxPane('s', 400, { ansi: true });
      return normalizeChoice(inj.boxes.observe('s', detect(p), p))!.signature;
    };
    const tap = (expectBox: string) =>
      inj.sendChoiceDetailed([0], 4, false, undefined, 's', { answerTrust: true, expectBox });
    return { w, keys, sig, tap, show: (p: string | null) => (screen = p) };
  }
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('an identical box follows: the first Yes worked, the old card answers nothing more', async () => {
    const s = live(TOUCH, (w) => {
      w.started('Bash', { command: 'touch x' });
      return TOUCH;
    });
    const first = await s.sig();
    expect(await s.tap(first)).toEqual({ ok: true });
    expect(await s.tap(first)).toMatchObject({ ok: false, error: 'prompt_gone' });
    expect(s.keys).toEqual(['1']);
    const second = await s.sig();
    expect(second).not.toBe(first);
    expect(await s.tap(second)).toEqual({ ok: true });
    expect(s.keys).toEqual(['1', '1']);
  });

  it('two taps at once: one key', async () => {
    const s = live(TOUCH, (w) => {
      w.started('Bash', { command: 'touch x' });
      return TOUCH;
    });
    const first = await s.sig();
    const both = await Promise.all([s.tap(first), s.tap(first)]);
    expect(both.map((r) => r.ok)).toEqual([true, false]);
    expect(s.keys).toEqual(['1']);
  });

  it('a stale Yes does not approve another tall command with the same visible end', async () => {
    const s = live(TALL, () => null);
    const first = await s.sig();
    // Answered in the terminal; Claude proposes one with another first line.
    s.w.t.now += 50;
    s.w.started('Bash', { command: `cat > tall.txt <<'EOF'\n${ROWS}\nEOF` });
    s.w.t.now += 50;
    s.show(TALL);
    expect(await s.tap(first)).toMatchObject({ ok: false, error: 'prompt_gone' });
    expect(s.keys).toEqual([]);
    expect(await s.tap(await s.sig())).toEqual({ ok: true });
  });

  it('nobody can tell what the key did: says so, and a second try needs the new card', async () => {
    const s = live(TOUCH, () => TOUCH);
    const first = await s.sig();
    const r = await s.tap(first);
    expect(r).toMatchObject({ ok: false, error: 'choice_unclear' });
    expect((r as { message: string }).message).toMatch(/was sent.*unclear.*Check the terminal/);
    expect((r as { message: string }).message).not.toMatch(/not answered/i);
    expect(await s.tap(first)).toMatchObject({ ok: false, error: 'prompt_gone' });
    expect(s.keys).toEqual(['1']);
    await s.tap(await s.sig());
    expect(s.keys).toEqual(['1', '1']);
  });
});
