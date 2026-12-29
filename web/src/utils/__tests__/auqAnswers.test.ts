import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConversationHighlight, ToolCall } from '../../types';
import { auqRecord, isQuestionText, withoutInvalidQuestions, type AuqAnswer } from '../auqAnswers';

const END = '. You can now continue with these answers in mind.';
const READ =
  '. Read the answers carefully \u2014 they may request clarification, changes, or that you not proceed \u2014 and follow what they actually say.';
const q = (question: string, labels: string[], multiSelect = false) => ({
  question,
  header: 'H',
  multiSelect,
  options: labels.map((label) => ({ label, description: '' })),
});
let n = 0;
const call = (questions: unknown, output: string | undefined, over: Partial<ToolCall> = {}): ToolCall => ({
  id: `t${n++}`, name: 'AskUserQuestion', input: { questions }, output, status: 'completed', ...over,
});
const failed = { status: 'error' as const, isError: true };
const answered = (pairs: string, end = END) => `${end === READ ? 'The user answered' : 'Your questions have been answered'}: ${pairs}${end}`;
const answers = (t: ToolCall): AuqAnswer[] | string => {
  const r = auqRecord(t)!;
  return r.kind === 'answered' ? r.items.map((i) => i.answer) : r.kind;
};

describe('auqRecord', () => {
  it('reads every recorded answer of the real transcripts', () => {
    const dir = join(process.cwd(), '../daemon/src/__tests__/fixtures/cc-contract');
    const files = readdirSync(dir).filter((f) => /^auq-.*\.jsonl$/.test(f));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const entries = readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const use = entries.find((e) => e.type === 'tool_use');
      const result = entries.find((e) => e.toolUseResult);
      const block = result.message.content[0];
      const record = auqRecord(call(use.input.questions, block.content));
      expect(record?.kind, f).toBe('answered');
      if (record?.kind !== 'answered') continue;
      for (const { question, answer } of record.items) {
        const real = result.toolUseResult.answers[question.question];
        const got = answer.kind === 'chosen' ? answer.indices.map((i) => question.options[i].label).join(', ') : answer.kind === 'none' ? '' : answer.text;
        expect(got, f).toBe(real);
      }
    }
  });

  it('several questions, also recorded in another order', () => {
    const qs = [q('One?', ['A', 'B']), q('Two?', ['C', 'D'], true)];
    expect(answers(call(qs, answered('"One?"="B", "Two?"="C, D"')))).toEqual([
      { kind: 'chosen', indices: [1] },
      { kind: 'chosen', indices: [0, 1] },
    ]);
    expect(answers(call(qs, answered('"Two?"="D", "One?"="A"')))).toEqual([
      { kind: 'chosen', indices: [0] },
      { kind: 'chosen', indices: [1] },
    ]);
  });

  it('labels and questions with commas, quotes and equals signs', () => {
    const qs = [q('Use "a"="b", or not?', ['Yes, "a"="b"', 'No, never']), q('More?', ['x, y', 'z = "1"', 'x'], true)];
    expect(answers(call(qs, answered('"Use "a"="b", or not?"="Yes, "a"="b"", "More?"="x, y, z = "1""')))).toEqual([
      { kind: 'chosen', indices: [0] },
      { kind: 'chosen', indices: [0, 1] },
    ]);
  });

  it('labels that can be read in two ways are not told apart', () => {
    const qs = [q('Which?', ['a', 'b', 'a, b'], true)];
    expect(answers(call(qs, answered('"Which?"="a, b"')))).toEqual([{ kind: 'text', text: 'a, b' }]);
  });

  it('typed text is the user\'s; after an option of a multi-select it stays as recorded', () => {
    expect(answers(call([q('One?', ['A'])], answered('"One?"="A, but "later"="x""', READ)))).toEqual([
      { kind: 'typed', text: 'A, but "later"="x"' },
    ]);
    const qs = [q('Which?', ['Cake', 'Tea'], true)];
    expect(answers(call(qs, answered('"Which?"="3 chairs, Cake"', READ)))).toEqual([{ kind: 'typed', text: '3 chairs, Cake' }]);
    expect(answers(call(qs, answered('"Which?"="Cake, 3 chairs"', READ)))).toEqual([{ kind: 'text', text: 'Cake, 3 chairs' }]);
  });

  it('nothing chosen, a question left out, a preview, a note', () => {
    const qs = [q('One?', ['A', 'B']), q('Two?', ['C'], true)];
    expect(answers(call(qs, answered('"One?"="A", "Two?"=(no option selected)')))).toEqual([{ kind: 'chosen', indices: [0] }, { kind: 'none' }]);
    expect(answers(call(qs, answered('"One?"="A"')))).toEqual([{ kind: 'chosen', indices: [0] }, { kind: 'none' }]);
    expect(answers(call([qs[0]], answered('"One?"="A" selected preview:\nx = "y"')))).toEqual([{ kind: 'chosen', indices: [0] }]);
    expect(answers(call([qs[0]], answered('"One?"="A" notes: soon')))).toEqual([{ kind: 'chosen', indices: [0], note: 'soon' }]);
    expect(answers(call([qs[0]], answered('"One?"="A" selected preview:\nx notes: soon')))).toBe('raw');
  });

  it('anything unknown is given back as recorded', () => {
    const one = [q('One?', ['A', 'B'])];
    for (const [qs, text] of [
      [one, 'Something new: A'],
      [one, '"One?"="A"'],
      [one, `Your questions have been answered: "One?"="A". A new ending.`],
      [one, `A new start: "One?"="A"${END}`],
      [one, answered('"One?"=A')],
      [one, answered('"One?"="A", "One?"="B"')],
      [[...one, q('Two?', ['C'])], answered('"One?"="A", "Two ?"="C"')],
      [undefined, answered('"One?"="A"')],
      ['no list', ''],
    ] as const) {
      expect(auqRecord(call(qs, text))).toMatchObject({ kind: 'raw', text });
    }
  });

  it('dismissed, with and without words; other errors as recorded', () => {
    const no = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
    const one = [q('One?', ['A'])];
    expect(auqRecord(call(one, `${no} STOP what you are doing and wait for the user to tell you how to proceed.`, failed))).toMatchObject({ kind: 'dismissed' });
    expect(auqRecord(call(one, `${no} To tell you how to proceed, the user said:\nAsk <tool_use_error> later`, failed))).toMatchObject({ kind: 'dismissed', said: 'Ask <tool_use_error> later' });
    expect(auqRecord(call(one, 'Stream closed', failed))).toMatchObject({ kind: 'raw', text: 'Stream closed' });
  });

  it('is only for finished questions', () => {
    expect(auqRecord(call([], undefined, { status: 'pending' }))).toBeNull();
    expect(auqRecord(call([], '', { name: 'Bash' }))).toBeNull();
    expect(auqRecord(call([], 'x', { ...failed, blocked: { by: 'auto-mode' } }))).toBeNull();
  });
});

describe('questions in the list', () => {
  const bad = () => call([q('Never asked?', ['A'])], '<tool_use_error>InputValidationError: no previews</tool_use_error>', failed);
  const msg = (over: Partial<ConversationHighlight>): ConversationHighlight => ({ id: 'm', type: 'assistant', content: '', timestamp: 1, ...over });

  it('an invalid call leaves the list with its question; the rest of the message stays', () => {
    const hello = msg({ id: 'a', content: 'Hello' });
    const bash: ToolCall = { id: 'b', name: 'Bash', input: {}, output: '', status: 'completed' };
    expect(withoutInvalidQuestions([hello, msg({ content: 'Never asked?', toolCalls: [bad()] })])).toEqual([hello]);
    expect(withoutInvalidQuestions([msg({ content: 'Text', toolCalls: [bad()] })])).toEqual([msg({ content: 'Text', toolCalls: [] })]);
    expect(withoutInvalidQuestions([msg({ toolCalls: [bad(), bash] })])).toEqual([msg({ toolCalls: [bash] })]);
    const same = [hello];
    expect(withoutInvalidQuestions(same)).toBe(same);
  });

  it('other text of a message is not taken for the question', () => {
    const t = call([q('One?', ['A'])], answered('"One?"="A"'));
    expect(isQuestionText(msg({ content: 'One?', toolCalls: [t] }))).toBe(true);
    expect(isQuestionText(msg({ content: 'I have to ask. One?', toolCalls: [t] }))).toBe(false);
  });
});
