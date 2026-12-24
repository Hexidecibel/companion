/**
 * Answer a question / approval / start-up prompt in a session with the
 * daemon's send_choice request. Shared by SessionView, ConciergeView and the
 * Mission Control tiles so they all send the same payload.
 */
import { connectionManager } from './ConnectionManager';

export interface ChoiceData {
  selectedIndices: number[];
  optionCount: number;
  multiSelect: boolean;
  otherText?: string;
  promptKind?: 'trust';
  /**
   * Labels of the tapped options: the daemon answers the on-screen row with
   * that label (never positional) or refuses with stale_prompt.
   */
  selectedLabels?: string[];
  /** Live AskUserQuestion: go to the previous / next question instead of answering. */
  navigate?: 'back' | 'next';
  /** Live AskUserQuestion: the user's explicit Submit (may confirm the review screen). */
  submit?: boolean;
  /** Signature of the live box the card showed; a changed box is refused (stale_prompt). */
  expectSignature?: string;
}

export interface SendChoiceTarget {
  serverId: string;
  sessionId: string;
  tmuxSessionName?: string;
  /** The prompt signature the user saw; the daemon refuses if the prompt changed. */
  expectSignature?: string;
}

export type SendChoiceResult =
  | { ok: true }
  | { ok: false; reason: 'stale' | 'offline' | 'error'; error?: string; message?: string };

/** The daemon's error string when expectSignature no longer matches. */
export const STALE_PROMPT_ERROR = 'stale_prompt';

export function buildSendChoicePayload(choice: ChoiceData, target: SendChoiceTarget): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    ...choice,
    sessionId: target.sessionId,
    tmuxSessionName: target.tmuxSessionName || target.sessionId,
  };
  if (target.expectSignature) payload.expectSignature = target.expectSignature;
  return payload;
}

function isStale(error: unknown): boolean {
  // prompt_gone: the box was answered or closed in the terminal meanwhile.
  return typeof error === 'string' && /stale|prompt_gone/i.test(error);
}

export async function sendChoice(choice: ChoiceData, target: SendChoiceTarget): Promise<SendChoiceResult> {
  const conn = connectionManager.getConnection(target.serverId);
  if (!conn?.isConnected()) return { ok: false, reason: 'offline' };
  try {
    const response = await conn.sendRequest('send_choice', buildSendChoicePayload(choice, target));
    if (response.success) return { ok: true };
    const message = (response.payload as { message?: unknown } | undefined)?.message;
    return {
      ok: false,
      reason: isStale(response.error) ? 'stale' : 'error',
      error: response.error,
      ...(typeof message === 'string' && message ? { message } : {}),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: isStale(message) ? 'stale' : 'error', error: message };
  }
}

/** What to tell the user about an answer that was not given. */
export function describeChoiceFailure(r: Extract<SendChoiceResult, { ok: false }>): string {
  if (r.reason === 'offline') return 'Not answered: this server is not connected right now.';
  if (r.reason === 'stale')
    return (r.error === STALE_PROMPT_ERROR && r.message) || 'Not answered: the prompt in the terminal changed or is gone. Nothing was pressed.';
  if (r.error === 'Request timeout' || r.error === 'Connection lost')
    return 'No reply to your answer. Check the terminal before you answer again.';
  if (!r.message) return 'Not answered: the session could not be reached.';
  // It may have been answered (choice_unclear), or the message says so itself.
  return r.error === 'choice_unclear' || /^Not answered\b/.test(r.message) ? r.message : `Not answered: ${r.message}`;
}
