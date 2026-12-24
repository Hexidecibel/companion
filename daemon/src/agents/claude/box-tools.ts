/** Which tool calls a box on a Claude pane may be asking for. */
import type { TerminalChoicePrompt } from '../../types';

/** Title of a permission box -> the tools that draw it. Anything else is no known tool. */
export const BOX_TOOLS: Array<[RegExp, string[]]> = [
  [/^Bash command(?: ·|$)/, ['Bash']],
  [/^Edit file(?: ·|$)/, ['Edit', 'MultiEdit']],
  [/^(?:Create|Write|Overwrite) file(?: ·|$)/, ['Write']],
  [/^Edit notebook(?: ·|$)/, ['NotebookEdit']],
  [/^Read file(?: ·|$)/, ['Read']],
  [/^Fetch(?: ·|$)/, ['WebFetch']],
];

const bare = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '').toLowerCase();

/** Most of the lines on screen are found in the request. No line to go by: may be. */
function mostlyIn(shown: string, ...request: string[]): boolean {
  const all = bare(request.join('\n'));
  const parts = request.map(bare).filter((v) => v.length >= 3);
  const lines = shown
    .split('\n')
    .map(bare)
    .filter((l) => l.length >= 3);
  // `text: "hello"` on screen, `hello` in the request.
  const hits = lines.filter((l) => all.includes(l) || parts.some((v) => l.includes(v)));
  return hits.length * 2 >= lines.length;
}

/**
 * False only when the box is certainly about something else. A wrong "true" costs a
 * second look at the card, a wrong "false" could let an old card answer a new box.
 */
export function mayBeFor(
  box: TerminalChoicePrompt,
  name: string,
  input: Record<string, unknown>
): boolean {
  if (!name) return true;
  if (box.auq) return name === 'AskUserQuestion';
  if (name === 'AskUserQuestion') return false;
  const command = typeof input.command === 'string' ? input.command : '';
  if (box.autoMode)
    return !box.autoMode.command || !command || mostlyIn(box.autoMode.command, command);
  const { title = '', detail = '', command: shown = '' } = box.approval ?? {};
  if (!title) return true;
  if (title === 'Ready to code?') return name === 'ExitPlanMode';
  const tools = BOX_TOOLS.find(([re]) => re.test(title))?.[1];
  if (tools && !tools.includes(name)) return false;
  if (/^Tool use(?: ·|$)/.test(title) && !/^mcp__|^WebSearch$/.test(name)) return false;
  const file = input.file_path ?? input.notebook_path;
  if (tools && typeof file === 'string')
    return bare(`${detail} ${shown} ${box.question}`).includes(bare(file.split('/').pop() ?? ''));
  return command
    ? mostlyIn(shown, command)
    : mostlyIn(shown, ...Object.entries(input).flatMap(([k, v]) => [k, JSON.stringify(v) ?? '']));
}
