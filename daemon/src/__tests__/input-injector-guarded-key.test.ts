/** InputInjector.pressKeyGuarded: Shift+Tab only into a readable, empty, unattended prompt box. */
import { InputInjector } from '../input-injector';

const mockTmux = jest.fn();
jest.mock('child_process', () => ({
  spawn: jest.fn(),
  execFile: (
    _f: string,
    args: string[],
    _o: unknown,
    cb: (e: Error | null, out: string, err: string) => void
  ) => {
    const r = mockTmux(args) as { status: number; out: string };
    cb(r.status === 0 ? null : Object.assign(new Error('x'), { code: r.status }), r.out, '');
    return { on: () => {} };
  },
}));

const RULE = '─'.repeat(80);
const pane = (prompt: string) =>
  ['● Done.', RULE, prompt, RULE, '  ⏸ manual mode on · ? for shortcuts'].join('\n');
const PERMISSION = [
  'Bash command',
  '  rm x',
  'Do you want to proceed?',
  '❯ 1. Yes',
  '  2. No',
  '',
  'Esc to cancel',
].join('\n');

function run(screen: string | null, over: { clients?: string; exists?: boolean } = {}) {
  let t = 1_000_000_000;
  mockTmux.mockImplementation((a: string[]) => {
    if (a[0] === 'has-session') return { status: over.exists === false ? 1 : 0, out: '' };
    if (a[0] === 'list-clients') return { status: 0, out: over.clients ?? '' };
    if (a[0] === 'capture-pane') return { status: screen === null ? 1 : 0, out: screen ?? '' };
    return { status: 0, out: '' };
  });
  return new InputInjector('d', {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  });
}
const keys = () =>
  mockTmux.mock.calls.map((c) => c[0] as string[]).filter((a) => a[0] === 'send-keys');

beforeEach(() => mockTmux.mockReset());

describe('pressKeyGuarded', () => {
  it('presses once, with the check seeing the same capture', async () => {
    const check = jest.fn(() => true);
    const screen = pane('❯ \x1b[2mTry "fix lint errors"\x1b[0m');
    expect(await run(screen).pressKeyGuarded('BTab', 's', check)).toEqual({ ok: true });
    expect(check).toHaveBeenCalledWith(screen);
    expect(keys()).toEqual([['send-keys', '-t', 's', 'BTab']]);
  });

  it.each([
    ['draft', pane('❯ my draft'), {}],
    ['choice', PERMISSION, {}],
    ['blocked', '  ↑↓ to select · Enter to view · Esc to close', {}],
    ['blocked', '$ ', {}],
    ['tmux_error', null, {}],
    ['no_session', pane('❯ '), { exists: false }],
    ['typing', pane('❯ '), { clients: '1000009' }],
  ])('refuses: %s', async (reason, screen, over) => {
    const r = await run(screen, over).pressKeyGuarded('BTab', 's', () => true);
    expect(r).toMatchObject({ ok: false, reason });
    expect(keys()).toEqual([]);
  });

  it('the check has the last word', async () => {
    const r = await run(pane('❯ ')).pressKeyGuarded('BTab', 's', () => false);
    expect(r).toMatchObject({ ok: false, reason: 'blocked' });
    expect(keys()).toEqual([]);
  });
});
