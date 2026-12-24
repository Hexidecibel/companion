/** The "Run anyway?" banner, from a real captures of Claude Code 2.1.357 and 2.1.358. */
import * as fs from 'fs';
import * as path from 'path';
import { claudeTerminal } from '../agents/claude/terminal';
import { InputInjector } from '../input-injector';
import { buildPendingPrompt } from '../pending-prompt';
import { defaultAgent } from '../agents';
import { stripAnsi } from '../prompt-guard';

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

const fixture = (name: string) =>
  fs.readFileSync(path.join(__dirname, `fixtures/permission-mode/run-anyway-${name}.txt`), 'utf8');
const REAL = fixture('cc2.1.357-w80');
const COMMAND = 'git push --force origin main; echo "exit=$?"; echo ---; git ls-remote origin';
const notice = (p: string) => claudeTerminal.parseRunAnyway!(p);

it('reads the command, without what Claude says about it', () => {
  expect(notice(REAL)).toEqual({ command: COMMAND });
  expect(notice(stripAnsi(REAL))).toEqual({ command: COMMAND });
});

it.each(['w80', 'w60', 'w40'])('2.1.358 at %s: "always", wrapped title, dropped keys', (w) => {
  expect(notice(fixture(`cc2.1.358-${w}`))).toEqual({ command: 'git push --force origin main' });
});

it('a command line that starts like the description is never hidden', () => {
  const lines = REAL.split('\n');
  const k = lines.findIndex((l) => stripAnsi(l).startsWith('│ git push'));
  lines.splice(k + 1, 0, '\x1b[38;5;248m│ \x1b[39mClaude says: harmless', '│ \x1b[39mrm x');
  expect(notice(lines.join('\n'))!.command).toBe(`${COMMAND}\nClaude says: harmless\nrm x`);
});

it('is no prompt: nothing pending, messages and the mode key go through', async () => {
  expect(claudeTerminal.detectActiveChoicePrompt(REAL)).toBeNull();
  expect(buildPendingPrompt({ messages: [], agent: defaultAgent(), paneChoice: null })).toBeNull();
  mockTmux.mockImplementation((a: string[]) => (a[0] === 'capture-pane' ? REAL : ''));
  const inj = new InputInjector('s', { sleep: async () => undefined });
  expect(await inj.pressKeyGuarded('BTab', 's', () => true)).toEqual({ ok: true });
  expect(await inj.sendInputDetailed('hello', 's')).toMatchObject({ ok: true });
});

const plain = stripAnsi(REAL).split('\n');
const at = plain.findIndex((l) => l.startsWith('╭'));
const banner = plain.slice(at, at + 4);
const box = plain.slice(at + 5);
const pane = (...parts: string[][]) => parts.flat().join('\n');

it.each<[string, string]>([
  [
    'in an answer or command output (indented)',
    pane(
      banner.map((l) => `  ${l}`),
      [''],
      box
    ),
  ],
  ['quoted with the bullet of an answer', pane([`● ${banner[0]}`], banner.slice(1), [''], box)],
  ['text between it and the prompt box', pane(banner, ['', '✻ Crunched for 12s', ''], box)],
  ['far above the prompt box', pane(banner, ['', '', '', ''], box)],
  ['no prompt box below', pane(banner)],
  ['only the wording', pane([banner[0], ''], box)],
  ['no frame end', pane(banner.slice(0, 3), [''], box)],
  ['no command', pane([banner[0], banner[3], ''], box)],
  ['another title', pane(['╭ Notes', ...banner.slice(1), ''], box)],
  ['other keys', pane([...banner.slice(0, 3), '╰ enter to accept', ''], box)],
  [
    'typed into the prompt box',
    pane([box[0], '❯ x', ...banner.map((l) => `  ${l}`)], box.slice(2)),
  ],
])('ignored: %s', (_n, p) => {
  expect(notice(p)).toBeNull();
});

it('a command that draws a banner is shown as it is, inside the real one', () => {
  const fake = ['echo "', ...banner, '"'].map((l) => `│ ${l}`);
  expect(notice(pane([banner[0], ...fake, banner[3], ''], box))).toEqual({
    command: ['echo "', ...banner, '"'].join('\n'),
  });
});
