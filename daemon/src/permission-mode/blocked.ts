/**
 * A tool call Claude Code's auto mode refused, from the transcript's user
 * entry (2.1.357): `toolDenialKind: "automode-blocked"` beside the is_error
 * tool_result, `toolRefusal {lead, advice}` around the reason in its text, and
 * `permissionDecision {classifierCategory?, noReasonGiven?}`.
 */
import type { ToolBlock } from '../types';

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (typeof v === 'object' && v !== null ? (v as Rec) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** What Claude Code writes when its classifier gave no reason. */
const NO_REASON_RE = /^(?:\[No rule named\]|Blocked by classifier\b)/i;
const MAX_REASON = 300;

/** Null when the entry is no auto-mode refusal. Only the kind decides, never the text. */
export function autoModeBlock(entry: unknown, output: string): ToolBlock | null {
  const e = rec(entry);
  if (e.toolDenialKind !== 'automode-blocked') return null;
  const { lead, advice } = rec(e.toolRefusal);
  const decision = rec(e.permissionDecision);
  let reason = '';
  if (str(lead) && output.startsWith(str(lead))) {
    reason = output.slice(str(lead).length);
    const end = str(advice).trim() ? reason.indexOf(str(advice).trim()) : -1;
    // Without the end of the reason the rest is advice to the model.
    reason = end >= 0 ? reason.slice(0, end).trim() : '';
  }
  if (decision.noReasonGiven === true || NO_REASON_RE.test(reason)) return { by: 'auto-mode' };
  if (!reason) reason = str(decision.classifierCategory).replace(/_/g, ' ');
  // "[Rule name] why" / "[Rule name]."
  reason = reason
    .replace(/^\[([^\]]+)\]\s*(.*)$/s, (_m, rule: string, why: string) =>
      /\w/.test(why) ? `${rule}: ${why}` : rule
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (!reason) return { by: 'auto-mode' };
  return {
    by: 'auto-mode',
    reason: reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON).trimEnd()}...` : reason,
  };
}
