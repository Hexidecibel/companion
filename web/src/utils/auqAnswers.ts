/**
 * What the user answered to an AskUserQuestion, read from the recorded result text:
 *
 *   Your questions have been answered: "Q1"="A1", "Q2"="A2". You can now continue ...
 *
 * Nothing in that text is escaped: a question, a label or typed text may hold quotes,
 * commas and equals signs. So it is read against the questions that were asked, and
 * anything that could be read in two ways is given back as it was recorded ('raw', or a
 * 'text' answer) instead of naming a choice the user may not have made.
 */
import type { ConversationHighlight, Question, ToolCall } from '../types';
import { normalizeQuestion } from '../components/QuestionBlock';

export type AuqAnswer =
  /** These options, by index, and nothing else. */
  | { kind: 'chosen'; indices: number[]; note?: string }
  /** The user's own words. */
  | { kind: 'typed'; text: string }
  /** Several could be meant (typed text after something that looks like an option). */
  | { kind: 'text'; text: string }
  | { kind: 'none' };

export type AuqRecord =
  | { kind: 'answered'; items: Array<{ question: Question; answer: AuqAnswer }> }
  /** Declined in the terminal; `said`: what the user wrote instead. */
  | { kind: 'dismissed'; questions: Question[]; said?: string }
  | { kind: 'raw'; questions: Question[]; text: string }
  /** The call was invalid: the user never saw it. */
  | { kind: 'invalid' };

export const AUQ_TOOL = 'AskUserQuestion';

const HEAD = /^(?:Your questions have been answered|The user answered|User has answered your questions): $/;
const TAILS = [
  '. You can now continue with these answers in mind.',
  ". You can now continue with the user's answers in mind.",
  '. Read the answers carefully \u2014 they may request clarification, changes, or that you not proceed \u2014 and follow what they actually say.',
];
const REJECTED = /^(?:The user doesn't want to proceed with this tool use\.|(?:Error: )?User rejected tool use)/;
const SAID = 'To tell you how to proceed, the user said:';
const INVALID = /<tool_use_error>|InputValidationError|the user was not shown the question/;
const NO_OPTION = '(no option selected)';
/** After the answer: the option's preview, a note. */
const EXTRA = /^"([\s\S]*?)"( selected preview:\n| (?:user )?notes: )([\s\S]*)$/;

function questionsOf(tool: ToolCall): Question[] {
  const list = tool.input?.questions;
  return Array.isArray(list) ? list.map(normalizeQuestion).filter((q) => q.question) : [];
}

/** All sets of options whose labels, joined with ", ", are exactly this text. Stops at two. */
function pickSets(text: string, labels: string[]): number[][] {
  const found = new Map<string, number[]>();
  const walk = (at: number, used: number[]) => {
    if (found.size > 1) return;
    labels.forEach((label, i) => {
      if (!label || used.includes(i) || !text.startsWith(label, at)) return;
      const end = at + label.length;
      const next = [...used, i];
      if (end === text.length) {
        const set = [...next].sort((a, b) => a - b);
        found.set(set.join(), set);
      } else if (text.startsWith(', ', end)) walk(end + 2, next);
    });
  };
  walk(0, []);
  return [...found.values()];
}

function readAnswer(text: string, q: Question): AuqAnswer {
  if (!text.trim()) return { kind: 'none' };
  const labels = q.options.map((o) => o.label);
  if (!q.multiSelect) {
    const same = labels.flatMap((l, i) => (l === text ? [i] : []));
    if (same.length === 1) return { kind: 'chosen', indices: same };
    return same.length ? { kind: 'text', text } : { kind: 'typed', text };
  }
  const sets = pickSets(text, labels);
  if (sets.length === 1) return { kind: 'chosen', indices: sets[0] };
  // "Cake, 3 chairs": the option Cake and typed text, or all of it typed. It does not say.
  const maybe = sets.length > 1 || labels.some((l) => l && (text === l || text.startsWith(`${l}, `)));
  return { kind: maybe ? 'text' : 'typed', text };
}

/** One recorded value, quotes included; null when its shape is not known. */
function readValue(value: string, q: Question): AuqAnswer | null {
  if (value === NO_OPTION) return { kind: 'none' };
  const extra = EXTRA.exec(value);
  if (extra) {
    const answer = readAnswer(extra[1], q);
    if (answer.kind === 'chosen') {
      const isNote = !extra[2].startsWith(' selected');
      // A note after a preview: no telling where the preview ends.
      if (!isNote && / notes: /.test(extra[3])) return null;
      return isNote ? { ...answer, note: extra[3] } : answer;
    }
  }
  if (value.length < 2 || !value.startsWith('"') || !value.endsWith('"')) return null;
  return readAnswer(value.slice(1, -1), q);
}

function readAnswers(output: string, questions: Question[]): AuqAnswer[] | null {
  const tail = TAILS.find((t) => output.endsWith(t));
  if (!tail) return null;
  const body = output.slice(0, -tail.length);

  // The questions may be recorded in another order (one skipped and answered later).
  const marks: Array<{ index: number; at: number; from: number }> = [];
  for (const [index, q] of questions.entries()) {
    const mark = `"${q.question}"=`;
    const at = body.indexOf(mark);
    if (at < 0) continue;
    if (body.indexOf(mark, at + 1) >= 0) return null;
    marks.push({ index, at, from: at + mark.length });
  }
  marks.sort((a, b) => a.at - b.at);
  if (!marks.length || !HEAD.test(body.slice(0, marks[0].at))) return null;

  const answers: AuqAnswer[] = questions.map(() => ({ kind: 'none' }));
  for (const [k, { index, from }] of marks.entries()) {
    let end = body.length;
    if (k + 1 < marks.length) {
      end = marks[k + 1].at - 2;
      if (end < from || body.slice(end, end + 2) !== ', ') return null;
    }
    const value = body.slice(from, end);
    // A question is missing, and this may be its answer under a slightly different text.
    if (marks.length < questions.length && /"=["(]/.test(value)) return null;
    const answer = readValue(value, questions[index]);
    if (!answer) return null;
    answers[index] = answer;
  }
  return answers;
}

const cache = new WeakMap<ToolCall, AuqRecord>();

/** The answer in a finished AskUserQuestion call; null for every other call. */
export function auqRecord(tool: ToolCall): AuqRecord | null {
  if (tool.name !== AUQ_TOOL || tool.blocked) return null;
  if (tool.status !== 'completed' && tool.status !== 'error') return null;
  let record = cache.get(tool);
  if (!record) cache.set(tool, (record = readRecord(tool)));
  return record;
}

function readRecord(tool: ToolCall): AuqRecord {
  const questions = questionsOf(tool);
  const text = tool.output ?? '';
  if (tool.isError || tool.status === 'error') {
    if (REJECTED.test(text)) {
      const at = text.indexOf(SAID);
      const said = at < 0 ? '' : text.slice(at + SAID.length).trim();
      return { kind: 'dismissed', questions, ...(said ? { said } : {}) };
    }
    return INVALID.test(text) ? { kind: 'invalid' } : { kind: 'raw', questions, text };
  }
  const answers = questions.length ? readAnswers(text, questions) : null;
  if (!answers) return { kind: 'raw', questions, text };
  return { kind: 'answered', items: questions.map((question, i) => ({ question, answer: answers[i] })) };
}

/** The daemon uses the first question as the message text: the card already shows it. */
export function isQuestionText(message: ConversationHighlight): boolean {
  const content = message.content?.trim();
  if (!content) return false;
  const waiting = message.isWaitingForChoice ? (message.questions ?? []) : [];
  if (waiting[0]?.live && waiting[0].question.trim() === content) return true;
  const card = waiting.some((q) => Array.isArray(q?.options) && q.options.length > 0);
  return (message.toolCalls ?? []).some(
    (t) =>
      t.name === AUQ_TOOL &&
      (auqRecord(t) || card) &&
      firstQuestion(t) === content,
  );
}

function firstQuestion(tool: ToolCall): string | undefined {
  const list = tool.input?.questions;
  const text = Array.isArray(list) ? (list[0] as { question?: unknown } | undefined)?.question : undefined;
  return typeof text === 'string' ? text.trim() : undefined;
}

/** Without the questions that were never asked. The same list when there are none. */
export function withoutInvalidQuestions(highlights: ConversationHighlight[]): ConversationHighlight[] {
  const invalid = (t: ToolCall) => auqRecord(t)?.kind === 'invalid';
  if (!highlights.some((h) => h.toolCalls?.some(invalid))) return highlights;
  return highlights.flatMap((h) => {
    const bad = h.toolCalls?.filter(invalid) ?? [];
    if (!bad.length) return [h];
    const toolCalls = h.toolCalls!.filter((t) => !invalid(t));
    const content = bad.some((t) => firstQuestion(t) === h.content?.trim()) ? '' : h.content;
    return content?.trim() || toolCalls.length || h.isWaitingForChoice ? [{ ...h, content, toolCalls }] : [];
  });
}
