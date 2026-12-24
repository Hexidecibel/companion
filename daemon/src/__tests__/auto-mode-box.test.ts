/** Auto mode's confirmation boxes, from real captures of Claude Code 2.1.357. */
import * as fs from 'fs';
import * as path from 'path';
import { claudeTerminal } from '../agents/claude/terminal';
import { liveChoiceStateSig } from '../live-choice-watch';
import { buildPendingPrompt, normalizeChoice, resolveChoiceLabels } from '../pending-prompt';
import { defaultAgent } from '../agents';
import type { ConversationMessage } from '../types';

const FX = path.join(__dirname, 'fixtures', 'permission-mode');
const fx = (n: string) => fs.readFileSync(path.join(FX, `${n}.txt`), 'utf8');
const detect = (p: string) => claudeTerminal.detectActiveChoicePrompt(p);
const RM = 'rm -rf /tmp/claude-1000/s/136951536597/scratchpad/automode/rmwork';

describe('countdown boxes at both widths', () => {
  it.each([
    ['w120', 92],
    ['w60', 91],
  ])('3 blocks in a row, %s', (w, secondsLeft) => {
    const c = detect(fx(`confirm-cc2.1.357-${w}`))!;
    expect(c.autoMode).toEqual({
      kind: 'confirm',
      command: 'python3 make_widget.py a',
      countdown: true,
      secondsLeft,
    });
    expect(c.header).toBe('Bash command');
    expect(c.question).toMatch(
      /^Auto mode needs your confirmation for this command\. 3 consecutive actions were blocked\. Please review the transcript before continuing\. Latest/
    );
    expect(c.options.map((o) => o.label)).toEqual([
      'Yes',
      'Yes, and don’t ask again for: python3 *',
      'No',
    ]);
    expect(resolveChoiceLabels(['No'], c.options)).toEqual([2]);
  });

  it.each([
    ['w120', 118],
    ['w60', 116],
  ])('dangerous rm, %s: No is row 2', (w, secondsLeft) => {
    const c = detect(fx(`removal-cc2.1.357-${w}`))!;
    // As on screen: a wrap cannot be told from a space.
    const command = w === 'w60' ? RM.replace('/rmwork', '\n/rmwork') : RM;
    expect(c.autoMode).toEqual({ kind: 'confirm', command, countdown: true, secondsLeft });
    // The path was cut at the edge and is whole again.
    expect(c.question).toBe(
      `Dangerous rm operation on working directory or its ancestor: ${RM.slice(7)}`
    );
    expect(resolveChoiceLabels(['No'], c.options)).toEqual([1]);
  });

  it('a key pressed in the terminal ends the countdown: same prompt, a new card state', () => {
    const before = detect(fx('removal-cc2.1.357-w120'))!;
    const after = detect(fx('removal-keypress-cc2.1.357-w120'))!;
    expect(after.autoMode).toEqual({ kind: 'confirm', command: RM });
    expect(normalizeChoice(after)!.signature).toBe(normalizeChoice(before)!.signature);
    expect(liveChoiceStateSig(after)).not.toBe(liveChoiceStateSig(before));
  });

  it('the ticking countdown changes neither signature; another command does', () => {
    const pane = fx('removal-cc2.1.357-w120');
    const a = detect(pane)!;
    const b = detect(pane.replace('1:58', '0:07'))!;
    expect(b.autoMode!.secondsLeft).toBe(7);
    expect(normalizeChoice(b)!.signature).toBe(normalizeChoice(a)!.signature);
    expect(liveChoiceStateSig(b)).toBe(liveChoiceStateSig(a));
    const other = detect(pane.replace(/(rm -rf \S+)rmwork/g, '$1other'))!;
    expect(normalizeChoice(other)!.signature).not.toBe(normalizeChoice(a)!.signature);
  });

  it('is an approval, also while the transcript has the tool pending with other rows', () => {
    const c = detect(fx('removal-cc2.1.357-w120'))!;
    const messages = [
      {
        id: 'a',
        type: 'assistant',
        content: '',
        timestamp: 1,
        isWaitingForChoice: true,
        options: [{ label: 'yes' }, { label: 'no' }],
        toolCalls: [{ id: 't1', name: 'Bash', input: { command: RM }, status: 'pending' }],
      },
    ] as unknown as ConversationMessage[];
    for (const m of [[], messages]) {
      const p = buildPendingPrompt({ messages: m, agent: defaultAgent(), paneChoice: c })!;
      expect(p).toMatchObject({ kind: 'approval', autoConfirm: { command: RM } });
      expect(p.autoConfirm!.signature).toBe(p.signature);
      expect(p.options.map((o) => o.label)).toEqual(['Yes', 'No']);
    }
  });
});

it.each(['expired', 'permissions'])('no box: %s', (name) => {
  for (const w of ['w120', 'w60']) expect(detect(fx(`${name}-cc2.1.357-${w}`))).toBeNull();
});

it('a countdown box whose rows cannot be read is terminal only', () => {
  const pane = fx('removal-cc2.1.357-w120').replace('2. ', '  ');
  expect(detect(pane)).toMatchObject({ options: [], autoMode: { kind: 'unknown' } });
});
