/**
 * The Codex-app thread tools (list_projects, list_threads,
 * create_thread, set_thread_title, send_message_to_thread) over the local daemon's
 * requests. Inputs are lenient: the Codex desktop app's own schemas are not
 * published, so common spellings are accepted (docs/codex-app-compat.md).
 */

export type DaemonRequest = (type: string, payload: unknown, timeoutMs: number) => Promise<{
  success?: boolean;
  error?: string;
  payload?: unknown;
}>;

export interface CallerHint {
  threadId?: string;
  pid?: number;
  tmuxPane?: string;
  sessionName?: string;
  cwd?: string;
}

const anyProps = { type: 'object', additionalProperties: true } as const;

export const CODEX_APP_TOOLS = [
  {
    name: 'list_projects',
    description:
      'List projects (source folders: a git repo, worktrees grouped under their main repo, or a plain folder) ' +
      'that have chats on this machine. The project of the calling chat is marked isCurrent and listed first; ' +
      'currentProjectId names it.',
    inputSchema: { ...anyProps, properties: {} },
  },
  {
    name: 'list_threads',
    description:
      'List chats (Codex sessions run by Companion), active and archived, with id (the Codex thread id, or ' +
      '"tmux:<session>" while it is not known yet), title, projectId, working folder (cwd), parentThreadId, ' +
      'archived and pending. pendingCreations lists chats whose creation has not finished: never create those again.',
    inputSchema: {
      ...anyProps,
      properties: {
        projectId: { type: 'string', description: 'Only chats of this project (id, name, label or folder).' },
        includeArchived: { type: 'boolean', description: 'Default true.' },
        includeAllAgents: { type: 'boolean', description: 'Also list Claude Code sessions. Default false.' },
      },
    },
  },
  {
    name: 'send_message_to_thread',
    description: 'Send one authorized message to an idle or waiting local Codex thread by exact ID. A successful send does not imply a reply.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['threadId', 'message'],
      properties: { threadId: { type: 'string' }, message: { type: 'string' } },
    },
  },
  {
    name: 'create_thread',
    description:
      'Create a new local chat (a Codex session in tmux) in commandRoot that starts with the given prompt, as a ' +
      'child of the calling chat, in the same project, with the same Codex profile. Waits for the real thread id ' +
      '(result "created"). result "pending" means it was started but the id is not known yet: do NOT retry, call ' +
      'list_threads later. result "existing" means a matching chat or pending creation already exists and nothing was spawned.',
    inputSchema: {
      ...anyProps,
      properties: {
        prompt: { type: 'string', description: 'Startup prompt (aliases: startupPrompt, message, input).' },
        commandRoot: { type: 'string', description: 'Absolute working folder (aliases: cwd, workingDirectory, folder).' },
        projectId: { type: 'string', description: 'Project id, name, label or folder. Default: the caller project.' },
        title: { type: 'string', description: 'Optional title, applied at creation (set_thread_title also works).' },
        settings: {
          type: 'object',
          additionalProperties: true,
          description: 'Optional: permissionMode ("default" | "bypassPermissions"); model is recorded but not applied.',
        },
        waitMs: { type: 'number', description: 'How long to wait for the thread id (default 30000, max 55000).' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'set_thread_title',
    description: 'Set the title of a chat (by its thread id, "tmux:<session>" id, or session name). Shown in Companion.',
    inputSchema: {
      ...anyProps,
      properties: {
        threadId: { type: 'string', description: 'Aliases: thread_id, id, chatId.' },
        title: { type: 'string', description: 'Alias: name.' },
      },
      required: ['threadId', 'title'],
    },
  },
] as const;

type Args = Record<string, unknown>;

export function pickString(args: Args, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = args[k];
    if (typeof v === 'string' && v.trim()) return v;
  }
  return undefined;
}

function pickBool(args: Args, keys: string[]): boolean | undefined {
  for (const k of keys) {
    const v = args[k];
    if (typeof v === 'boolean') return v;
    if (v === 'true') return true;
    if (v === 'false') return false;
  }
  return undefined;
}

const nested = (args: Args, key: string): Args =>
  args[key] && typeof args[key] === 'object' && !Array.isArray(args[key]) ? (args[key] as Args) : {};

export const PROMPT_KEYS = ['prompt', 'startupPrompt', 'startup_prompt', 'initialPrompt', 'message', 'input', 'text'];
export const ROOT_KEYS = ['commandRoot', 'command_root', 'cwd', 'workingDirectory', 'working_directory', 'workingFolder', 'working_folder', 'folder', 'directory', 'path'];
export const PROJECT_KEYS = ['projectId', 'project_id', 'project'];
/**
 * The calling thread. Codex puts it in every tool call's `_meta.threadId`; with
 * its shared app-server the environment is the app-server's, not the chat's.
 */
export function callerThreadId(meta: unknown, env: NodeJS.ProcessEnv): string | undefined {
  const id = meta && typeof meta === 'object' ? (meta as Record<string, unknown>).threadId : undefined;
  return typeof id === 'string' && id.trim() ? id.trim() : env.CODEX_THREAD_ID;
}

export const THREAD_KEYS = ['threadId', 'thread_id', 'id', 'chatId', 'chat_id', 'thread'];
export const TITLE_KEYS = ['title', 'name', 'threadTitle'];

export interface NormalizedCreate {
  payload: Record<string, unknown>;
  ignored: string[];
  error?: string;
}

const KNOWN_CREATE = new Set([...PROMPT_KEYS, ...ROOT_KEYS, ...PROJECT_KEYS, ...TITLE_KEYS, 'settings', 'waitMs', 'wait_ms', 'local', 'location', 'environment', 'mode', 'permissionMode', 'model']);

export function normalizeCreate(args: Args, caller: CallerHint): NormalizedCreate {
  const settings = nested(args, 'settings');
  const prompt = pickString(args, PROMPT_KEYS);
  const ignored: string[] = [];
  const where = pickString(args, ['location', 'environment', 'mode']);
  if (args.local === false || (where && !/^local$/i.test(where.trim()))) {
    return { payload: {}, ignored, error: `Only local chats are supported (got ${where ?? 'local=false'})` };
  }
  if (!prompt) return { payload: {}, ignored, error: 'prompt is required (aliases: startupPrompt, message)' };
  const root = pickString(args, ROOT_KEYS) ?? pickString(settings, ROOT_KEYS);
  const project = pickString(args, PROJECT_KEYS);
  const title = pickString(args, TITLE_KEYS);
  const permissionMode = pickString(args, ['permissionMode']) ?? pickString(settings, ['permissionMode', 'permission_mode']);
  const model = pickString(args, ['model']) ?? pickString(settings, ['model']);
  const waitRaw = args.waitMs ?? args.wait_ms;
  const waitMs = typeof waitRaw === 'number' && Number.isFinite(waitRaw) ? waitRaw : undefined;
  for (const k of Object.keys(settings)) if (!['permissionMode', 'permission_mode', 'model', ...ROOT_KEYS].includes(k)) ignored.push(`settings.${k}`);
  for (const k of Object.keys(args)) if (!KNOWN_CREATE.has(k)) ignored.push(k);
  return {
    payload: {
      caller,
      prompt,
      ...(root ? { commandRoot: root } : {}),
      ...(project ? { project } : {}),
      ...(title ? { title } : {}),
      ...(permissionMode === 'default' || permissionMode === 'bypassPermissions' ? { permissionMode } : {}),
      ...(model ? { model } : {}),
      ...(waitMs !== undefined ? { waitMs } : {}),
    },
    ignored,
  };
}

export interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

const text = (v: unknown, isError = false): ToolResult => ({
  content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

function fail(tool: string, res: { error?: string; payload?: unknown }): ToolResult {
  const detail = (res.payload as { detail?: string; retryAfterMs?: number } | undefined) ?? {};
  return text(
    {
      error: res.error || 'failed',
      ...(detail.detail ? { detail: detail.detail } : {}),
      ...(detail.retryAfterMs ? { retryAfterMs: detail.retryAfterMs } : {}),
      ...(res.error === 'capability_disabled'
        ? { hint: `${tool} needs the Companion daemon's dispatch remote capability (bin/companion enable-remote).` }
        : {}),
    },
    true
  );
}

interface ThreadLike {
  id: string;
  threadId: string | null;
  sessionName: string;
  title: string;
  cwd: string;
  projectId: string | null;
  projectName: string | null;
  parentThreadId: string | null;
  parentSessionName: string | null;
  archived: boolean;
  pending: boolean;
  status: string;
  waitingFor?: string;
  [k: string]: unknown;
}

/** Thread as the tools show it: Codex-app style names first, Companion details after. */
export function presentThread(t: ThreadLike): Record<string, unknown> {
  return {
    id: t.id,
    threadId: t.threadId,
    title: t.title,
    projectId: t.projectId,
    projectName: t.projectName,
    cwd: t.cwd,
    workingFolder: t.cwd,
    parentThreadId: t.parentThreadId,
    archived: t.archived,
    pending: t.pending,
    status: t.status,
    ...(t.waitingFor ? { waitingFor: t.waitingFor } : {}),
    sessionName: t.sessionName,
    ...(t.parentSessionName ? { parentSessionName: t.parentSessionName } : {}),
    ...(t.titleSet !== undefined ? { titleSet: t.titleSet } : {}),
    ...(t.agent ? { agent: t.agent } : {}),
    ...(t.profileId ? { profileId: t.profileId } : {}),
    ...(t.createdAt ? { createdAt: new Date(t.createdAt as number).toISOString() } : {}),
    ...(t.isCaller ? { isCaller: true } : {}),
    ...(t.error ? { error: t.error } : {}),
  };
}

const LIST_TIMEOUT_MS = 20_000;

export async function callCodexAppTool(
  name: string,
  rawArgs: unknown,
  deps: { request: DaemonRequest; caller: CallerHint }
): Promise<ToolResult> {
  const args: Args = rawArgs && typeof rawArgs === 'object' ? (rawArgs as Args) : {};
  const { request, caller } = deps;
  switch (name) {
    case 'list_projects': {
      const res = await request('threads_list_projects', { caller }, LIST_TIMEOUT_MS);
      if (!res.success) return fail(name, res);
      const p = res.payload as { caller: Record<string, unknown>; projects: Array<Record<string, unknown>> };
      return text({
        currentProjectId: (p.caller.projectId as string | undefined) ?? null,
        caller: p.caller,
        projects: p.projects,
      });
    }
    case 'list_threads': {
      const project = pickString(args, PROJECT_KEYS);
      const includeArchived = pickBool(args, ['includeArchived', 'include_archived', 'archived']);
      const all = pickBool(args, ['includeAllAgents', 'include_all_agents']);
      const res = await request(
        'threads_list',
        {
          caller,
          ...(project ? { project } : {}),
          ...(includeArchived !== undefined ? { includeArchived } : {}),
          ...(all ? { agent: 'all' } : {}),
        },
        LIST_TIMEOUT_MS
      );
      if (!res.success) return fail(name, res);
      const p = res.payload as { caller: Record<string, unknown>; threads: ThreadLike[]; pendingCreations: ThreadLike[] };
      return text({
        caller: p.caller,
        threads: p.threads.map(presentThread),
        pendingCreations: p.pendingCreations.map(presentThread),
      });
    }
    case 'send_message_to_thread': {
      const threadId = pickString(args, ['threadId']);
      const message = pickString(args, ['message']);
      if (!threadId || !message) return text({ error: 'invalid_arguments' }, true);
      const list = await request('threads_list', { caller, includeArchived: false }, LIST_TIMEOUT_MS);
      if (!list.success) return fail(name, list);
      const { threads } = list.payload as { threads: ThreadLike[] };
      const matches = threads.filter((t) => t.threadId === threadId);
      const target = matches[0];
      if (matches.length !== 1 || !target.sessionName || target.archived || target.pending ||
          target.isCaller || caller.threadId === threadId || target.agent !== 'codex' ||
          !['idle', 'waiting'].includes(target.status)) {
        return text({ error: 'thread_unavailable' }, true);
      }
      const sent = await request('send_input', {
        tmuxSessionName: target.sessionName, expectedThreadId: threadId, input: message,
      }, LIST_TIMEOUT_MS);
      return sent.success ? text({ sent: true, threadId }) : fail(name, sent);
    }
    case 'create_thread': {
      const n = normalizeCreate(args, caller);
      if (n.error) return text({ error: 'invalid_arguments', detail: n.error }, true);
      const wait = typeof n.payload.waitMs === 'number' ? Math.min(Math.max(n.payload.waitMs, 0), 55_000) : 30_000;
      // Spawn + readiness (<= ~16 s) + the id wait, with margin.
      const res = await request('threads_create', n.payload, wait + 45_000);
      if (!res.success) return fail(name, res);
      const p = res.payload as { result: string; thread: ThreadLike; ignoredSettings?: string[]; note?: string };
      const ignored = [...(p.ignoredSettings ?? []), ...n.ignored];
      return text({
        result: p.result,
        threadId: p.thread.threadId,
        ...presentThread(p.thread),
        ...(ignored.length ? { ignoredSettings: ignored } : {}),
        ...(p.note ? { note: p.note } : {}),
      });
    }
    case 'set_thread_title': {
      const threadId = pickString(args, THREAD_KEYS);
      const title = pickString(args, TITLE_KEYS);
      if (!threadId || !title) {
        return text({ error: 'invalid_arguments', detail: 'threadId and title are required' }, true);
      }
      const res = await request('threads_set_title', { caller, threadId, title }, LIST_TIMEOUT_MS);
      if (!res.success) return fail(name, res);
      const p = res.payload as { thread: ThreadLike };
      return text({ ok: true, ...presentThread(p.thread) });
    }
    default:
      return text({ error: 'unknown_tool', detail: name }, true);
  }
}
