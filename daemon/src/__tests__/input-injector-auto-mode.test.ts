/** Auto mode's confirmation boxes: only the user's answer, only while that box is up. */
import * as fs from 'fs';
import * as path from 'path';
import { claudeTerminal } from '../agents/claude/terminal';
import { HOLD_MAX_WAIT_MS, InputInjector } from '../input-injector';
import { normalizeChoice } from '../pending-prompt';

const mockTmux = jest.fn();
jest.mock('child_process', () => ({
  spawn: jest.fn(),
  execFile: (
    _f: string,
    args: string[],
    _o: unknown,
    cb: (e: Error | null, out: string, err: string) => void
  ) => {
    cb(null, mockTmux(args) ?? '', '');
    return { on: () => {} };
  },
}));

const fx = (n: string) =>
  fs.readFileSync(path.join(__dirname, 'fixtures/permission-mode', `${n}.txt`), 'utf8');
const RM = fx('removal-cc2.1.357-w60');
const GONE = fx('expired-cc2.1.357-w60');
/** A confirmation box that cannot be read: only the terminal answers it. */
const UNKNOWN = RM.replace('2. ', '  ');
/** Signature of the box on `p`, seen by the injector before the answer. */
const boxOf = (inj: InputInjector, p: string) =>
  normalizeChoice(inj.boxes.observe('s', claudeTerminal.detectActiveChoicePrompt(p), p))!.signature;

function run(screen: string) {
  mockTmux.mockImplementation((a: string[]) => {
    if (a[0] === 'send-keys') screen = '● Done.'; // the box leaves
    return a[0] === 'capture-pane' ? screen : '';
  });
  return new InputInjector('s', { sleep: async () => undefined });
}
const keys = () =>
  mockTmux.mock.calls.map((c) => c[0] as string[]).filter((a) => a[0] === 'send-keys');
beforeEach(() => mockTmux.mockReset());

describe('answering', () => {
  const answer = (screen: string, seen?: string) => {
    const inj = run(screen);
    return inj.sendChoiceDetailed([1], 2, false, undefined, 's', {
      answerTrust: true,
      ...(seen ? { expectBox: boxOf(inj, seen) } : {}),
    });
  };

  it('presses the row of the box the user saw', async () => {
    expect(await answer(RM, RM)).toEqual({ ok: true });
    expect(keys()).toEqual([['send-keys', '-t', 's', '2']]);
  });

  it.each([
    ['gone', GONE, 'prompt_gone'],
    ['another box', fx('confirm-cc2.1.357-w60'), 'prompt_gone'],
    ['about to run out', RM.replace(' 1:56,', ' 0:01,'), 'prompt_gone'],
    ['an unknown prompt', UNKNOWN, 'prompt_gone'],
  ])('sends no key: %s', async (_n, screen, error) => {
    expect(await answer(screen, RM)).toMatchObject({ ok: false, error });
    expect(keys()).toEqual([]);
  });

  it.each([RM, UNKNOWN])('without the box the client saw (Herald, babysit): refused', async (p) => {
    expect(await answer(p)).toMatchObject({ ok: false, error: 'refused' });
    expect(keys()).toEqual([]);
  });
});

it.each([RM, UNKNOWN])('text never reaches it: Enter would pick Yes', async (screen) => {
  const r = await run(screen).sendInputDetailed('yes', 's');
  expect(r).toMatchObject({ ok: false, reason: 'choice' });
  expect(keys()).toEqual([]);
});

it('not even the interrupt goes to an unknown prompt', async () => {
  expect(await run(UNKNOWN).cancelInput('s')).toBe(false);
  expect(keys()).toEqual([]);
});

describe('withHold', () => {
  const PROMPT = [
    '● Done.',
    '─'.repeat(60),
    '❯ ',
    '─'.repeat(60),
    '  ⏵⏵ auto mode on (shift+tab to cycle)',
  ].join('\n');

  it('text and keys wait for the end; the guarded key and other sessions do not', async () => {
    const inj = run(PROMPT);
    const order: string[] = [];
    let text: Promise<unknown>;
    await inj.withHold('s', async () => {
      text = inj.sendInputDetailed('hello', 's').then((r) => order.push(`text ${r.ok}`));
      const key = inj.sendKeypress('Enter', 's').then(() => order.push('key'));
      expect((await inj.pressKeyGuarded('BTab', 's', () => true)).ok).toBe(true);
      expect((await inj.sendInputDetailed('hi', 'other')).ok).toBe(true);
      order.push('end');
      void key;
    });
    await text!;
    expect(order[0]).toBe('end');
    expect(order).toContain('text true');
  });

  it('refuses with a clear message when it takes too long', async () => {
    jest.useFakeTimers();
    try {
      const inj = run(PROMPT);
      let done: () => void;
      const hold = inj.withHold('s', () => new Promise<void>((r) => (done = r)));
      const text = inj.sendInputDetailed('hello', 's');
      await jest.advanceTimersByTimeAsync(HOLD_MAX_WAIT_MS + 1);
      expect(await text).toMatchObject({
        ok: false,
        reason: 'switching',
        message: expect.stringContaining('permission mode'),
      });
      done!();
      await hold;
      expect(keys()).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });
});

it('attended: a draft does not stop the key, a box does', async () => {
  const draft = ['─'.repeat(60), '❯ my draft', '─'.repeat(60), '  ⏵⏵ bypass permissions on'].join(
    '\n'
  );
  const press = (p: string) => run(p).pressKeyGuarded('BTab', 's', () => true, { attended: true });
  expect(await press(draft)).toEqual({ ok: true });
  mockTmux.mockReset();
  expect(await press(RM)).toMatchObject({ ok: false, reason: 'choice' });
  expect(keys()).toEqual([]);
});

it('expectBox on an ordinary approval box: no key once another box is up', async () => {
  const D = '╌'.repeat(60);
  const ask = (q: string) =>
    ['─'.repeat(60), ' Bash command', D, ' ls', D, ` Do you want to ${q}?`, ' ❯ 1. Yes', '   2. No']
      .concat(['', ' tab to amend · esc to cancel'])
      .join('\n');
  const send = (screen: string) => {
    const inj = run(screen);
    return inj.sendChoiceDetailed([0], 2, false, undefined, 's', {
      expectBox: boxOf(inj, ask('proceed')),
    });
  };
  expect(await send(ask('proceed'))).toEqual({ ok: true });
  expect(keys()).toEqual([['send-keys', '-t', 's', '1']]);
  mockTmux.mockReset();
  for (const other of [ask('allow it'), RM, GONE])
    expect(await send(other)).toMatchObject({ ok: false, error: 'prompt_gone' });
  expect(keys()).toEqual([]);
});
