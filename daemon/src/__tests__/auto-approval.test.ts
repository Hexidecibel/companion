/** Auto-approval answers an ordinary approval box that is on screen, and nothing else. */
import * as fs from 'fs';
import * as path from 'path';
import { AutoApprovalService } from '../auto-approval';
import { defaultAgent } from '../agents';
import { BoxAppearances } from '../box-appearance';
import type { InputInjector } from '../input-injector';

const fx = (n: string) =>
  fs.readFileSync(path.join(__dirname, 'fixtures/permission-mode', `${n}.txt`), 'utf8');
const RULE = '─'.repeat(60);
const DASH = '╌'.repeat(60);
const box = (rows: string[], question = ' Do you want to proceed?') =>
  [
    RULE,
    ' Bash command',
    '',
    DASH,
    ' ls',
    DASH,
    question,
    ...rows,
    '',
    ' tab to amend · esc to cancel',
  ].join('\n');
const APPROVAL = box([' ❯ 1. Yes', '   2. Yes, and don’t ask again for: ls *', '   3. No']);
const PROMPT = ['● Do you want to proceed?', RULE, '❯ ', RULE, '  ⏵⏵ auto mode on'].join('\n');

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function setup(screen: (n: number) => string) {
  let n = 0;
  const sendChoice = jest.fn(async () => true);
  const sendInput = jest.fn(async () => true);
  const injector = {
    boxes: new BoxAppearances(),
    agentFor: () => defaultAgent(),
    getActiveSession: () => 's',
    captureTmuxPane: async () => screen(n++),
    capturePaneContent: async () => screen(n++),
    sendChoiceDetailed: async (...a: unknown[]) => ({ ok: await sendChoice(...(a as [])) }),
    sendChoice,
    sendInput,
  };
  const svc = new AutoApprovalService({
    autoApproveTools: ['Bash'],
    isSessionAutoApproveEnabled: () => false,
    injector: injector as unknown as InputInjector,
  });
  const go = async () => {
    const p = svc.handlePendingApproval('s', undefined, [{ name: 'Bash', id: 't1' }]);
    await jest.advanceTimersByTimeAsync(20_000);
    await p;
  };
  return { go, sendChoice, sendInput };
}

it('picks "Yes" in an approval box, tied to that box', async () => {
  const t = setup(() => APPROVAL);
  await t.go();
  expect(t.sendInput).not.toHaveBeenCalled();
  expect(t.sendChoice.mock.calls).toEqual([
    [[0], 3, false, undefined, 's', { expectBox: expect.any(String), partlyHidden: true }],
  ]);
  await t.go(); // the same tool once
  expect(t.sendChoice).toHaveBeenCalledTimes(1);
});

it('waits for a box that is drawn a moment later', async () => {
  const t = setup((n) => (n < 3 ? '● Working' : APPROVAL));
  await t.go();
  expect(t.sendChoice).toHaveBeenCalledTimes(1);
});

it.each([
  ['nothing', ''],
  ['a prompt box under text that asks', PROMPT],
  ['auto mode asking about a dangerous rm', fx('removal-cc2.1.357-w60')],
  ['auto mode asking to confirm', fx('confirm-cc2.1.357-w120')],
  ['an ordinary question', box([' ❯ 1. Yes', '   2. No'], ' Which one?')],
  ['a box without a plain Yes', box([' ❯ 1. Allow', '   2. No'])],
])('sends nothing: %s', async (_n, screen) => {
  const t = setup(() => screen);
  await t.go();
  expect(t.sendInput).not.toHaveBeenCalled();
  expect(t.sendChoice).not.toHaveBeenCalled();
});

it('a tool that got no box is tried again on the next event', async () => {
  let up = false;
  const t = setup(() => (up ? APPROVAL : ''));
  await t.go();
  up = true;
  await t.go();
  expect(t.sendChoice).toHaveBeenCalledTimes(1);
});
