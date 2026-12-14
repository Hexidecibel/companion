// --- model protocol v1 ---
/**
 * Per-session model + effort. Mirrored byte for byte by web/src/types/model.ts.
 *
 * Requests: `get_model_options` (ModelOptionsRequest) -> ModelOptionsResponse;
 * `set_session_model` (SetSessionModelRequest) -> SetSessionModelResponse.
 * Session-scoped event `session_model` (SessionModelEvent) when a session's
 * model state changes (switch applied / queued / cancelled, new turn).
 * Optional fields elsewhere: `model` + `effort` on create_tmux_session;
 * `model` (SessionModelState) on summary sessions.
 */

export type ModelAgent = 'claude' | 'codex';

/** Where the current state came from. */
export type ModelStateSource = 'transcript' | 'switch' | 'launch' | 'pane';

/** A switch waiting for the session to go idle. */
export interface PendingModelSwitch {
  model?: string;
  effort?: string;
  /** Display label of the pending model. */
  label?: string;
  /** Epoch ms when the request expires. */
  expiresAt: number;
}

export interface SessionModelState {
  /** Model id (e.g. claude-opus-5-5, gpt-6.2-sol); absent = CLI default. */
  id?: string;
  /** Display label ("Opus 5.5", "Default"). */
  label: string;
  /** Effort level; absent = the model's default. */
  effort?: string;
  source?: ModelStateSource;
  pending?: PendingModelSwitch;
}

export interface ModelOption {
  /** Value to send (alias or slug). */
  id: string;
  label: string;
  /** Allowed effort levels for this model (may be empty). */
  efforts: string[];
  defaultEffort?: string;
  /** main = quick-select list; overflow = "More". */
  section?: 'main' | 'overflow';
}

/**
 * A session's options + state (sessionId), or the launch choices of a new
 * session (no sessionId: agent + optional profileId; current is null).
 */
export interface ModelOptionsRequest {
  sessionId?: string;
  agent?: ModelAgent;
  profileId?: string;
}

export interface ModelOptionsResponse {
  agent: ModelAgent;
  models: ModelOption[];
  /** Extra effort values the CLI accepts for any model ('auto', 'default'). */
  extraEfforts?: string[];
  current: SessionModelState | null;
  /** Mid-session switching supported for this session. */
  canSwitch: boolean;
  /** Short note for the sheet. */
  note?: string;
}

export interface SetSessionModelRequest {
  sessionId: string;
  model?: string;
  effort?: string;
  /** Queue the switch until the session is idle instead of refusing. */
  whenIdle?: boolean;
  /** Cancel a queued switch. */
  cancel?: boolean;
}

export type SetSessionModelOutcome =
  | 'applied'
  | 'queued'
  | 'unchanged'
  | 'cancelled'
  | 'refused'
  | 'not_applied';

export type SetSessionModelReason =
  | 'busy'
  | 'prompt'
  | 'draft'
  | 'typing'
  | 'unsupported'
  | 'not_verified'
  | 'no_session'
  | 'invalid';

export interface SetSessionModelResponse {
  outcome: SetSessionModelOutcome;
  reason?: SetSessionModelReason;
  /** The CLI's own text (errors) or a human explanation. */
  message?: string;
  state?: SessionModelState | null;
}

/** Global event (payload SessionModelEvent): a session's model / effort / pending switch changed. */
export const SESSION_MODEL_EVENT = 'session_model';

export interface SessionModelEvent {
  sessionId: string;
  state: SessionModelState | null;
}
// --- end model protocol ---
