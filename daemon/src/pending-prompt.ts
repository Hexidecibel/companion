/**
 * What a session is asking the user right now, from the caches only (the
 * transcript and the last pane capture). Shared by the server summary
 * (Mission Control tiles), send_choice's stale-prompt check and Herald, so all
 * of them see the same prompt and the same signature.
 */

import { getPendingApprovalTools } from './parser';
import { defaultAgent, type AgentAdapter } from './agents';
import type {
  ApprovalBox,
  AutoConfirmState,
  AutoModeBox,
  ConversationMessage,
  PendingPrompt,
  SummaryAttention,
  TerminalChoicePrompt,
} from './types';
import { sameOnScreen } from './agents/claude/approval-call';
import { fnv1a, oneLine, clip, flattenMarkdown, trailingQuestion } from './herald/text';

export type { PendingPrompt } from './types';

export interface PendingApproval {
  tool: string;
  detail: string;
  /** tool_use id: unique per approval occurrence. */
  toolUseId: string;
}

/** Live choice box from a pane, normalized (Herald's PendingChoice shape). */
export interface NormalizedChoice {
  question: string;
  header?: string;
  options: Array<{ label: string; description?: string }>;
  multiSelect: boolean;
  /** Stable signature of (header, question, option labels) — detects a changed prompt. */
  signature: string;
  /** The agent's start-up "Trust this folder?" prompt: only the user answers it. */
  trust?: boolean;
  /** Claude Code's auto mode asks: only the user answers it. */
  autoMode?: AutoModeBox;
  /** An ordinary permission box: what it is about. */
  approval?: ApprovalBox;
  /** The same for as long as it is one and the same request (box-appearance.ts). */
  episode?: string;
  /** Looks like the request before it, but is another one. */
  newRequest?: boolean;
}

export const LAST_MESSAGE_MAX = 140;

export function choiceSignature(q: {
  header?: string;
  question?: string;
  options: Array<{ label: string }>;
  /** Auto-mode boxes ask the same question about different commands. */
  autoMode?: AutoModeBox;
  /** Hash of what the box is about (TerminalChoicePrompt.identity). */
  identity?: string;
  /** Which box it is of those that look the same (box-appearance.ts). */
  appearance?: { id: string };
}): string {
  // The command exactly as on screen: `rm a b` is not `rm ab`. A resize that wraps it
  // elsewhere makes an answer stale. The countdown is left out: it changes every second.
  const box = [
    ...(q.autoMode ? [`auto-mode:${q.autoMode.command ?? ''}`] : []),
    ...(q.identity ? [`box:${q.identity}`] : []),
    ...(q.appearance ? [`up:${q.appearance.id}`] : []),
  ];
  return fnv1a(
    [q.header || '', q.question || '', ...q.options.map((o) => o.label), ...box].join('\u0001')
  );
}

/** What the clients get to know about an auto-mode box. */
export function autoConfirmState(box: AutoModeBox, signature: string): AutoConfirmState {
  return {
    signature,
    ...(box.command ? { command: box.command } : {}),
    ...(box.expiresAt ? { expiresAt: box.expiresAt } : {}),
    ...(box.kind === 'unknown' ? { openTerminal: true } : {}),
  };
}

/** Text of the notification for a prompt. */
export function promptNotification(p: PendingPrompt): string {
  const auto = p.autoConfirm;
  if (auto?.openTerminal) {
    const what =
      auto.source === 'question'
        ? 'Claude is asking a question'
        : auto.source === 'approval'
          ? 'Claude asks for your approval'
          : (auto.command ?? 'auto mode blocked a command');
    return `Open terminal to answer: ${what}`;
  }
  if (auto?.command) return `Confirm: ${auto.command.slice(0, 120)}. ${p.question}`;
  if (p.approval) {
    // An edit: the file. A command or a tool call: itself, not its description.
    const { title, detail, command, hiddenLines, fromCall } = p.approval;
    const about = /^(?:Edit|Create|Write|Overwrite|Update|Delete)\b/i.test(title ?? '')
      ? detail || command
      : hiddenLines && !fromCall
        ? `(top not shown) ... ${command ?? ''}`
        : title === 'Tool use' && detail
          ? `${detail}: ${command ?? ''}`
          : command || detail;
    return `Approve? ${title}${about ? `: ${clip(oneLine(about), 160)}` : ''}`;
  }
  return [p.header, p.question].filter(Boolean).join(': ');
}

/** How much of a command, diff or plan goes to the clients. */
export const APPROVAL_TEXT_MAX = 4000;

/** What the clients get to know about a permission box. */
export function approvalForClient(box: ApprovalBox): ApprovalBox {
  const { command } = box;
  return command && command.length > APPROVAL_TEXT_MAX
    ? { ...box, command: command.slice(0, APPROVAL_TEXT_MAX), clipped: true }
    : box;
}

/** A box is up that only the terminal answers: whose it is, or null. */
export function unreadableSource(
  c: TerminalChoicePrompt | null | undefined
): 'auto' | 'question' | 'approval' | null {
  if (c?.autoMode?.kind === 'unknown') return 'auto';
  if (c?.auq?.unreadable) return 'question';
  return c?.approval?.unreadable ? 'approval' : null;
}

/** The signature of any box on a pane, readable or not. */
export function boxSignature(c: TerminalChoicePrompt | null | undefined): string | null {
  if (!c) return null;
  return unreadableSource(c) ? choiceSignature(c) : (normalizeChoice(c)?.signature ?? null);
}

/** autoConfirm of an unreadable box: "Open terminal to answer". */
export function openTerminalState(c: TerminalChoicePrompt): AutoConfirmState {
  const source = unreadableSource(c);
  return {
    ...(c.autoMode ? autoConfirmState(c.autoMode, choiceSignature(c)) : {}),
    signature: choiceSignature(c),
    openTerminal: true,
    ...(source === 'question' || source === 'approval' ? { source } : {}),
  };
}

export function approvalDetail(input: Record<string, unknown> | undefined): string {
  if (!input) return '';
  const pick = ['command', 'file_path', 'path', 'url', 'pattern', 'description', 'plan'];
  for (const k of pick) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) return clip(oneLine(v), 300);
  }
  return '';
}

/** The first tool approval the transcript's last message waits on, else null. */
export function derivePendingApproval(
  messages: ConversationMessage[],
  agent: AgentAdapter = defaultAgent()
): PendingApproval | null {
  const last = messages[messages.length - 1];
  if (!last || last.type !== 'assistant') return null;
  const pendingTools =
    agent === defaultAgent()
      ? getPendingApprovalTools(messages)
      : agent.transcript.getPendingApprovalTools(messages);
  if (pendingTools.length === 0) return null;
  const tc = last.toolCalls?.find((t) => t.id === pendingTools[0].id);
  return {
    tool: pendingTools[0].name,
    detail: approvalDetail(tc?.input),
    toolUseId: pendingTools[0].id,
  };
}

/** A pane's choice box as a normalized prompt (null when not a real choice). */
export function normalizeChoice(
  choice: TerminalChoicePrompt | null | undefined
): NormalizedChoice | null {
  if (!choice || choice.options.length < 2) return null;
  const options = choice.options.map((o) => ({
    label: o.label,
    description: o.description || undefined,
  }));
  return {
    question: choice.question || 'Select an option',
    header: choice.header || undefined,
    options,
    multiSelect: Boolean(choice.multiSelect),
    signature: choiceSignature({
      header: choice.header,
      question: choice.question,
      options,
      autoMode: choice.autoMode,
      identity: choice.identity,
      appearance: choice.appearance,
    }),
    ...(choice.appearance ? { episode: choice.appearance.episode } : {}),
    ...(choice.appearance?.repeat ? { newRequest: true } : {}),
    ...(choice.autoMode ? { autoMode: choice.autoMode } : {}),
    ...(choice.approval ? { approval: choice.approval } : {}),
    ...(choice.kind === 'trust' ? { trust: true } : {}),
  };
}

/**
 * The box on screen asks for exactly this tool call. Only a shell command can be
 * compared: an edit shows a diff, and two edits of one file look alike.
 */
export function boxIsForToolCall(
  c: TerminalChoicePrompt,
  input: Record<string, unknown> | undefined
): boolean {
  const command = typeof input?.command === 'string' ? input.command.trim() : '';
  if (!command) return false;
  if (c.approval) {
    const { title, command: shown } = c.approval;
    if (!shown || !/^Bash command\b/i.test(title ?? '')) return false;
    if (c.approval.fromCall) return shown.trim() === command;
    return !c.approval.hiddenLines && sameOnScreen(shown, command, c.width ?? 0);
  }
  return !c.auq && !c.autoMode && oneLine(c.question).includes(oneLine(command));
}

/** Last non-empty line of the latest assistant text (flattened, clipped). */
export function lastAssistantLine(
  messages: ConversationMessage[] | null | undefined,
  max = LAST_MESSAGE_MAX
): string | undefined {
  if (!messages) return undefined;
  for (let i = messages.length - 1; i >= 0 && i >= messages.length - 50; i--) {
    const m = messages[i];
    if (m.type !== 'assistant' || !(m.content || '').trim()) continue;
    // Code is not a status line: drop closed fences, and an unclosed trailing
    // one, so the line shown is the last prose line before the code.
    const lines = m.content
      .replace(/```[\s\S]*?```/g, '\n')
      .replace(/```[\s\S]*$/, '\n')
      .split('\n');
    for (let j = lines.length - 1; j >= 0; j--) {
      const line = oneLine(flattenMarkdown(lines[j]));
      if (line && !/^```/.test(line)) return clip(line, max);
    }
    return undefined;
  }
  return undefined;
}

/**
 * The question a finished turn ends on: the latest message is the assistant's
 * and its last text ends by asking the user something. The one definition of
 * "the agent asked you in plain text", shared by Herald (blocked inbox items,
 * pendingQuestion) and the server summary (attention).
 */
export function turnEndQuestion(
  messages: ConversationMessage[] | null | undefined,
  max?: number
): string | null {
  if (!messages || messages.length === 0) return null;
  if (messages[messages.length - 1].type !== 'assistant') return null;
  for (let i = messages.length - 1; i >= 0 && i >= messages.length - 50; i--) {
    const m = messages[i];
    if (m.type === 'assistant' && (m.content || '').trim()) return trailingQuestion(m.content, max);
  }
  return null;
}

/**
 * Summary attention for a session: absent unless waiting; 'needs_you' when a
 * prompt is pending or the turn ends on a question, else 'done'. Unknown (no
 * cached transcript, no prompt) stays absent, which clients read as needs_you.
 */
export function summaryAttention(
  status: string,
  pendingPrompt: PendingPrompt | null | undefined,
  messages: ConversationMessage[] | null | undefined
): SummaryAttention | undefined {
  if (status !== 'waiting') return undefined;
  if (pendingPrompt) return 'needs_you';
  if (!messages) return undefined;
  return turnEndQuestion(messages) ? 'needs_you' : 'done';
}

/** Text that reads like a tool-permission box ("Do you want to ...?"). */
function looksLikePermission(c: NormalizedChoice, agent: AgentAdapter): boolean {
  if (c.approval) return true;
  if (agent.id === 'codex') return true; // Codex's only choice box is its approval box
  const q = oneLine([c.header, c.question].filter(Boolean).join(' '));
  if (/\bdo you want to\b|\bwould you like to (?:run|make|proceed)\b/i.test(q)) return true;
  const rendered = `${c.question}\n${c.options.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}`;
  try {
    return agent.terminal.parsePermissionPrompt(rendered) !== null;
  } catch {
    return false;
  }
}

function fromChoice(c: NormalizedChoice, kind: PendingPrompt['kind']): PendingPrompt {
  return {
    kind,
    question: c.question,
    ...(c.header ? { header: c.header } : {}),
    options: c.options.map((o) => ({
      label: o.label,
      ...(o.description ? { description: o.description } : {}),
    })),
    ...(c.multiSelect ? { multiSelect: true } : {}),
    ...(c.autoMode ? { autoConfirm: autoConfirmState(c.autoMode, c.signature) } : {}),
    ...(c.approval ? { approval: approvalForClient(c.approval) } : {}),
    ...(c.newRequest ? { newRequest: true } : {}),
    signature: c.signature,
  };
}

export interface PendingPromptInputs {
  messages: ConversationMessage[] | null | undefined;
  agent: AgentAdapter;
  /** The agent's start-up prompt (trust) currently on screen. */
  trust?: TerminalChoicePrompt | null;
  /** The last (still fresh) choice box seen on the session's pane. */
  paneChoice?: TerminalChoicePrompt | null;
}

/** The AskUserQuestion the transcript's last message waits on (usable questions only). */
function transcriptQuestions(last: ConversationMessage | undefined) {
  if (last?.type !== 'assistant' || !last.isWaitingForChoice) return [];
  return (last.questions || []).filter((q) => q && q.options && q.options.length >= 2);
}

/**
 * The prompt a session waits on: the start-up trust prompt, then the box on its
 * pane, then what the transcript has pending. The pane decides: its signature
 * is of the very box (and the question of several) an answer would go to, and
 * its rows are what an index means. The transcript only fills in wording, or
 * stands in while no box was seen (then its options are a guess).
 */
export function buildPendingPrompt(inp: PendingPromptInputs): PendingPrompt | null {
  if (inp.trust) {
    const c = normalizeChoice(inp.trust);
    if (c) return fromChoice(c, 'trust');
  }
  const messages = inp.messages || [];
  const last = messages[messages.length - 1];
  const box = inp.paneChoice && inp.paneChoice.kind !== 'trust' ? inp.paneChoice : null;

  const unreadable = unreadableSource(box);
  if (box && unreadable) {
    return {
      kind: unreadable === 'question' ? 'choice' : 'approval',
      question: box.question,
      options: [],
      autoConfirm: openTerminalState(box),
      signature: choiceSignature(box),
    };
  }

  const pane = normalizeChoice(box);
  const approval = derivePendingApproval(messages, inp.agent);
  const wording = approval && {
    header: approval.tool,
    question: approval.detail ? `${approval.tool}: ${approval.detail}` : `Allow ${approval.tool}?`,
  };
  const qs = transcriptQuestions(last);

  if (pane && box) {
    if (pane.autoMode) return fromChoice(pane, 'approval');
    if (box.auq) {
      const count = box.auq.tabs?.length ?? qs.length;
      return { ...fromChoice(pane, 'choice'), ...(count > 1 ? { questionCount: count } : {}) };
    }
    if (approval || looksLikePermission(pane, inp.agent)) {
      // A box that says what it is about is shown as it is: the transcript may
      // have several tools pending, and this may be for another one.
      return { ...fromChoice(pane, 'approval'), ...(wording && !pane.approval ? wording : {}) };
    }
    return fromChoice(pane, 'choice');
  }

  if (approval && wording) {
    const options = (last?.options || [])
      .filter((o) => o && o.label)
      .map((o) => ({
        label: o.label,
        ...(o.description ? { description: o.description } : {}),
      }));
    if (options.length >= 2) {
      return {
        kind: 'approval',
        ...wording,
        options,
        signature: choiceSignature({
          header: `approval:${approval.toolUseId}`,
          question: wording.question,
          options,
        }),
      };
    }
  }

  if (qs.length > 0) {
    const q = qs[0];
    const options = q.options.map((o) => ({
      label: o.label,
      ...(o.description ? { description: o.description } : {}),
    }));
    return {
      kind: 'choice',
      question: q.question || 'Select an option',
      ...(q.header ? { header: q.header } : {}),
      options,
      ...(q.multiSelect ? { multiSelect: true } : {}),
      ...(qs.length > 1 ? { questionCount: qs.length } : {}),
      signature: choiceSignature({ header: q.header, question: q.question, options }),
    };
  }
  return null;
}

/** A label as the user reads it: case, quote style and spacing do not count. */
function wholeLabel(label: string): string {
  return oneLine(label)
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalized label for matching: lowercase, no key hints like "(esc)", single spaces. */
export function normalizeChoiceLabel(label: string): string {
  return wholeLabel(label)
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/[.!?:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The transcript's "always allow" label (parser.ts) and its on-screen spellings. */
const ALWAYS_ALLOW_LABEL = /^yes, and don't ask again\b/;
const ALWAYS_ALLOW_ON_SCREEN =
  /^yes, (?:always allow|allow all|and always allow|and don't ask again)\b/;

/**
 * Resolve labels the user tapped to indices of the options ON SCREEN. The whole
 * label first ("Redis (fast)" is not "Redis (safe)"), then without a key hint; else, for a one-word label, a unique option that
 * starts with it as a whole word ("no" -> "No, and tell Claude what to do differently"); the
 * transcript's "yes, and don't ask again" maps to a unique "always allow" row.
 * Null when any label is unknown or ambiguous: the caller must send nothing.
 */
export function resolveChoiceLabels(
  labels: string[],
  options: Array<{ label: string }>
): number[] | null {
  if (labels.length === 0) return null;
  const whole = options.map((o) => wholeLabel(o.label));
  const norm = options.map((o) => normalizeChoiceLabel(o.label));
  const out: number[] = [];
  for (const raw of labels) {
    if (typeof raw !== 'string') return null;
    const want = normalizeChoiceLabel(raw);
    if (!want) return null;
    const exact = wholeLabel(raw);
    let hits = whole.flatMap((n, i) => (n === exact ? [i] : []));
    // Different brackets on both sides are different answers.
    const bracket = /\)[.!?:]*$/;
    if (hits.length === 0)
      hits = norm.flatMap((n, i) =>
        n === want && !(bracket.test(exact) && bracket.test(whole[i])) ? [i] : []
      );
    // Prefix only for a one-word answer ("no" -> "No, and tell Claude ..."):
    // a partial phrase like "yes, and" must never pick a row.
    if (hits.length === 0 && /^[a-z']+$/.test(want)) {
      hits = norm.flatMap((n, i) =>
        n.startsWith(want) && /^[\s,.;:-]/.test(n.slice(want.length)) ? [i] : []
      );
    }
    if (hits.length === 0 && ALWAYS_ALLOW_LABEL.test(want)) {
      hits = norm.flatMap((n, i) => (ALWAYS_ALLOW_ON_SCREEN.test(n) ? [i] : []));
    }
    if (hits.length !== 1) return null;
    out.push(hits[0]);
  }
  return out;
}
