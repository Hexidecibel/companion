/**
 * Is a permission box on screen the one of a tool call in the transcript?
 *
 * The box shows the request wrapped at the terminal's width, maybe only its end
 * (approval-box.ts). A command is the same only if it reads the same with every
 * line break accounted for: a real one, or a wrap, which happens only where the
 * next word did not fit. Anything that does not add up is "no": a card must never
 * show details of another call.
 */
import type { ApprovalBox, TerminalChoicePrompt, ToolCall } from '../../types';
import { displayWidth } from './pane-text';

const lit = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const linesOf = (s: string) => s.replace(/\r/g, '').replace(/\n$/, '').split('\n');

/** Columns of a box that are not text: a space on both sides, and the gutter. */
const BOX_MARGIN = 4;

/**
 * Does `command` read as shown (`tail`: its end) in a box `width` columns wide?
 * The space before a wrapped word opens the next row; a word longer than a row
 * is cut where the row is full.
 */
export function sameOnScreen(shown: string, command: string, width: number, tail = false): boolean {
  const rows = shown.split('\n').map((l) => l.trimEnd());
  const room = width - BOX_MARGIN;
  let re = lit(tail ? rows[0].trimStart() : rows[0]);
  for (let i = 1; i < rows.length; i++) {
    const used = displayWidth(rows[i - 1]);
    const word = /^( *)\S+/.exec(rows[i]);
    const wrapped = !!word && used + displayWidth(word[0]) > room;
    // Without a space on either row only a cut word goes on.
    const wrap = !wrapped ? '' : word[1] || used >= room - 1 ? '|' : '|[ \\t]+';
    re += `(?:[ \\t]*\\n${wrap})${lit(rows[i])}`;
  }
  return new RegExp(`${tail ? '' : '^'}${re}\\s*$`).test(command.replace(/\r/g, ''));
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const baseName = (p: string) => p.split('/').pop() ?? p;

/** Old and new text without the lines they share at both ends. */
function changedLines(a: string[], b: string[]): [string[], string[]] {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return [a.slice(i, a.length - j), b.slice(i, b.length - j)];
}

const endsWith = (all: string[], end: string[]) =>
  end.length <= all.length &&
  end.every((l, i) => l.trimEnd() === all[all.length - end.length + i].trimEnd());

/** All of the request, when what is on screen is verifiably a part of it; else null. */
function wholeRequest(
  box: ApprovalBox,
  width: number,
  call: ToolCall
): Pick<ApprovalBox, 'detail' | 'command'> | null {
  const input = call.input ?? {};
  const shown = box.command ?? '';
  const title = box.title ?? '';
  if (call.name === 'Bash' && /^Bash command\b/.test(title)) {
    const command = str(input.command);
    const detail = str(input.description);
    return command && sameOnScreen(shown, command, width, true)
      ? { command, ...(detail ? { detail } : {}) }
      : null;
  }
  if (call.name === 'ExitPlanMode' && title === 'Ready to code?') {
    // Shown as rendered markdown: compare the letters.
    const letters = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '');
    const plan = str(input.plan);
    const part = letters(shown);
    return part.length >= 40 && letters(plan).includes(part) ? { command: plan } : null;
  }
  const path = str(input.file_path);
  if (!path || baseName(path) !== baseName(box.detail ?? '')) return null;
  const rows = shown.split('\n');
  if (call.name === 'Write' && title === 'Create file') {
    const content = linesOf(str(input.content));
    const nums = rows.map((r) => /^\s*(\d+)(?: (.*))?$/.exec(r));
    const fits = nums.every(
      (m, i) =>
        m &&
        Number(m[1]) === content.length - rows.length + 1 + i &&
        (m[2] ?? '').trimEnd() === content[Number(m[1]) - 1]?.trimEnd()
    );
    return fits ? { detail: path, command: content.join('\n') } : null;
  }
  if (call.name === 'Edit' && title === 'Edit file' && input.replace_all !== true) {
    const [old, now] = changedLines(linesOf(str(input.old_string)), linesOf(str(input.new_string)));
    const of = (sign: string) =>
      rows.flatMap((r) => {
        const m = /^\s*\d+ ([-+ ])(.*)$/.exec(r);
        return m?.[1] === sign ? [m[2]] : [];
      });
    if (rows.some((r) => !/^\s*\d+(?: [-+ ]|$)/.test(r))) return null;
    const [minus, plus] = [of('-'), of('+')];
    // The removed lines come first: with some of them on screen every added one is.
    if (minus.length + plus.length === 0 || !endsWith(old, minus) || !endsWith(now, plus))
      return null;
    if (minus.length > 0 && plus.length !== now.length) return null;
    return {
      detail: path,
      command: [...old.map((l) => `-${l}`), ...now.map((l) => `+${l}`)].join('\n'),
    };
  }
  return null;
}

/**
 * All of a box that is not wholly on screen, when the transcript has exactly one call
 * pending and what is on screen fits it. For the card only: Claude Code 2.1.358
 * writes a call to the transcript when its box is answered, so this is rarely known,
 * and which box it is does not depend on it (box-appearance.ts).
 */
export function bindToCall(
  c: TerminalChoicePrompt,
  calls: ToolCall[] | undefined
): TerminalChoicePrompt {
  const box = c.approval;
  if (!box || box.unreadable || !(box.hiddenLines || box.clipped)) return c;
  const pending = (calls ?? []).filter((t) => t.status === 'pending');
  const whole = pending.length === 1 ? wholeRequest(box, c.width ?? 0, pending[0]) : null;
  return whole ? { ...c, approval: { ...box, ...whole, clipped: undefined, fromCall: true } } : c;
}
