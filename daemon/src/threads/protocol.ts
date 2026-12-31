// --- threads protocol v1 ---
/**
 * Codex-app style threads (parent / child sessions, titles, projects).
 * Mirrored byte for byte by web/src/types/threads.ts (mirror test): change
 * both or neither, only add optional fields.
 */

/** Optional thread facts on a get_server_summary session (newer daemons). */
export interface SessionThreadInfo {
  /** tmux session name of the session that created this one (create_thread). */
  parentId?: string;
  /** Title set with set_thread_title / create_thread. */
  title?: string;
  /** Project the session belongs to (main repo root based id). */
  projectId?: string;
  projectName?: string;
  /** Created by create_thread and its Codex thread id is not known yet. */
  pending?: boolean;
}

/** Who is calling (sent by the codex-app MCP server; the daemon resolves it). */
export interface ThreadCallerHint {
  /** The MCP server's own pid: the daemon walks its ancestors to a tmux pane. */
  pid?: number;
  /** Current Codex rollout when supplied by the MCP host. */
  threadId?: string;
  /** TMUX_PANE when the agent passes it to the MCP server. */
  tmuxPane?: string;
  /** Explicit tmux session name (COMPANION_THREAD_SESSION). */
  sessionName?: string;
  /** The MCP server's working directory (fallback for the caller's project). */
  cwd?: string;
}

export interface ThreadCallerInfo {
  /** tmux session name, or null when the caller is not a Companion session. */
  sessionName: string | null;
  threadId: string | null;
  via: 'explicit' | 'pid' | 'pane' | 'thread' | 'none';
  cwd?: string;
  projectId?: string;
  profileId?: string;
}

export interface ThreadProject {
  id: string;
  name: string;
  label?: string;
  /** Main repo root (worktrees are grouped under it), else the folder itself. */
  sourceFolder: string;
  /** Other working folders seen in this project (worktrees, subfolders). */
  folders: string[];
  isGit: boolean;
  /** The calling chat's own project. */
  isCurrent: boolean;
  threadCount: number;
}

export type ThreadStatus =
  | 'pending'
  | 'idle'
  | 'working'
  | 'waiting'
  | 'error'
  | 'archived'
  | 'failed';

/** What a 'waiting' thread waits for: a prompt on its screen, or just the next message ('input'). */
export type ThreadWaitingFor = 'approval' | 'choice' | 'trust' | 'input';

export interface ThreadInfo {
  /** Codex thread (rollout) id when known, else "tmux:<sessionName>". */
  id: string;
  /** Codex thread id, null until its first rollout is mapped. */
  threadId: string | null;
  sessionName: string;
  title: string;
  /** True when the title was set explicitly (not the folder-based default). */
  titleSet: boolean;
  projectId: string | null;
  projectName: string | null;
  cwd: string;
  /** Parent session (tmux name) and its thread id when known. */
  parentSessionName: string | null;
  parentThreadId: string | null;
  archived: boolean;
  pending: boolean;
  status: ThreadStatus;
  /** Only while status is 'waiting'. */
  waitingFor?: ThreadWaitingFor;
  agent: string;
  profileId?: string;
  createdAt?: number;
  lastActivity?: number;
  isCaller: boolean;
  /** create_thread failure (status 'failed'). */
  error?: string;
}

export interface ThreadsListProjectsRequest {
  caller?: ThreadCallerHint;
}
export interface ThreadsListProjectsResult {
  caller: ThreadCallerInfo;
  projects: ThreadProject[];
}

export interface ThreadsListRequest {
  caller?: ThreadCallerHint;
  /** Project id, name, label or folder; omit for every project. */
  project?: string;
  /** Include archived (ended) threads. Default true. */
  includeArchived?: boolean;
  /** 'codex' (default) or 'all' agents. */
  agent?: 'codex' | 'all';
}
export interface ThreadsListResult {
  caller: ThreadCallerInfo;
  threads: ThreadInfo[];
  /** Creations still waiting for their Codex thread id (also in threads). */
  pendingCreations: ThreadInfo[];
}

export interface ThreadsCreateRequest {
  caller?: ThreadCallerHint;
  /** Startup prompt typed into the new chat. */
  prompt: string;
  /** Working folder (alias: cwd / workingDirectory). Default: the caller's cwd. */
  commandRoot?: string;
  /** Project id / name / label / folder; must match the folder's project when given. */
  project?: string;
  title?: string;
  /** 'default' = Codex's own approvals; 'bypassPermissions'; omitted = the caller's mode. */
  permissionMode?: 'default' | 'bypassPermissions';
  /** Max wait for the real thread id (ms, default 30000, max 55000). */
  waitMs?: number;
  /** Spawn even when a matching thread exists (pending ones still block). */
  allowDuplicate?: boolean;
  /** Accepted and recorded, not applied (Codex CLI launch has no per-chat model here). */
  model?: string;
}
export interface ThreadsCreateResult {
  /** created: new chat with its thread id; pending: spawned, id not known yet;
   *  existing: a matching chat / pending creation already existed (nothing spawned). */
  result: 'created' | 'pending' | 'existing';
  thread: ThreadInfo;
  /** Settings accepted but not applied. */
  ignoredSettings?: string[];
  note?: string;
}

export interface ThreadsSetTitleRequest {
  caller?: ThreadCallerHint;
  /** Thread id, "tmux:<name>" or session name. */
  threadId: string;
  title: string;
}
export interface ThreadsSetTitleResult {
  thread: ThreadInfo;
}

export interface ThreadsSetProjectLabelRequest {
  /** Project id, name or folder. */
  project: string;
  /** Empty string clears it. */
  label: string;
}
// --- end threads protocol ---
