import type { SubagentStatus, SubagentSummary } from './subagents';
import type { SessionThreadInfo } from './threads';
import type { SessionModelState } from './model';
import type { PermissionModeState } from './permissionMode';
import type { SessionAuth } from './profiles';
export interface Server {
  id: string;
  name: string;
  host: string;
  port: number;
  token: string;
  useTls: boolean;
  enabled?: boolean;
  sshUser?: string;
  parallelWorkersEnabled?: boolean;
  certFingerprint?: string;
  /** The daemon's stable public id (pairing / mDNS), when known. */
  daemonId?: string;
  /** This device's id on that daemon (paired-device token). */
  deviceId?: string;
  /** 'device' = per-device token from pairing; 'legacy' / absent = the server token. */
  authKind?: 'device' | 'legacy';
}

export interface ConnectionState {
  status: 'disconnected' | 'connecting' | 'connected' | 'error' | 'reconnecting';
  error?: string;
  lastConnected?: number;
  reconnectAttempts: number;
  /**
   * Set (epoch ms) right after a previously-live connection dropped or the app
   * resumed: until then the UI keeps showing it as connected (no "Reconnecting"
   * flash for a reconnect that finishes within a second or two). Cleared, with
   * a state notification, when it expires or the connection is back.
   */
  quietUntil?: number;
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
  sessionId?: string;
}

// Conversation types

export interface QuestionOption {
  label: string;
  description: string;
  /** Live multi-select card: already checked in the terminal. */
  selected?: boolean;
}

/**
 * A multiple-choice selector detected in raw terminal output (e.g. Claude Code's
 * "❯ 1. Yes / 2. No" box). Surfaced so terminal mode can render tappable options.
 */
export interface TerminalChoicePrompt {
  question: string;
  /** Short title/header rendered above the question, when one is detectable. */
  header?: string;
  options: { label: string; description?: string }[];
  /** True when the selector is a multi-select (checkbox) list, e.g. an
   *  AskUserQuestion multiSelect question. */
  multiSelect?: boolean;
  kind?: 'trust';
  approval?: ApprovalBox;
  /** Looks like the request right before it, but is another one: the card says so. */
  newRequest?: boolean;
  /** Which prompt it is (send_choice.expectSignature); absent from an older daemon. */
  signature?: string;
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
  /** The box is taller than the terminal: this many of its lines, from the top, are not on screen. */
  hiddenLines?: number;
  /** `command` is all of it, from the only pending tool call, whose text fits what is on screen. */
  fromCall?: boolean;
  /** Claude Code's remark on the request ("... can't be checked before it runs"). */
  note?: string;
  /** Answers of this box that need typing: only offered in the terminal. */
  terminalOnly?: string[];
  /** Recognized by its wording, but not readable: no options, only the terminal answers it. */
  unreadable?: true;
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
  /** An ordinary live box: its signature (send_choice.expectSignature). */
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
  /** Free text may answer it (absent: it may not). */
  allowOther?: boolean;
}

/** Claude Code's "Run anyway?" banner: only the terminal answers it, and it blocks nothing. */
export interface RunAnywayNotice {
  /** As on screen, line breaks of a wrap included. */
  command: string;
}

/** Auto mode's confirmation box in the terminal. */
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
  /**
   * With openTerminal, in get_highlights only: the plain text of the box as on screen.
   * To read, never to answer from.
   */
  visibleText?: string;
  /** The beginning of the box may not be in `visibleText`. */
  topMayBeMissing?: boolean;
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
  /** Auto mode refused the action. */
  blocked?: ToolBlock;
}

/** Claude Code's auto mode refused the action (transcript toolDenialKind). */
export interface ToolBlock {
  by: 'auto-mode';
  /** Absent when Claude Code gave none. */
  reason?: string;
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
  isPending?: boolean; // Optimistic sent message not yet confirmed by JSONL
  skillName?: string; // User message is an expanded skill invocation (e.g., "todo", "apk")
  localCommand?: { name: string; args?: string; output?: string; isError?: boolean }; // Slash command run directly in the CLI (system marker)
  liveSourced?: boolean; // Synthesized from a live terminal capture (e.g. active AskUserQuestion), not JSONL
  /** Looks like the request right before it, but is another one: the card says so. */
  newRequest?: boolean;
  /** Tool approval: signature of what `options` answer (send_choice.expectSignature). */
  promptSignature?: string;
  /** Tool approval: the box on screen, as it reads there. */
  approval?: ApprovalBox;
}

// Feedback prompt types (CLI session rating)

export interface FeedbackOption {
  key: string;    // "0", "1", "2", "3"
  label: string;  // "Dismiss", "Bad", "Fine", "Good"
}

export interface FeedbackPrompt {
  question: string;
  options: FeedbackOption[];
}

// Session types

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
  /** Main thread idle while background agents / shells run (then isWaitingForInput is false). */
  backgroundWork?: BackgroundWork;
}

/** Background subagents / shells still running after the main thread ended its turn. */
export interface BackgroundWork {
  agents: number;
  shells: number;
}

export interface SessionSummary {
  id: string;
  name: string;
  friendlyName?: string;
  projectPath: string;
  status: 'idle' | 'working' | 'waiting' | 'error';
  lastActivity: number;
  currentActivity?: string;
  tmuxSessionName?: string;
  recentTimestamps?: number[];
  subagentRunning?: number;
  subagentTotal?: number;
  /** True when session was restored from persistence but is no longer running in tmux. */
  inactive?: boolean;
  /** status 'working' because background agents / shells run while the main thread is idle. */
  backgroundWork?: BackgroundWork;
  /** Coding agent in the session when it is not Claude Code (newer daemons). */
  agent?: CodingAgent;
  /** Account profile when it is not the agent's default (newer daemons). */
  profileId?: string;
  profileLabel?: string;
  /** What a live Claude session signs in with; absent when unknown (newer daemons). */
  auth?: SessionAuth;
  /** When the session started waiting on the user (ms epoch; newer daemons). */
  waitingSince?: number;
  /** The question waiting on screen, when the daemon can read it (newer daemons). */
  pendingPrompt?: PendingPrompt;
  /** Last assistant line, truncated (newer daemons). */
  lastMessage?: string;
  /** Most recent Claude Code recap of the session (newer daemons). */
  latestRecap?: { text: string; timestamp: string };
  /**
   * Only while waiting (newer daemons): 'needs_you' = a prompt or a question to
   * the user; 'done' = it finished and reported back. Absent: treat waiting as needs_you.
   */
  attention?: 'needs_you' | 'done';
  /** Codex-app thread facts: parent chat, stored title, project (newer daemons). */
  thread?: SessionThreadInfo;
  /** Model + effort of the session, with any switch waiting for idle (newer daemons). */
  model?: SessionModelState;
  /** Live permission mode of a Claude session (newer daemons). */
  permissionMode?: PermissionModeState;
}

/** A question / approval / start-up prompt waiting on the user (summary field). */
export interface PendingPrompt {
  kind: 'choice' | 'approval' | 'trust';
  question: string;
  header?: string;
  /** On-screen options when the pane box is known (index = row); else the transcript's (answer by label). */
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
  /** More than 1: several questions in one prompt (answer in the session). */
  questionCount?: number;
  /** Auto mode asks for confirmation (then options may be empty: openTerminal). */
  autoConfirm?: AutoConfirmState;
  /** An ordinary permission box on screen: what is being approved. */
  approval?: ApprovalBox;
  /** Looks like the request right before it, but is another one: the card says so. */
  newRequest?: boolean;
  /** Identifies this exact prompt; send_choice expectSignature rejects a stale one. */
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

/** Coding agents a daemon can run and drive. */
export type CodingAgent = 'claude' | 'codex';

export interface ServerSummary {
  sessions: SessionSummary[];
  totalSessions: number;
  waitingCount: number;
  workingCount: number;
}

// Task types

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

export interface TaskSummary {
  tasks: TaskItem[];
  totalCount: number;
  completedCount: number;
  inProgressCount: number;
  pendingCount: number;
}

// Sub-agent types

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

// Tmux types

export interface TmuxSessionInfo {
  name: string;
  created: number;
  attached: boolean;
  windows: number;
  workingDir?: string;
  tagged?: boolean;
}

// Pending attachment for upload (image or any other file type)
export interface PendingAttachment {
  id: string;
  file: File;
  name: string;
  mimeType: string;
  size: number;
  isImage: boolean;
  // Only set for images (object URL for thumbnail preview)
  previewUrl?: string;
}

// Code review types (file changes extracted from session)
/** @deprecated Legacy get_session_diff shape; use ReviewFileChange / ReviewEdit. */
export interface FileChange {
  path: string;
  action: 'write' | 'edit';
  timestamp: number;
  diff?: string;
}

// Work Group types (parallel /work orchestration)

// Scaffold/New Project types
export interface StackTemplate {
  id: string;
  name: string;
  description: string;
  type: 'frontend' | 'backend' | 'fullstack' | 'library' | 'cli';
  icon: string;
  tags: string[];
  fileCount?: number;
  score?: number;
  matchedKeywords?: string[];
}

export interface ProjectConfig {
  name: string;
  description: string;
  location: string;
  stackId: string;
  options: {
    initGit: boolean;
    createGitHubRepo: boolean;
    privateRepo: boolean;
    includeDocker: boolean;
    includeCI: boolean;
    includeLinter: boolean;
    bypassPermissions: boolean;
  };
}

export interface ScaffoldProgress {
  step: string;
  detail?: string;
  progress: number;
  complete: boolean;
  error?: string;
}

export interface ScaffoldResult {
  success: boolean;
  projectPath: string;
  filesCreated: string[];
  error?: string;
}

export interface WorkerQuestion {
  text: string;
  options?: { label: string }[];
  timestamp: number;
}

export interface WorkerSession {
  id: string;
  sessionId: string;
  tmuxSessionName: string;
  taskSlug: string;
  taskDescription: string;
  branch: string;
  worktreePath: string;
  status: 'spawning' | 'working' | 'waiting' | 'completed' | 'error';
  commits: string[];
  startedAt: number;
  completedAt?: number;
  lastActivity?: string;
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

// Active session tracking

export interface ActiveSession {
  serverId: string;
  sessionId: string;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  category: string;
  scope: 'universal' | 'project-specific';
  installed: boolean;
  source?: 'project' | 'global' | 'catalog';
  prerequisites?: string[];
}

// Remote capabilities / audit log types

export interface RemoteCapabilities {
  enabled: boolean;
  exec: boolean;
  dispatch: boolean;
  write: { enabled: boolean; roots: string[] };
}

export interface DaemonCapabilities {
  daemonVersion: string;
  protocolVersion: number;
  remoteCapabilities: RemoteCapabilities;
}

export interface AuditOrigin {
  addr: string;
  clientId: string;
  isLocal: boolean;
  tls: boolean;
  origin: string | null;
}

export interface AuditEntry {
  ts: number;
  origin: AuditOrigin;
  action: string;
  payload?: Record<string, unknown>;
  result: { ok: boolean; [k: string]: unknown };
  durationMs?: number;
}

export interface AuditLogResponse {
  entries: AuditEntry[];
  hasMore: boolean;
}

// Code Review 2.0 protocol (mirror of daemon/src/review/protocol.ts).
export * from './review';
