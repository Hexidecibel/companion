/**
 * Model + effort as recorded in a transcript, fed line by line by the
 * transcript accumulators (parser.ts ConversationAccumulator, Codex
 * CodexAccumulator).
 *
 * Claude: every real assistant entry carries `message.model` and top-level
 * `effort` (skip the `<synthetic>` model). A typed `/model` / `/effort` is
 * recorded as a user (or system local_command) entry whose
 * `<local-command-stdout>` says "Set model to `Sonnet 5.5` ..." / "Set effort
 * level to high ..." / "Effort level set to auto": a switch that takes effect
 * on the next turn (`switched`), cleared by the next assistant entry.
 * Codex: `turn_context.payload` (model, effort or
 * collaboration_mode.settings.reasoning_effort; null = default) and
 * `event_msg` thread_settings_applied (thread_settings.model).
 */

import { transcriptMode } from '../permission-mode/modes';
import type { PermissionMode } from '../permission-mode/protocol';

export interface TranscriptModelState {
  /** Model id of the last turn. */
  model?: string;
  /** Effort of the last turn (absent / null = default). */
  effort?: string;
  /** Epoch ms of the entry that set model/effort. */
  at?: number;
  /** A /model or /effort applied after the last turn (Claude). */
  switched?: { modelLabel?: string; effort?: string; at: number };
}

/** The last permission mode a Claude transcript recorded. */
export interface TranscriptPermissionMode {
  mode: PermissionMode;
  /** Bumped by every record: a later value is newer. */
  seq: number;
  /** When (ms): the record's own time, else that of the last entry before it. */
  at?: number;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

function tsOf(entry: Rec): number {
  const t = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : NaN;
  return Number.isFinite(t) ? t : Date.now();
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((b) => (isRec(b) && typeof b.text === 'string' ? b.text : '')).join('\n');
  }
  return '';
}

const STDOUT_RE = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/;

/** What a /model or /effort output line applied, or null (exported for the switcher). */
export function parseSwitchOutput(text: string): { modelLabel?: string; effort?: string } | null {
  const t = text.replace(/`/g, '').trim();
  let m = /^Set model to (.+?)(?: and saved\b.*| \(.*\))?$/m.exec(t);
  if (m) return { modelLabel: m[1].trim() };
  m = /^Set effort level to ([a-z]+)\b/m.exec(t);
  if (m) return { effort: m[1] };
  m = /^Effort level set to ([a-z]+)\b/m.exec(t);
  if (m) return { effort: m[1] };
  return null;
}

export class ClaudeModelTracker {
  private st: TranscriptModelState = {};

  add(entry: unknown): void {
    if (!isRec(entry)) return;
    const type = entry.type;
    const msg = isRec(entry.message) ? entry.message : undefined;
    if (type === 'assistant' && msg) {
      const model = str(msg.model);
      if (!model || model === '<synthetic>') return;
      const effort = str(entry.effort) ?? str(entry.perTurnEffort);
      this.st = { model, ...(effort ? { effort } : {}), at: tsOf(entry) };
      return;
    }
    if (type !== 'user' && type !== 'system') return;
    const text =
      type === 'system' ? textOf(entry.content) || textOf(msg?.content) : textOf(msg?.content);
    if (!text.includes('<local-command-stdout>')) return;
    const out = STDOUT_RE.exec(text);
    const applied = out ? parseSwitchOutput(out[1]) : null;
    if (!applied) return;
    const prev = this.st.switched;
    this.st = {
      ...this.st,
      switched: {
        ...(prev ?? {}),
        ...applied,
        at: tsOf(entry),
      },
    };
  }

  state(): TranscriptModelState | null {
    return this.st.model || this.st.switched ? { ...this.st } : null;
  }
}

/**
 * `{"type":"permission-mode","permissionMode":...}` entries and the
 * `permissionMode` user entries carry. Written with the next turn, not when
 * Shift+Tab is pressed in an idle session.
 */
export class ClaudePermissionModeTracker {
  private st: TranscriptPermissionMode | null = null;
  private lastAt: number | undefined;

  add(entry: unknown): void {
    if (!isRec(entry) || entry.isSidechain === true) return;
    const at = Date.parse(str(entry.timestamp) ?? '');
    if (!Number.isNaN(at)) this.lastAt = at;
    if (entry.type !== 'permission-mode' && entry.type !== 'user') return;
    const mode = transcriptMode(entry.permissionMode);
    if (!mode) return;
    this.st = {
      mode,
      seq: (this.st?.seq ?? 0) + 1,
      ...(this.lastAt !== undefined ? { at: this.lastAt } : {}),
    };
  }

  state(): TranscriptPermissionMode | null {
    return this.st;
  }
}

export class CodexModelTracker {
  private st: TranscriptModelState = {};

  add(rec: unknown): void {
    if (!isRec(rec) || !isRec(rec.payload)) return;
    const p = rec.payload;
    if (rec.type === 'turn_context') {
      const settings =
        isRec(p.collaboration_mode) && isRec(p.collaboration_mode.settings)
          ? p.collaboration_mode.settings
          : {};
      const model = str(p.model) ?? str(settings.model);
      const effort = str(p.effort) ?? str(settings.reasoning_effort);
      if (!model) return;
      this.st = { model, ...(effort ? { effort } : {}), at: tsOf(rec) };
      return;
    }
    if (
      rec.type === 'event_msg' &&
      p.type === 'thread_settings_applied' &&
      isRec(p.thread_settings)
    ) {
      const ts = p.thread_settings;
      const model = str(ts.model);
      if (!model) return;
      const settings =
        isRec(ts.collaboration_mode) && isRec(ts.collaboration_mode.settings)
          ? ts.collaboration_mode.settings
          : {};
      const effort = str(settings.reasoning_effort);
      this.st = { model, ...(effort ? { effort } : {}), at: tsOf(rec) };
    }
  }

  state(): TranscriptModelState | null {
    return this.st.model ? { ...this.st } : null;
  }
}
