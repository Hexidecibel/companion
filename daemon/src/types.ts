import type { SessionModelState } from './model/protocol';
import type { PermissionMode, PermissionModeState } from './permission-mode/protocol';
import type { SessionAuth } from './profiles/protocol';
import type { HeraldConfigBlock } from './herald/config';
import type { SubagentStatus, SubagentSummary } from './subagents/protocol';
export interface OriginCredential {
  origin: string;
  token: string;
  label?: string;
  capabilities?: { exec?: boolean; dispatch?: boolean; write?: boolean };
  disabled?: boolean;
}

export interface RemoteCapabilitiesConfig {
  enabled: boolean;
  exec?: { enabled: boolean; commandAllowlist?: string[] | null };
  dispatch?: { enabled: boolean };
  write?: { enabled: boolean; roots: string[] };
  requireLoopbackOrTls?: boolean;
  allowedOrigins?: string[];
  origins?: OriginCredential[];
}

export interface ListenerConfig {
  port: number;
  token: string;
  tls?: boolean;
  certPath?: string;
  keyPath?: string;
  remoteCapabilities?: RemoteCapabilitiesConfig;
}

export interface DaemonConfig {
  // Legacy single-listener fields (for backward compatibility)
  port?: number;
  token?: string;
  tls?: boolean;
  certPath?: string;
  keyPath?: string;
  // New multi-listener support
  listeners: ListenerConfig[];
  // Other config
  tmuxSession: string;
  codeHome: string;
  /** Codex CLI home (config `codex_home`); default $CODEX_HOME, beside code_home, ~/.codex. */
  codexHome?: string;
  mdnsEnabled: boolean;
  fcmCredentialsPath?: string;
  pushDelayMs: number;
  autoApproveTools: string[];
  git: boolean;
  // Anthropic Admin API key for fetching organization usage (sk-ant-admin-...)
  anthropicAdminApiKey?: string;
  // Additional allowed paths for file access (merged with defaults: homeDir, /tmp, /var/tmp)
  allowedPaths?: string[];
  // Override for the concierge directory (containing .mcp.json.template). If unset,
  // the daemon walks up from its install dir to find <repo>/concierge.
  concierge_dir?: string;
  // Herald conversational front layer (raw snake_case block; see herald/config.ts).
  herald?: HeraldConfigBlock;
  // Subagent tracking: enabled (default true); discovery 'watch' (default, fs.watch +
  // incremental tails) or 'legacy' (the old chokidar watcher, one release only).
  subagents?: { enabled?: boolean; discovery?: 'watch' | 'legacy' };
  // Display name (mDNS, pairing). Default: "Companion on <hostname>".
  name?: string;
  // Device pairing (pairing/manager.ts). Default on; code pairing only from
  // loopback / LAN / tailnet unless pairingAllowPublic.
  pairing?: boolean;
  pairingAllowPublic?: boolean;
  // First-run wizard (setup/). false = setup mode; absent = an existing install (complete).
  setupComplete?: boolean;
  // Folders new sessions may start in (absolute; set by the setup wizard).
  projectRoots?: string[];
}

export interface FeedbackOption {
  key: string; // "0", "1", "2", "3"
  label: string; // "Dismiss", "Bad", "Fine", "Good"
}

export interface FeedbackPrompt {
  question: string;
  options: FeedbackOption[];
}

export interface QuestionOption {
  label: string;
  description: string;
  /** For multi-select (checkbox) prompts: whether this option is currently checked
   *  in the live terminal capture. Undefined for single-select prompts. */
  selected?: boolean;
}

/**
 * A multiple-choice selector detected in raw terminal output (e.g. Claude Code's
 * "❯ 1. Yes / 2. No" box). Surfaced to the client so it can render tappable options
 * in terminal mode. Only sent when the prompt is currently active near the tail of
 * the captured pane.
 */
export interface TerminalChoicePrompt {
  question: string;
  /** Short title/header rendered above the question, when one is detectable. */
  header?: string;
  options: { label: string; description?: string; selected?: boolean }[];
  /** True when the selector is a multi-select (checkbox) list, e.g. an AskUserQuestion
   *  multiSelect question. Drives how the response is injected (toggles + submit). */
  multiSelect?: boolean;
  /**
   * 'trust': the agent's start-up "Trust this folder?" prompt (agents/trust.ts).
   * Only the user answers it: never babysit, auto-approval or Herald.
   */
  kind?: 'trust';
  /** kind 'trust': where its rows are on screen (daemon only: the keys come from it). */
  trustLayout?: TrustLayout;
  /**
   * Claude Code's AskUserQuestion picker, read by agents/claude/auq-box.ts:
   * which screen, tabs, the Other row, cursor. `options` then holds only the
   * real options (never "Type something" / "Chat about this").
   */
  auq?: ClaudeAuqState;
  /** A confirmation box of Claude Code's auto mode (agents/claude/auto-mode-box.ts). */
  autoMode?: AutoModeBox;
  /** An ordinary permission box (agents/claude/approval-box.ts): what it is about. */
  approval?: ApprovalBox;
  /**
   * Hash of everything the box says above its question. Part of the signature:
   * boxes about different commands have the same question and rows.
   */
  identity?: string;
  /** Number of this box in Claude Code's queue ("2 of 3"), when it shows one. */
  position?: number;
  /**
   * Which box it is, of those that look the same (box-appearance.ts). `id` is part of
   * the signature; `episode` stays the same while it is one request, so it is notified
   * once; `repeat`: it looks like the box right before it.
   */
  appearance?: { id: string; episode: string; repeat?: boolean };
  /**
   * A text field is open in a permission box, a digit would be typed into it: the
   * plan's "Tell Claude what to change", or a row being amended ("tab").
   */
  textField?: 'plan' | 'amend';
  /** Columns of a permission box: where its text wraps. */
  width?: number;
}

/** What a permission box asks about, as on screen (line breaks of a wrap included). */
export interface ApprovalBox {
  /** "Bash command", "Edit file", "Tool use", ... Absent when unreadable. */
  title?: string;
  /** Between the title and the command: a file's path, a description. */
  detail?: string;
  /** The command, diff or plan; for an MCP tool or a web fetch the whole request. */
  command?: string;
  /** Not all of `command` is here: too long to send, or a plan longer than its box. */
  clipped?: boolean;
  /**
   * The box is taller than the terminal: this many of its lines, from the top, are not
   * on screen. `command` is the visible end, unless `fromCall`.
   */
  hiddenLines?: number;
  /** `command` is all of it, from the transcript's only pending call, whose text fits what is on screen. */
  fromCall?: boolean;
  /** Claude Code's remark on the request ("... can't be checked before it runs"). */
  note?: string;
  /** Answers of this box that need typing: only offered in the terminal. */
  terminalOnly?: string[];
  /** Recognized by its wording, but not readable: no options, only the terminal answers it. */
  unreadable?: true;
}

/** Claude Code's auto mode asking the user itself. Answered by label only, and only by the user. */
export interface AutoModeBox {
  /** 'unknown': recognized by its wording or unreadable; no options, only the terminal answers it. */
  kind: 'confirm' | 'unknown';
  /** The command exactly as shown in the box, line breaks of a wrap included. */
  command?: string;
  /** Claude Code blocks the request by itself when the time is up. */
  countdown?: boolean;
  /** Time left on this capture. */
  secondsLeft?: number;
  /** When it runs out (ms epoch; set by the watcher from the capture time). */
  expiresAt?: number;
}

/** Claude Code's "Run anyway?" banner: only the terminal answers it, and it blocks nothing. */
export interface RunAnywayNotice {
  /** As on screen, line breaks of a wrap included. */
  command: string;
}

/** AutoModeBox for the clients. */
export interface AutoConfirmState {
  /** PendingPrompt signature of the box on screen (send_choice.expectSignature). */
  signature: string;
  command?: string;
  /** Claude Code blocks the request by itself then (ms epoch). */
  expiresAt?: number;
  /** The app cannot answer it: "Open terminal to answer". */
  openTerminal?: boolean;
  /** An unreadable box that is not auto mode's: a question, or an ordinary approval. */
  source?: 'question' | 'approval';
}

/** The AskUserQuestion picker's state on screen (Claude Code). */
export interface ClaudeAuqState {
  /** 'review': the "Review your answers / Submit answers / Cancel" screen. */
  screen: 'question' | 'review';
  /** 'ask': the box as Claude Code draws it by 2.1.355 (auq-ask-box.ts); absent = the older one. */
  layout?: 'ask';
  /** A question is up but could not be read with certainty (no options): send it nothing. */
  unreadable?: true;
  /** Pane width (the box divider), for the label wrap rule. */
  width?: number;
  /** One tab per question (multi-select or several questions); absent for one single-select question. */
  tabs?: Array<{ label: string; answered: boolean }>;
  /** 0-based question tab shown; tabs.length = the review (Submit) tab. */
  activeTab?: number;
  /** activeTab read from the highlight (ANSI capture), not guessed. */
  activeTabKnown?: boolean;
  /** Options with a preview panel: no Other row, a digit only moves the cursor. */
  preview?: boolean;
  /** The free-text row: its number, typed text (absent = placeholder), multi-select check. */
  other?: { number: number; text?: string; checked?: boolean };
  /** Multi-select: the row under the options ("Submit" on the last question, else "Next"). */
  submitRow?: 'Submit' | 'Next';
  /** Number of the "Chat about this" row (absent when unnumbered). */
  chatNumber?: number;
  /** Cursor: option index (options.length = the Other row), or the Submit / Chat row. */
  cursor?: number | 'submit' | 'chat';
  /** The Other row has focus and takes typed text (digits are typed, not pressed). */
  textMode?: boolean;
  footer?: string;
  /** Review screen: the answers so far. */
  review?: Array<{ question: string; answer: string }>;
  /** Review screen: "You have not answered all questions". */
  incomplete?: boolean;
  /** Lines inside the box that matched no known part of the layout (contract tests fail on these). */
  unparsed?: string[];
}

/** Rows of a start-up prompt on screen: 0-based, in the agent's own order. */
export interface TrustLayout {
  numbered: boolean;
  yes: number;
  no: number;
  cursor: number;
}

export interface Question {
  question: string;
  header: string;
  options: QuestionOption[];
  multiSelect: boolean;
  /** 'trust': an agent's start-up prompt; option 0 = yes, 1 = no, first line of question = title. */
  kind?: 'trust';
  /** Looks like the request right before it, but is another one: the card says so. */
  newRequest?: boolean;
  /** An ordinary live box: its PendingPrompt signature (send_choice.expectSignature). */
  promptSignature?: string;
  /**
   * Claude Code's AskUserQuestion picker as on screen right now (live card):
   * which question of how many, the review screen, what is already checked or
   * typed. Echo `signature` back in send_choice.expectSignature.
   */
  live?: LiveAuqState;
  /** Auto mode asks for confirmation (countdown, dangerous rm): answered by label. */
  autoConfirm?: AutoConfirmState;
  /** An ordinary permission box: what is being approved. */
  approval?: ApprovalBox;
  /** Free text may answer it (absent on a live box: it may not). */
  allowOther?: boolean;
}

/** The live AskUserQuestion picker, for the chat card (get_highlights). */
export interface LiveAuqState {
  /** PendingPrompt signature of the box on screen (send_choice.expectSignature). */
  signature: string;
  /** 'review': "Review your answers" with Submit answers / Cancel. */
  screen: 'question' | 'review';
  /** 0-based question shown (several questions only). */
  questionIndex?: number;
  questionCount?: number;
  /** One per question: its tab label and whether it holds an answer. */
  tabs?: Array<{ label: string; answered: boolean }>;
  /** Options with a preview panel (no Other row). */
  preview?: boolean;
  /** A free-text "Other" row is offered. */
  allowOther?: boolean;
  /** Text already typed into the Other row in the terminal. */
  otherText?: string;
  /** Multi-select: the Other row is checked. */
  otherChecked?: boolean;
  /** Multi-select on the last question: the row under the options says Submit (else Next). */
  submitRow?: 'Submit' | 'Next';
  /** Review screen: the answers so far. */
  review?: Array<{ question: string; answer: string }>;
  /** Review screen: not every question has an answer. */
  incomplete?: boolean;
}

/** Totals for the current turn (since the user's last message), get_highlights `turn`. */
export interface TurnStats {
  startedAt: number;
  /** The turn's newest message. */
  endedAt: number;
  tools: number;
  /** Distinct files successfully edited. */
  files: number;
}

export interface ConversationMessage {
  id: string;
  type: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  toolCalls?: ToolCall[];
  options?: QuestionOption[];
  questions?: Question[];
  isWaitingForChoice?: boolean;
  multiSelect?: boolean;
  isCompaction?: boolean;
  /** Claude Code session recap (away_summary), rendered as a muted "Recap" card. */
  isRecap?: boolean;
  skillName?: string; // User message is an expanded skill invocation (e.g., "todo", "apk")
  /** Assistant entries: the API stop_reason the CLI recorded (end_turn, tool_use, ...). */
  stopReason?: string;
  /**
   * User entries that start no turn: the user stopped it ('interrupted'), or it
   * ended right on a tool result ('done'). The session is then idle.
   */
  turnEnded?: 'interrupted' | 'done';
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  output?: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  startedAt?: number;
  completedAt?: number;
  /** The tool_result was flagged is_error (non-zero exit, tool error). Status is then 'error'. */
  isError?: boolean;
  /** Refused by a permission check of the agent itself, not by the user. */
  blocked?: ToolBlock;
}

/** Claude Code's auto mode refused the action (transcript toolDenialKind). */
export interface ToolBlock {
  by: 'auto-mode';
  /** Absent when Claude Code gave none. */
  reason?: string;
}

export interface ConversationHighlight {
  id: string;
  type: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  options?: QuestionOption[];
  questions?: Question[];
  isWaitingForChoice?: boolean;
  multiSelect?: boolean;
  toolCalls?: ToolCall[];
  isCompaction?: boolean;
  /** Claude Code session recap (away_summary), rendered as a muted "Recap" card. */
  isRecap?: boolean;
  skillName?: string;
  /** System marker for a slash command the user ran directly in the CLI
   *  (e.g. "/login"), not sent to the model. Content is the marker text. */
  localCommand?: { name: string; args?: string; output?: string; isError?: boolean };
  /** True when this highlight was synthesized from a live terminal capture (e.g. an
   *  active AskUserQuestion selector) rather than parsed from JSONL. */
  liveSourced?: boolean;
  /** Looks like the request right before it, but is another one: the card says so. */
  newRequest?: boolean;
  /** Tool approval: PendingPrompt signature of what `options` answer (send_choice.expectSignature). */
  promptSignature?: string;
  /** Tool approval: the box on screen, as it reads there. */
  approval?: ApprovalBox;
}

export interface ActivityDetail {
  summary: string;
  toolName?: string;
  input?: string;
  output?: string;
  timestamp: number;
}

export interface SessionStatus {
  isRunning: boolean;
  isWaitingForInput: boolean;
  lastActivity: number;
  conversationId?: string;
  projectPath?: string;
  currentActivity?: string;
  recentActivity?: ActivityDetail[];
  feedbackPrompt?: FeedbackPrompt;
  /**
   * The main thread is idle but background agents / shells it started are
   * still running: isWaitingForInput is then false (optional; older clients
   * ignore it and see a working session).
   */
  backgroundWork?: { agents: number; shells: number };
}

export interface TmuxSession {
  id: string;
  name: string;
  projectPath?: string;
  conversationPath?: string;
  lastActivity: number;
  isWaitingForInput: boolean;
  messageCount: number;
  /** True when the session was restored from a persisted snapshot but is no longer in tmux. */
  inactive?: boolean;
  /** Account profile when it is not the agent's default. */
  profileId?: string;
  profileLabel?: string;
  /** What a live Claude session signs in with; absent when unknown. */
  auth?: SessionAuth;
}

export interface WebSocketMessage {
  type: string;
  token?: string;
  payload?: unknown;
  requestId?: string;
}

export interface WebSocketResponse {
  type: string;
  success: boolean;
  payload?: unknown;
  error?: string;
  requestId?: string;
  sessionId?: string; // Session context for validation
  isLocal?: boolean; // Whether connection is from localhost (sent in auth response)
  gitEnabled?: boolean; // Whether git integration is enabled (sent in auth response)
  scope?: 'full' | 'trigger'; // Auth response: 'trigger' = the Herald trigger token (triggers only)
  authKind?: 'device' | 'legacy'; // Auth response: paired-device token or the legacy listener token
  deviceId?: string; // Auth response (device tokens): the paired device id
  daemonId?: string; // Auth response: the daemon's stable public id
  daemonName?: string; // Auth response: the daemon's display name
}

export type PushTokenType = 'fcm' | 'expo' | 'apns';

export interface RegisteredDevice {
  token: string;
  deviceId: string;
  registeredAt: number;
  lastSeen: number;
  /** Missing on rows from older daemons: inferred by deviceTokenType() in push.ts. */
  tokenType?: PushTokenType;
  /** APNs only: which APNs host the token belongs to (default production). */
  apnsEnv?: 'production' | 'sandbox';
  /** Client platform as reported at registration (ios, android, ...). */
  platform?: string;
}

export interface ConversationFile {
  path: string;
  projectPath: string;
  lastModified: number;
}

// Stored tmux session config for recreation
export interface TmuxSessionConfig {
  name: string;
  workingDir: string;
  startCli: boolean;
  lastUsed: number;
  /** `claude --permission-mode` for a recreate: the launch choice, updated by a confirmed switch. */
  permissionMode?: PermissionMode;
  /** What the running process was started with, once a switch changed permissionMode ('default' = no flag). */
  launchPermissionMode?: 'default' | PermissionMode;
  /** When permissionMode was set or confirmed (ms): older transcript records do not count. */
  permissionModeAt?: number;
  /** Coding agent the session was started with when not Claude Code (recreate uses it). */
  agent?: 'claude' | 'codex';
  /** Account profile when not the agent's default (recreate launches under it). */
  profileId?: string;
  /** Model / effort the session runs with (launch choice, updated by a confirmed switch; recreate keeps it). */
  model?: string;
  effort?: string;
  // Git worktree metadata (set when session was created via worktree)
  isWorktree?: boolean;
  mainRepoDir?: string;
  branch?: string;
}

// Dashboard types
export interface SessionSummary {
  id: string; // tmux session name (not JSONL UUID)
  name: string;
  projectPath: string;
  status: 'idle' | 'working' | 'waiting' | 'error';
  lastActivity: number;
  currentActivity?: string;
  tmuxSessionName?: string;
  /** ms epoch when status became 'waiting'; absent otherwise. */
  waitingSince?: number;
  /** Present only while waiting on a prompt. */
  pendingPrompt?: PendingPrompt;
  /** Last assistant text line, trimmed, <=140 chars. */
  lastMessage?: string;
  /** Most recent Claude Code recap of the session (optional). */
  latestRecap?: { text: string; timestamp: string };
  /**
   * Only while waiting: 'needs_you' = a prompt is pending or the finished turn
   * ends by asking the user a question; 'done' = it just finished and reported.
   */
  attention?: SummaryAttention;
  /** Current model + effort (model/protocol.ts); absent when unknown. */
  model?: SessionModelState;
  /** Live Claude permission mode (permission-mode/protocol.ts); absent when unknown. */
  permissionMode?: PermissionModeState;
}

export type SummaryAttention = 'needs_you' | 'done';

/** What a waiting session asks (server summary, Mission Control tiles). */
export interface PendingPrompt {
  kind: 'choice' | 'approval' | 'trust';
  question: string;
  header?: string;
  /** On-screen options when the pane box is known (index = row); else the transcript's (answer by label). */
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
  /** >1 when the agent is asking several questions in one AUQ (tile then shows "Open to answer") */
  questionCount?: number;
  /** Auto mode asks for confirmation (then options may be empty: openTerminal). */
  autoConfirm?: AutoConfirmState;
  /** An ordinary permission box on screen: what is being approved. */
  approval?: ApprovalBox;
  /** Looks like the request right before it, but is another one: the card says so. */
  newRequest?: boolean;
  /** Stable signature of the prompt as on screen; echo back in send_choice.expectSignature */
  signature: string;
}

/** send_choice request payload (the daemon replies choice_sent). */
export interface SendChoiceRequest {
  selectedIndices: number[];
  optionCount: number;
  multiSelect: boolean;
  otherText?: string;
  sessionId?: string;
  tmuxSessionName?: string;
  promptKind?: 'trust';
  /** PendingPrompt.signature the client saw; a changed prompt replies stale_prompt. */
  expectSignature?: string;
  /**
   * Labels of the tapped options. The daemon resolves them against the options
   * on screen now (never positional); unknown or ambiguous -> stale_prompt.
   */
  selectedLabels?: string[];
  /** Live AskUserQuestion: move to the previous / next question instead of answering. */
  navigate?: 'back' | 'next';
  /** Live AskUserQuestion: the user's explicit Submit (may confirm the review screen). */
  submit?: boolean;
}

/**
 * Where a live AskUserQuestion answer left the picker (choice_sent.payload.outcome):
 * answered (gone), next_question, review (waiting for Submit), submitted,
 * cancelled, navigated.
 */
export type ChoiceOutcome =
  | 'answered'
  | 'next_question'
  | 'review'
  | 'submitted'
  | 'cancelled'
  | 'navigated';

export interface ServerSummary {
  sessions: SessionSummary[];
  totalSessions: number;
  waitingCount: number;
  workingCount: number;
}

// Usage tracking types
export interface SessionUsage {
  sessionId: string;
  sessionName: string;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheCreationTokens: number;
  totalCacheReadTokens: number;
  messageCount: number;
  // Current context window size (from most recent message)
  currentContextTokens: number;
}

export interface UsageStats {
  sessions: SessionUsage[];
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheCreationTokens: number;
  totalCacheReadTokens: number;
  periodStart: number;
  periodEnd: number;
}

// Sub-agent tracking types
export interface SubAgent {
  agentId: string;
  slug: string;
  sessionId: string;
  status: 'running' | 'completed' | 'error';
  startedAt: number;
  completedAt?: number;
  description?: string;
  subagentType?: string;
  messageCount: number;
  lastActivity: number;
  currentActivity?: string;
  /** Detailed status (newer daemons): starting / running / waiting_child / done / ... */
  state?: SubagentStatus;
  /** Spawning agent when nested (newer daemons). */
  parentAgentId?: string;
  /** Nesting depth, 1 = dispatched by the main thread (newer daemons). */
  depth?: number;
  /** Compact tracker state (newer daemons). */
  summary?: SubagentSummary;
}

export interface AgentTree {
  sessionId: string;
  agents: SubAgent[];
  totalAgents: number;
  runningCount: number;
  completedCount: number;
}

// OAuth Usage Dashboard types
export interface OAuthUsageWindow {
  utilization: number;
  resets_at: string;
}

export interface OAuthExtraUsage {
  is_enabled: boolean;
  monthly_limit: number | null;
  used_credits: number | null;
  utilization: number | null;
}

export interface UsageDashboardData {
  available: boolean;
  subscriptionType?: string;
  rateLimitTier?: string;
  fiveHour?: OAuthUsageWindow | null;
  sevenDay?: OAuthUsageWindow | null;
  sevenDayOpus?: OAuthUsageWindow | null;
  sevenDaySonnet?: OAuthUsageWindow | null;
  sevenDayCowork?: OAuthUsageWindow | null;
  extraUsage?: OAuthExtraUsage | null;
}

// Notification event types (no longer includes text_match)
export type NotificationEventType =
  /** The session needs the user: a prompt (approval, AskUserQuestion, trust) or a question. Can push. */
  | 'needs_input'
  /** A turn finished ("done"): in-app only unless pushOnDone. */
  | 'waiting_for_input'
  | 'error_detected'
  | 'session_completed'
  | 'worker_waiting'
  | 'worker_error'
  | 'work_group_ready'
  | 'usage_warning';

// Escalation config — replaces NotificationRule system
export interface EscalationConfig {
  events: {
    needs_input: boolean;
    waiting_for_input: boolean;
    error_detected: boolean;
    session_completed: boolean;
    worker_waiting: boolean;
    worker_error: boolean;
    work_group_ready: boolean;
    usage_warning: boolean;
  };
  pushDelaySeconds: number; // default: 45 (grace delay). 0 = immediate push
  rateLimitSeconds: number; // default: 60. Backstop: min time between PUSHES per session (in-app never blocked)
  /** Push when a turn merely finishes ("done"), not only when it needs you. Default false. */
  pushOnDone: boolean;
  /** How long typing into a session keeps its auto bell armed (minutes). */
  bellAutoWindowMinutes: number;
  quietHours: {
    enabled: boolean;
    start: string; // "HH:MM"
    end: string; // "HH:MM"
  };
  usageThresholds: number[]; // default: [50, 75, 90]. Utilization % thresholds for warnings
}

export const DEFAULT_ESCALATION_CONFIG: EscalationConfig = {
  events: {
    needs_input: true,
    waiting_for_input: true,
    error_detected: true,
    session_completed: false,
    worker_waiting: true,
    worker_error: true,
    work_group_ready: true,
    usage_warning: true,
  },
  pushDelaySeconds: 45,
  rateLimitSeconds: 60,
  pushOnDone: false,
  bellAutoWindowMinutes: 120,
  quietHours: {
    enabled: false,
    start: '22:00',
    end: '08:00',
  },
  usageThresholds: [50, 75, 90],
};

// Pending event — tracks an unacknowledged notification awaiting push escalation
export interface PendingEvent {
  id: string;
  sessionId: string;
  sessionName: string;
  eventType: NotificationEventType;
  preview: string;
  createdAt: number;
  pushScheduledAt: number; // createdAt + pushDelaySeconds*1000
  pushSent: boolean;
  acknowledgedAt?: number;
}

export interface NotificationHistoryEntry {
  id: string;
  timestamp: number;
  eventType: NotificationEventType;
  sessionId?: string;
  sessionName?: string;
  preview: string;
  tier: 'browser' | 'push' | 'both';
  acknowledged: boolean;
}

export interface PersistedNotificationState {
  /** Bumped by load-time migrations (absent = 1). */
  schemaVersion?: number;
  escalation: EscalationConfig;
  devices: RegisteredDevice[];
  /** Sessions whose bell is off (kept for older daemons; sessionBells wins). */
  mutedSessions: string[];
  sessionBells?: Record<string, SessionBell>;
}

/**
 * Per-session push bell. off: no notifications at all. on: push whenever it
 * needs you. auto (default): push only while armed, i.e. within the auto
 * window after you last typed into the session.
 */
export type SessionBellMode = 'off' | 'on' | 'auto';
export interface SessionBell {
  mode: SessionBellMode;
  /** auto: epoch ms until which the bell is armed. */
  armedUntil?: number;
}

// Archive types for compacted conversations
export interface CompactionEvent {
  sessionId: string;
  sessionName: string;
  projectPath: string;
  summary: string;
  timestamp: number;
}

// Task tracking types (from TaskCreate/TaskUpdate tools)
export interface TaskItem {
  id: string;
  subject: string;
  description: string;
  status: 'pending' | 'in_progress' | 'completed';
  activeForm?: string;
  owner?: string;
  blockedBy?: string[];
  blocks?: string[];
  createdAt: number;
  updatedAt: number;
}

// Code review types (file changes extracted from session)
/** @deprecated Legacy get_session_diff shape; use the review protocol (ReviewEdit / ReviewFileChange). */
export interface FileChange {
  path: string;
  action: 'write' | 'edit';
  timestamp: number;
}

// Work Group types (parallel /work orchestration)
export interface WorkerQuestion {
  text: string;
  options?: { label: string }[];
  timestamp: number;
}

export interface WorkerSession {
  id: string;
  sessionId: string; // Conversation session ID (encoded path)
  tmuxSessionName: string;
  taskSlug: string;
  taskDescription: string;
  branch: string; // Git branch: parallel/<slug>
  worktreePath: string; // Absolute path to worktree directory
  status: 'spawning' | 'working' | 'waiting' | 'completed' | 'error';
  commits: string[];
  startedAt: number;
  completedAt?: number;
  lastActivity?: string; // Current activity text
  lastQuestion?: WorkerQuestion;
  error?: string;
}

export interface WorkGroup {
  id: string;
  name: string;
  foremanSessionId: string;
  foremanTmuxSession: string;
  status: 'active' | 'merging' | 'completed' | 'failed' | 'cancelled';
  workers: WorkerSession[];
  createdAt: number;
  completedAt?: number;
  planFile?: string;
  mergeCommit?: string;
  error?: string;
}

export * from './review/protocol';
