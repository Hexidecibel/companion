/**
 * What one tool call of a subagent shows and whether it failed (pure): the
 * timeline's display text and `failed` mark, the edit / file counters and the
 * failed test runs come from here. No raw output is kept.
 */

import type { ToolCall } from '../types';
import { isEditTool, isShellToolName } from '../agents/roles';
import { stripAnsi } from '../prompt-guard';
import { clip, oneLine } from '../herald/text';

/** Codex's patch tool: an edit with its files in `input.files`. */
const isPatchTool = (name: string): boolean => name === 'apply_patch';

function baseName(p: string): string {
  const t = p.trim().replace(/[\\/]+$/, '');
  const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
  return i >= 0 ? t.slice(i + 1) : t;
}

/** Command / file / pattern, clipped (not redacted). */
export function toolDisplay(name: string, input: Record<string, unknown>): string {
  const i = input;
  if (isShellToolName(name)) return clip(oneLine(String(i.command ?? '')), 160);
  if (typeof i.file_path === 'string') return baseName(i.file_path);
  if (isPatchTool(name) && Array.isArray(i.files) && typeof i.files[0] === 'string')
    return baseName(i.files[0]);
  if (typeof i.notebook_path === 'string') return baseName(i.notebook_path);
  if (typeof i.pattern === 'string') return clip(oneLine(i.pattern), 120);
  if (typeof i.url === 'string') return clip(i.url, 120);
  if (typeof i.path === 'string') return baseName(i.path);
  return name;
}

const SCAN_LINES = 400;

/** Lines that mark a failure even when the command exited 0 (`... | tail` masks the exit code). */
const FAILURE_LINES: RegExp[] = [
  // jest / vitest list entries: "✕ retries backs off (12 ms)", "× suite > name"
  /^\s*(?:✕|×|✗|✖)\s+\S/,
  // jest failure header: "● retries › backs off"
  /^\s*●\s+.+\s›\s.+$/,
  // go: "--- FAIL: TestRetries (0.01s)"
  /^\s*--- FAIL:\s+\S/,
  // pytest: "FAILED tests/test_api.py::test_retries - AssertionError"
  /^FAILED\s+\S+?(?:\s+-\s+.*)?$/,
  // cargo: "test api::retries ... FAILED"
  /^test\s+\S+\s+\.\.\.\s+FAILED\b/,
  // jest / vitest file line: "FAIL src/api.test.ts" / "FAIL  src/a.test.ts > suite > name"
  /^\s*FAIL\s+\S.*$/,
  // TypeScript: "src/a.ts(12,5): error TS2345: ..." / "src/a.ts:12:5 - error TS2345: ..."
  /^(?:.+?(?:\(\d+,\d+\)|:\d+:\d+)\s*[:-]\s*)?error\s+TS\d+:\s*.+$/,
  // rustc: "error[E0308]: mismatched types"
  /^error\[E\d+\]:\s*.+$/,
  // gcc / clang / go vet / eslint-unix: "src/a.c:12:5: error: ..."
  /^.+?:\d+(?::\d+)?:\s+(?:fatal\s+)?error:\s*.+$/,
];

/** Tool results that are the USER saying no, not the work failing. */
const USER_REJECTION =
  /The user doesn't want to proceed|was rejected by the user|Request interrupted by user|user (?:denied|rejected)/i;

function scanLines(output: string): string[] {
  const lines = stripAnsi(output).split('\n');
  if (lines.length <= SCAN_LINES * 2) return lines;
  return [...lines.slice(0, SCAN_LINES), ...lines.slice(-SCAN_LINES)];
}

export interface ToolResultInfo {
  /** The tool reported an error, or its output shows a failing test / compiler run. */
  failed: boolean;
  /** Successful file change. */
  isEdit: boolean;
  file?: string;
}

export function toolResultInfo(
  tc: Pick<ToolCall, 'name' | 'input' | 'output' | 'isError'>
): ToolResultInfo {
  const input = tc.input || {};
  const output = tc.output || '';
  const rejected = USER_REJECTION.test(output.slice(0, 2000));
  const failed =
    !rejected &&
    (tc.isError === true ||
      (isShellToolName(tc.name) &&
        scanLines(output).some((l) => FAILURE_LINES.some((re) => re.test(l)))));
  const out: ToolResultInfo = {
    failed,
    isEdit: (isEditTool(tc.name) || isPatchTool(tc.name)) && !failed && !rejected,
  };
  const file =
    input.file_path ??
    input.notebook_path ??
    (isPatchTool(tc.name) && Array.isArray(input.files) && input.files.length === 1
      ? (input.files as unknown[])[0]
      : undefined);
  if (typeof file === 'string' && file) out.file = file;
  return out;
}
