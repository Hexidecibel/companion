/** Turns that end on a user entry: stopped by the user, or over right after a tool result. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  ConversationAccumulator,
  detectCurrentActivity,
  detectCurrentActivityFast,
  detectWaitingForInput,
  parseConversationFile,
  parseJsonlLines,
} from '../parser';

type E = Record<string, unknown>;
const text = (t: string) => [{ type: 'text', text: t }];
const user = (content: unknown, over: E = {}): E => ({
  type: 'user',
  message: { role: 'user', content },
  uuid: `u${JSON.stringify(content).length}`,
  timestamp: '2026-12-23T10:00:02.000Z',
  ...over,
});
const tool: E = {
  type: 'assistant',
  message: {
    role: 'assistant',
    content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'touch a' } }],
  },
  uuid: 'a1',
  timestamp: '2026-12-23T10:00:00.000Z',
};
const result = (over: E = {}) =>
  user([{ type: 'tool_result', tool_use_id: 't1', content: 'no', is_error: true }], over);
const TOOL_USE = '[Request interrupted by user for tool use]';
const PLAIN = '[Request interrupted by user]';
const stop = (t = TOOL_USE, over: E = {}) => user(text(t), { rowSource: 'harness', ...over });
const turnEnd: E = { type: 'system', subtype: 'turn_duration', durationMs: 5, uuid: 's1' };
/** What Claude Code writes after the message, on every rejection. */
const tail: E[] = [
  { type: 'last-prompt', lastPrompt: 'x' },
  { type: 'permission-mode', permissionMode: 'default' },
];

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-ended-'));
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** [waiting, activity], the same from all three readers. */
function state(entries: E[]): [boolean, string | undefined] {
  const lines = entries.map((e) => JSON.stringify(e)).join('\n') + '\n';
  const file = path.join(dir, 'c.jsonl');
  fs.writeFileSync(file, lines);
  const full = parseConversationFile(file);
  const acc = new ConversationAccumulator();
  for (const l of lines.split('\n')) acc.append(parseJsonlLines(l));
  expect(acc.messages()).toEqual(full);
  const activity = detectCurrentActivity(full);
  expect(detectCurrentActivityFast(file)).toBe(activity);
  return [detectWaitingForInput(full), activity];
}

const IDLE = [true, undefined];
const WORKING = [false, 'Processing...'];

it.each([TOOL_USE, PLAIN])('%s: idle', (t) => {
  expect(state([tool, result(), stop(t), ...tail])).toEqual(IDLE);
  // Older versions wrote no rowSource.
  expect(state([tool, result(), stop(t, { rowSource: undefined })])).toEqual(IDLE);
});

it.each<[string, E]>([
  ['typed by the user', user(TOOL_USE, { origin: { kind: 'human' } })],
  ['typed, as a block', user(text(TOOL_USE), { origin: { kind: 'human' } })],
  ['quoted in a message', user(text(`Why does it say ${TOOL_USE}?`))],
  ['with an image', user([...text(TOOL_USE), { type: 'image' }])],
  ['another writer', stop(TOOL_USE, { rowSource: 'user' })],
])('%s: a prompt like any other', (_n, entry) => {
  expect(state([tool, result(), entry])).toEqual(WORKING);
});

it('a message queued meanwhile starts the next turn', () => {
  const queued = {
    type: 'attachment',
    attachment: { type: 'queued_command', prompt: 'go on', commandMode: 'prompt' },
    uuid: 'q',
    timestamp: '2026-12-23T10:00:03.000Z',
  };
  expect(state([tool, result(), stop(), user('go on')])).toEqual(WORKING);
  expect(state([tool, result(), stop(), queued])).toEqual(WORKING);
});

it('a turn that ends right on a blocked call is over; without the turn end it goes on', () => {
  const blocked = result({ toolDenialKind: 'automode-blocked' });
  expect(state([tool, blocked])).toEqual(WORKING);
  expect(state([tool, blocked, turnEnd])).toEqual(IDLE);
  expect(state([tool, blocked, turnEnd, user('next')])).toEqual(WORKING);
  // An older turn end says nothing about this turn.
  expect(state([turnEnd, tool, blocked])).toEqual(WORKING);
  expect(state([user('hi'), turnEnd])).toEqual(WORKING);
});
