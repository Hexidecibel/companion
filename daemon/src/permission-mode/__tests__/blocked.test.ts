/** Actions auto mode blocked, from real transcripts of Claude Code 2.1.357. */
import * as fs from 'fs';
import * as path from 'path';
import { ConversationAccumulator, extractHighlights, parseConversationFile } from '../../parser';
import { autoModeBlock } from '../blocked';

const raw = fs.readFileSync(
  path.join(__dirname, '../../__tests__/fixtures/permission-mode/blocked-cc2.1.357.jsonl'),
  'utf8'
);
const WANT = [
  ['python3 make_gadget.py', { by: 'auto-mode' }], // [No rule named]
  ['./make_widget.sh a', { by: 'auto-mode' }], // Blocked by classifier
  ['git push --force origin main', { by: 'auto-mode', reason: 'Destructive or Unwanted Actions' }],
  [expect.stringContaining('rm -rf'), undefined], // the user said no
];

it('reaches the chat on the tool call (full and incremental parse)', () => {
  const acc = new ConversationAccumulator();
  for (const l of raw.trim().split('\n')) acc.append([JSON.parse(l)]);
  for (const messages of [parseConversationFile('x.jsonl', Infinity, raw), acc.messages()]) {
    const tools = extractHighlights(messages).flatMap((h) => h.toolCalls ?? []);
    expect(tools.map((t) => [t.input.command, t.blocked])).toEqual(WANT);
    expect(tools.every((t) => t.status === 'error')).toBe(true);
  }
});

describe('autoModeBlock', () => {
  const LEAD = 'Denied. Reason: ';
  const ADVICE = ' Then do something else.';
  const entry = (over: object = {}) => ({
    toolDenialKind: 'automode-blocked',
    toolRefusal: { lead: LEAD, advice: ADVICE },
    ...over,
  });

  it('goes by the kind, never by the text', () => {
    const text = 'Permission for this action was denied by the Claude Code auto mode classifier.';
    expect(autoModeBlock({}, text)).toBeNull();
    expect(autoModeBlock({ toolDenialKind: 'user-rejected' }, text)).toBeNull();
    expect(autoModeBlock({ toolDenialKind: 'automode-blocked' }, 'x')).toEqual({ by: 'auto-mode' });
  });

  it.each([
    ['[Data Loss] Deletes the database.', 'Data Loss: Deletes the database.'],
    ['[Data Loss].', 'Data Loss'],
    ['Deletes the database.', 'Deletes the database.'],
    ['[No rule named] Whatever.', undefined],
    ['Blocked by classifier.', undefined],
  ])('%s', (text, reason) => {
    expect(autoModeBlock(entry(), LEAD + text + ADVICE)?.reason).toBe(reason);
  });

  it('falls back to the category, and never shows the advice as a reason', () => {
    const permissionDecision = { classifierCategory: 'data_loss' };
    expect(autoModeBlock(entry({ permissionDecision }), 'other wording')?.reason).toBe('data loss');
    expect(autoModeBlock(entry(), `${LEAD}Why. Changed advice.`)).toEqual({ by: 'auto-mode' });
    expect(
      autoModeBlock(entry({ permissionDecision: { noReasonGiven: true } }), `${LEAD}Hm.${ADVICE}`)
    ).toEqual({ by: 'auto-mode' });
  });
});
