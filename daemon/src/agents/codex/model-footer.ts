/**
 * Codex's status footer under the prompt box shows the model and reasoning
 * effort: `  GPT-6.2-Sol low · /home/user/project · Run ...` (0.175) or
 * `  gpt-5 low · ~/path`. "default" = the model's default effort.
 * Read-only state source for the model chip; Claude's pane has no equivalent.
 */
import { ALLOWED_EFFORTS } from '../../model/catalog';

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;
const FOOTER_RE = /^ {1,4}([A-Za-z0-9][A-Za-z0-9.\- ]{0,40}?) ([a-z]+) · \S/;

export interface CodexFooterModel {
  /** Display name as shown (GPT-6.2-Sol). */
  label: string;
  /** Effort; absent when the footer says "default". */
  effort?: string;
}

/** Model + effort from a Codex pane capture (ANSI or plain), or null. */
export function parseCodexStatusLine(pane: string): CodexFooterModel | null {
  const lines = pane.replace(ANSI_RE, '').split('\n');
  // The footer is near the bottom; scan upwards a few lines only.
  for (let i = lines.length - 1, seen = 0; i >= 0 && seen < 12; i--) {
    const line = lines[i].replace(/\s+$/, '');
    if (!line) continue;
    seen++;
    // The /model menu's key hints ("enter default · s session · esc back").
    if (/^\s*enter \S+ · .*\besc back$/.test(line)) continue;
    const m = FOOTER_RE.exec(line);
    if (!m) continue;
    const effort = m[2];
    if (effort !== 'default' && !ALLOWED_EFFORTS.includes(effort)) continue;
    return { label: m[1].trim(), ...(effort !== 'default' ? { effort } : {}) };
  }
  return null;
}
