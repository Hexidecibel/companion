/**
 * Claude Code permission modes: the allowlist, and reading the live mode from
 * the footer under the prompt box or a transcript value.
 *
 * Footers (Claude Code 2.1.357): "⏵⏵ auto mode on (shift+tab to cycle)",
 * "⏸ manual mode on · ? for shortcuts", "⏵⏵ accept edits on ...",
 * "⏸ plan mode on ...", "⏵⏵ bypass permissions on ...". While a turn runs the
 * same line ends in "esc to interrupt".
 */
import { stripAnsi } from '../prompt-guard';
import type { PermissionMode } from './protocol';

/** Display order. */
export const PERMISSION_MODES: readonly PermissionMode[] = [
  'bypassPermissions',
  'auto',
  'acceptEdits',
  'plan',
  'manual',
];

export function isPermissionMode(v: unknown): v is PermissionMode {
  return typeof v === 'string' && (PERMISSION_MODES as readonly string[]).includes(v);
}

export const PERMISSION_MODE_LABELS: Record<PermissionMode, string> = {
  bypassPermissions: 'Bypass',
  auto: 'Auto',
  acceptEdits: 'Accept edits',
  plan: 'Plan',
  manual: 'Ask first',
};

const FOOTER_NAMES: Record<string, PermissionMode> = {
  'bypass permissions': 'bypassPermissions',
  'auto mode': 'auto',
  'accept edits': 'acceptEdits',
  'plan mode': 'plan',
  'manual mode': 'manual',
};
const FOOTER_MODE_RE =
  /^\s*(?:⏵⏵|⏸)\s*(bypass permissions|auto mode|accept edits|plan mode|manual mode) on\b/im;

/** The mode a footer (the lines under the prompt box) names, or undefined. */
export function footerMode(footer: string): PermissionMode | undefined {
  const m = FOOTER_MODE_RE.exec(footer);
  return m ? FOOTER_NAMES[m[1].toLowerCase()] : undefined;
}

/** A transcript's permissionMode ('default' = manual); unknown values are undefined. */
export function transcriptMode(v: unknown): PermissionMode | undefined {
  if (v === 'default') return 'manual';
  return isPermissionMode(v) ? v : undefined;
}

const RULE_RE = /^\s*─{10,}\s*$/;
/** "✻ Crunching… (4s · ↓ 99 tokens)": the running-turn line above the prompt box. */
const SPINNER_RE = /^\s*\S\s+\S.*…\s*\(\d/;

/** A turn is running per the pane: "esc to interrupt" in the footer, or a spinner line. */
export function paneShowsWork(pane: string): boolean {
  const lines = stripAnsi(pane)
    .replace(/\r/g, '')
    .split('\n')
    .filter((l) => l.trim() !== '');
  const rule = lines.map((l) => RULE_RE.test(l)).lastIndexOf(true);
  if (lines.slice(rule + 1).some((l) => /esc to interrupt/i.test(l))) return true;
  return lines.slice(-15).some((l) => SPINNER_RE.test(l));
}

/** A request's `permissionMode`: absent = {} (the caller's default); unknown = an error. */
export function parseLaunchPermissionMode(
  raw: unknown,
  agent: string
): { mode?: 'default' | PermissionMode } | { error: string } {
  if (raw === undefined || raw === null || raw === '') return {};
  if (raw !== 'default' && !isPermissionMode(raw)) {
    return { error: `Unknown permission mode: ${String(raw).slice(0, 40)}` };
  }
  if (agent === 'codex' && raw !== 'default' && raw !== 'bypassPermissions') {
    return { error: `Codex has no ${raw} permission mode` };
  }
  return { mode: raw };
}
