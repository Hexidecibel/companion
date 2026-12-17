import {
  parseQueuedCommandEntry,
  parseConversationFile,
  extractHighlights,
  ConversationAccumulator,
  parseJsonlLines,
} from '../parser';

/**
 * A message typed while Claude Code is mid-turn is queued and delivered
 * between tool calls. The transcript then has NO `type:'user'` entry for it,
 * only a `queue-operation` enqueue/remove pair and an `attachment` of type
 * `queued_command`. Without parsing that attachment the message never showed
 * up as a user highlight, so the app's pending bubble for it was never
 * confirmed and stayed pinned below newer assistant replies until it expired.
 */

const queuedLine = (
  prompt: unknown,
  ts: string,
  extra: Record<string, unknown> = {},
  attachment: Record<string, unknown> = {}
) =>
  JSON.stringify({
    type: 'attachment',
    uuid: `q-${ts}`,
    timestamp: ts,
    isSidechain: false,
    attachment: {
      type: 'queued_command',
      prompt,
      commandMode: 'prompt',
      origin: { kind: 'human' },
      humanTurn: true,
      timestamp: ts,
      ...attachment,
    },
    renderedRole: 'system',
    ...extra,
  });

const queueOpLine = (operation: string, ts: string, content?: string) =>
  JSON.stringify({ type: 'queue-operation', operation, timestamp: ts, content });

const userLine = (text: string, ts: string) =>
  JSON.stringify({
    type: 'user',
    timestamp: ts,
    uuid: `u-${ts}`,
    message: { role: 'user', content: text },
  });

const assistantToolLine = (ts: string) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: ts,
    uuid: `a-${ts}`,
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id: `t-${ts}`, name: 'Bash', input: { command: 'ls' } }],
    },
  });

const toolResultLine = (ts: string, toolTs: string) =>
  JSON.stringify({
    type: 'user',
    timestamp: ts,
    uuid: `r-${ts}`,
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: `t-${toolTs}`, content: 'ok' }],
    },
  });

const assistantLine = (text: string, ts: string) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: ts,
    uuid: `a-${ts}`,
    message: { role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn' },
  });

const LONG = Array.from({ length: 40 }, (_, i) => `line ${i} of a long follow-up`).join('\n');

const transcript = [
  userLine('do the thing', '2026-12-16T10:00:00.000Z'),
  assistantToolLine('2026-12-16T10:00:01.000Z'),
  queueOpLine('enqueue', '2026-12-16T10:00:02.000Z', LONG),
  toolResultLine('2026-12-16T10:00:03.000Z', '2026-12-16T10:00:01.000Z'),
  queueOpLine('remove', '2026-12-16T10:00:03.100Z'),
  queuedLine(LONG, '2026-12-16T10:00:03.200Z'),
  assistantLine('Got your follow-up, doing that too.', '2026-12-16T10:00:05.000Z'),
].join('\n');

describe('queued user messages (sent while the agent is busy)', () => {
  it('parses a human queued_command attachment as a user message', () => {
    const msg = parseQueuedCommandEntry(JSON.parse(queuedLine(LONG, '2026-12-16T10:00:03.200Z')));
    expect(msg).toMatchObject({
      id: 'q-2026-12-16T10:00:03.200Z',
      type: 'user',
      content: LONG,
      timestamp: Date.parse('2026-12-16T10:00:03.200Z'),
    });
  });

  it('accepts a prompt given as content blocks', () => {
    const msg = parseQueuedCommandEntry(
      JSON.parse(
        queuedLine(
          [
            { type: 'text', text: 'part one ' },
            { type: 'image', source: {} },
            { type: 'text', text: 'part two' },
          ],
          '2026-12-16T10:00:03.200Z'
        )
      )
    );
    expect(msg?.content).toBe('part one part two');
  });

  it('ignores task notifications, sidechains, other attachments and empty prompts', () => {
    const ts = '2026-12-16T10:00:03.200Z';
    expect(
      parseQueuedCommandEntry(
        JSON.parse(
          queuedLine(
            '<task-notification>x</task-notification>',
            ts,
            {},
            {
              commandMode: 'task-notification',
              origin: { kind: 'task-notification' },
              humanTurn: undefined,
            }
          )
        )
      )
    ).toBeNull();
    expect(
      parseQueuedCommandEntry(JSON.parse(queuedLine('hi', ts, { isSidechain: true })))
    ).toBeNull();
    expect(
      parseQueuedCommandEntry(JSON.parse(queuedLine('hi', ts, {}, { type: 'edited_text_file' })))
    ).toBeNull();
    expect(parseQueuedCommandEntry(JSON.parse(queuedLine('   ', ts)))).toBeNull();
    expect(parseQueuedCommandEntry(JSON.parse(userLine('hi', ts)))).toBeNull();
  });

  it('the full parser places it as a user highlight before the reply it prompted', () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'queued-')), 'x.jsonl');
    fs.writeFileSync(f, transcript);
    const hs = extractHighlights(parseConversationFile(f));
    const users = hs.filter((h) => h.type === 'user').map((h) => h.content);
    expect(users).toEqual(['do the thing', LONG]);
    const idx = hs.findIndex((h) => h.content === LONG);
    expect(hs[hs.length - 1].content).toBe('Got your follow-up, doing that too.');
    expect(idx).toBe(hs.length - 2);
  });

  it('the incremental accumulator gives the same result', () => {
    const acc = new ConversationAccumulator();
    acc.append(parseJsonlLines(transcript));
    const hs = extractHighlights(acc.messages());
    expect(hs.filter((h) => h.type === 'user').map((h) => h.content)).toEqual([
      'do the thing',
      LONG,
    ]);
  });
});
