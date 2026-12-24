/**
 * InputInjector driving a Codex pane: keys come from the session's adapter
 * (bracketed paste + Enter, Esc to interrupt, digits only on a live box).
 */
import * as fs from 'fs';
import * as path from 'path';

const mockTmux = jest.fn();
/** What each tmux call got on stdin (by args), e.g. `load-buffer -`. */
const mockStdin: { args: string[]; data: string }[] = [];
jest.mock('child_process', () => ({
  spawn: jest.fn(),
  execFile: (
    _file: string,
    args: string[],
    _options: unknown,
    callback: (err: Error | null, stdout: string, stderr: string) => void
  ) => {
    const res = mockTmux(args) as { status: number; stdout: string };
    const err = res.status === 0 ? null : Object.assign(new Error('fail'), { code: res.status });
    callback(err, res.stdout, '');
    return {
      on: () => {},
      stdin: { on: () => {}, end: (data: string) => mockStdin.push({ args, data }) },
    };
  },
}));

import { InputInjector } from '../input-injector';
import { claudeAdapter, codexAdapter } from '../agents';

const FIX = path.join(__dirname, '..', 'agents', '__tests__', 'fixtures', 'codex');
const IDLE = fs.readFileSync(path.join(FIX, 'live-idle.ansi'), 'utf-8');
const APPROVAL = fs.readFileSync(path.join(FIX, 'live-approval-exec.txt'), 'utf-8');
const TRUST = fs.readFileSync(path.join(FIX, 'live-trust.txt'), 'utf-8');
const CLAUDE_TRUST = [
  ' Accessing workspace:',
  '',
  ' /home/hexi/x',
  '',
  ' Quick safety check: Is this a project you created or one you trust?',
  '',
  ' ❯ 1. Yes, I trust this folder',
  '   2. No, exit',
  '',
  ' Enter to confirm · Esc to cancel',
].join('\n');

describe('InputInjector with a Codex pane', () => {
  let pane = IDLE;
  const sleep = jest.fn(async () => {});
  const make = () => {
    const inj = new InputInjector('s', { sleep });
    inj.setAgentResolver((name) => (name === 'cdx' ? codexAdapter : claudeAdapter));
    return inj;
  };
  const calls = () => mockTmux.mock.calls.map((c) => c[0] as string[]);
  const sends = () =>
    calls().filter((a) =>
      ['send-keys', 'load-buffer', 'paste-buffer', 'delete-buffer'].includes(a[0])
    );

  beforeEach(() => {
    pane = IDLE;
    mockTmux.mockReset();
    mockStdin.length = 0;
    mockTmux.mockImplementation((args: string[]) => {
      if (args[0] === 'send-keys' && /^\d$/.test(args[3])) pane = IDLE; // the box leaves
      if (args[0] === 'capture-pane') return { status: 0, stdout: pane };
      if (args[0] === 'list-clients') return { status: 0, stdout: '' };
      return { status: 0, stdout: '' };
    });
  });

  it('sends text as one bracketed paste, then Enter', async () => {
    const r = await make().sendInputDetailed('line one\nline two', 'cdx');
    expect(r.ok).toBe(true);
    const s = sends();
    expect(s[0][0]).toBe('load-buffer');
    const buffer = s[0][2];
    expect(s[0]).toEqual(['load-buffer', '-b', buffer, '-']);
    expect(mockStdin).toEqual([{ args: s[0], data: 'line one\nline two' }]);
    expect(s[1]).toEqual(['paste-buffer', '-p', '-d', '-b', buffer, '-t', 'cdx']);
    expect(s[2]).toEqual(['send-keys', '-t', 'cdx', 'Enter']);
    expect(s).toHaveLength(3);
  });

  it('stages a very long paste on stdin, never in argv', async () => {
    const big = 'word '.repeat(12000) + '😀 end'; // ~60 KB
    const r = await make().sendInputDetailed(big, 'cdx');
    expect(r.ok).toBe(true);
    for (const a of calls()) expect(a.join(' ').length).toBeLessThan(1000);
    expect(mockStdin).toHaveLength(1);
    expect(mockStdin[0].data).toBe(big);
  });

  it('drops the buffer and stops when staging fails', async () => {
    mockTmux.mockImplementation((args: string[]) => {
      if (args[0] === 'capture-pane') return { status: 0, stdout: pane };
      if (args[0] === 'load-buffer') return { status: 1, stdout: '' };
      return { status: 0, stdout: '' };
    });
    const r = await make().sendInputDetailed('hello', 'cdx');
    expect(r.ok).toBe(false);
    const s = sends();
    expect(s.map((a) => a[0])).toEqual(['load-buffer', 'delete-buffer']);
    expect(s[1][2]).toBe(s[0][2]);
  });

  describe('submit check (the message must leave the composer)', () => {
    // eslint-disable-next-line no-control-regex
    const withDraft = (t: string) => IDLE.replace(/\x1b\[2mAsk Codex to do anything\x1b\[0m/, t);
    /** The pane before the send, then after each Enter. */
    const sequence = (panes: string[]) => {
      let enters = 0;
      mockTmux.mockImplementation((args: string[]) => {
        if (args[0] === 'send-keys' && args[3] === 'Enter') enters++;
        if (args[0] === 'capture-pane')
          return { status: 0, stdout: panes[Math.min(enters, panes.length - 1)] };
        return { status: 0, stdout: '' };
      });
    };
    const enters = () => sends().filter((a) => a[0] === 'send-keys' && a[3] === 'Enter').length;

    it('presses Enter once more when the text is still in the composer', async () => {
      sequence([IDLE, withDraft('please check the build'), IDLE]);
      const r = await make().sendInputDetailed('please check the build', 'cdx');
      expect(r.ok).toBe(true);
      expect(enters()).toBe(2);
    });

    it('reports not submitted (not "sent") when even that does not take', async () => {
      sequence([IDLE, withDraft('please check the build')]);
      const after = jest.fn();
      const inj = make();
      inj.setAfterSend(after);
      const r = await inj.sendInputDetailed('please check the build', 'cdx');
      expect(r).toMatchObject({ ok: false, reason: 'draft', code: 'prompt_has_draft' });
      expect(r.ok === false && r.message).toMatch(/still in the terminal's prompt/);
      expect(enters()).toBe(2);
      expect(after).not.toHaveBeenCalled();
    });

    it('a collapsed long paste counts as the message', async () => {
      const long = 'x '.repeat(800);
      sequence([IDLE, withDraft('[Pasted Content 1600 chars]'), IDLE]);
      expect((await make().sendInputDetailed(long, 'cdx')).ok).toBe(true);
      expect(enters()).toBe(2);
    });

    it('leaves an unrelated draft and an approval box alone', async () => {
      sequence([IDLE, withDraft('something the user typed')]);
      expect((await make().sendInputDetailed('please check the build', 'cdx')).ok).toBe(true);
      expect(enters()).toBe(1);
      mockTmux.mockClear();
      sequence([IDLE, APPROVAL]);
      expect((await make().sendInputDetailed('please check the build', 'cdx')).ok).toBe(true);
      expect(enters()).toBe(1);
    });

    it('Claude sends are not checked', async () => {
      sequence(['> \n']);
      expect((await make().sendInputDetailed('hi', 'cl')).ok).toBe(true);
      expect(calls().filter((a) => a[0] === 'capture-pane').length).toBeLessThanOrEqual(1);
    });
  });

  it('refuses when the composer holds a draft', async () => {
    // eslint-disable-next-line no-control-regex
    pane = IDLE.replace(/\x1b\[2mAsk Codex to do anything\x1b\[0m/, 'my own words');
    const r = await make().sendInputDetailed('hello', 'cdx');
    expect(r).toMatchObject({ ok: false, reason: 'draft' });
    expect(sends()).toHaveLength(0);
  });

  it('interrupts with Esc (never Ctrl+C), also for a literal Ctrl+C character', async () => {
    expect(await make().cancelInput('cdx')).toBe(true);
    expect(sends()).toEqual([['send-keys', '-t', 'cdx', 'Escape']]);
    mockTmux.mockClear();
    expect((await make().sendInputDetailed('\x03', 'cdx')).ok).toBe(true);
    expect(sends()).toEqual([['send-keys', '-t', 'cdx', 'Escape']]);
  });

  it('answers the approval box with the digit only while it is on screen', async () => {
    pane = IDLE;
    expect(await make().sendChoice([0], 3, false, undefined, 'cdx')).toBe(false);
    expect(sends()).toHaveLength(0);
    pane = APPROVAL;
    expect(await make().sendChoice([1], 3, false, undefined, 'cdx')).toBe(true);
    expect(sends()).toEqual([['send-keys', '-t', 'cdx', '2']]);
  });

  it('never types text into the trust prompt or an approval box (Enter would answer it)', async () => {
    pane = TRUST;
    const r = await make().sendInputDetailed('Yoyo', 'cdx');
    expect(r).toMatchObject({ ok: false, reason: 'trust', code: 'prompt_waiting' });
    expect(r.ok === false && r.message).toMatch(/trust this folder/);
    pane = APPROVAL;
    expect(await make().sendInputDetailed('hello', 'cdx')).toMatchObject({
      ok: false,
      reason: 'choice',
    });
    pane = CLAUDE_TRUST;
    expect(await make().sendInputDetailed('hello', 'cl')).toMatchObject({
      ok: false,
      reason: 'trust',
    });
    expect(sends()).toHaveLength(0);
  });

  it('never types into the update prompt (Enter there would run "Update now")', async () => {
    pane = fs.readFileSync(path.join(FIX, 'live-0175-update-prompt.txt'), 'utf-8');
    const r = await make().sendInputDetailed('hello', 'cdx');
    expect(r).toMatchObject({ ok: false, reason: 'choice', code: 'prompt_waiting' });
    expect(r.ok === false && r.message).toMatch(/update itself/);
    expect(sends()).toHaveLength(0);
  });

  it('codex-cli 0.175: sends to an idle composer and refuses over a draft', async () => {
    pane = fs.readFileSync(path.join(FIX, 'live-0175-idle.txt'), 'utf-8');
    expect((await make().sendInputDetailed('hello', 'cdx')).ok).toBe(true);
    mockTmux.mockClear();
    pane = fs.readFileSync(path.join(FIX, 'live-0175-draft.txt'), 'utf-8');
    expect(await make().sendInputDetailed('hello', 'cdx')).toMatchObject({
      ok: false,
      reason: 'draft',
    });
    expect(sends()).toHaveLength(0);
  });

  /** The prompt leaves the screen once keys arrive, as the real agents do. */
  const leaveOnKeys = (after = IDLE) => {
    mockTmux.mockImplementation((args: string[]) => {
      if (args[0] === 'capture-pane') return { status: 0, stdout: pane };
      if (args[0] === 'send-keys') pane = after;
      return { status: 0, stdout: '' };
    });
  };
  const USER = { answerTrust: true };

  it('answers the trust prompt with its own keys (Yes: 1 + Enter; No: 2, then Ctrl+C)', async () => {
    leaveOnKeys();
    pane = TRUST;
    expect(await make().sendChoice([0], 2, false, undefined, 'cdx', USER)).toBe(true);
    expect(sends()).toEqual([
      ['send-keys', '-t', 'cdx', '1'],
      ['send-keys', '-t', 'cdx', 'Enter'],
    ]);
    mockTmux.mockClear();
    pane = TRUST;
    expect(await make().sendChoice([1], 2, false, undefined, 'cdx', USER)).toBe(true);
    expect(sends()).toEqual([
      ['send-keys', '-t', 'cdx', '2'],
      ['send-keys', '-t', 'cdx', 'C-c'],
    ]);
    mockTmux.mockClear();
    // Free text is not an answer to it.
    pane = TRUST;
    expect(await make().sendChoice([0], 2, false, 'whatever', 'cdx', USER)).toBe(false);
    expect(sends()).toHaveLength(0);
  });

  it('Claude 2.1.316 trust prompt: Down + Enter, never Esc; only for the user', async () => {
    const LIVE = fs.readFileSync(path.join(FIX, '..', 'claude', 'live-trust.txt'), 'utf-8');
    pane = LIVE;
    // Not the user (babysit, Herald, auto-approval): nothing is sent, on either agent.
    expect(await make().sendChoice([0], 2, false, undefined, 'cl')).toBe(false);
    pane = TRUST;
    expect(await make().sendChoice([0], 2, false, undefined, 'cdx')).toBe(false);
    expect(sends()).toHaveLength(0);
    // Text is refused: its Enter would pick the default row, "No, exit".
    pane = LIVE;
    expect(await make().sendInputDetailed('hello', 'cl')).toMatchObject({ reason: 'trust' });
    expect(sends()).toHaveLength(0);

    leaveOnKeys('');
    expect(await make().sendChoice([0], 2, false, undefined, 'cl', USER)).toBe(true);
    expect(sends()).toEqual([
      ['send-keys', '-t', 'cl', 'Down'],
      ['send-keys', '-t', 'cl', 'Enter'],
    ]);
  });

  it('a prompt still on screen after the answer is reported as failed', async () => {
    pane = fs.readFileSync(path.join(FIX, '..', 'claude', 'live-trust.txt'), 'utf-8');
    expect(await make().sendChoice([0], 2, false, undefined, 'cl', USER)).toBe(false);
  });

  it('a tapped card whose prompt is gone sends nothing', async () => {
    pane = '';
    expect(
      await make().sendChoice([0], 2, false, undefined, 'cl', { ...USER, promptKind: 'trust' })
    ).toBe(false);
    expect(sends()).toHaveLength(0);
  });

  it('Claude panes keep typed text + Enter and Ctrl+C', async () => {
    pane = '';
    expect((await make().sendInputDetailed('hi', 'cl')).ok).toBe(true);
    expect(sends()).toEqual([
      ['send-keys', '-t', 'cl', '-l', '--', 'hi'],
      ['send-keys', '-t', 'cl', 'Enter'],
    ]);
    mockTmux.mockClear();
    await make().cancelInput('cl');
    expect(sends()).toEqual([['send-keys', '-t', 'cl', 'C-c']]);
  });
});
