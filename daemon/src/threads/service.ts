/**
 * Codex-app style threads over Companion sessions: list_projects,
 * list_threads, create_thread, set_thread_title (docs/codex-app-compat.md).
 * Pure over its deps (handlers/threads.ts wires the daemon in), so the
 * dedupe / pending / archived rules are unit tested without tmux.
 */
import * as path from 'path';
import { createHash } from 'crypto';
import type { ThreadStore, ThreadRecord } from './store';
import { ProjectResolver, projectIdFor, normalizeDir, type ProjectRef } from './projects';
import type { CallerResolution } from './caller';
import type {
  SessionThreadInfo,
  ThreadCallerHint,
  ThreadCallerInfo,
  ThreadInfo,
  ThreadProject,
  ThreadStatus,
  ThreadsCreateRequest,
  ThreadsCreateResult,
  ThreadsListRequest,
  ThreadsListResult,
  ThreadsListProjectsResult,
} from './protocol';

export interface LiveSession {
  name: string;
  cwd: string;
  /** 'claude' when the summary has no agent field. */
  agent: string;
  profileId?: string;
  status: 'idle' | 'working' | 'waiting' | 'error';
  /** Kind of prompt on its screen, when there is one. */
  promptKind?: 'choice' | 'approval' | 'trust';
  lastActivity?: number;
}

export interface SpawnRequest {
  sessionName: string;
  cwd: string;
  prompt: string;
  profileId?: string;
  permissionMode: 'default' | 'bypassPermissions';
}

export type SpawnOutcome =
  | { ok: true; promptSent: boolean; note?: string }
  | { ok: false; error: string; sessionCreated?: boolean };

export interface ThreadServiceDeps {
  store: ThreadStore;
  projects?: ProjectResolver;
  resolveCaller(hint: ThreadCallerHint | undefined): Promise<CallerResolution>;
  liveSessions(): Promise<LiveSession[]>;
  conversationIdFor(sessionName: string): string | null;
  sessionForConversation(threadId: string): string | null;
  friendlyName(sessionName: string): string | undefined;
  setFriendlyName(sessionName: string, title: string): void;
  permissionModeFor(sessionName: string): 'default' | 'bypassPermissions';
  sessionExists(name: string): Promise<boolean>;
  generateSessionName(cwd: string): string;
  dirExists(dir: string): boolean;
  isCwdAllowed(dir: string): boolean;
  spawn(req: SpawnRequest): Promise<SpawnOutcome>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class ThreadError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message);
  }
}

export const DEFAULT_WAIT_MS = 30_000;
export const MAX_WAIT_MS = 55_000;
/** A "spawning" record without its tmux session after this long failed (daemon died mid-spawn). */
const SPAWN_STALE_MS = 120_000;
const POLL_MS = 500;

const isPendingState = (r: ThreadRecord) => r.state === 'spawning' || r.state === 'started';

function sha1(s: string): string {
  return createHash('sha1').update(s).digest('hex');
}

export function createKeyFor(
  projectRoot: string,
  cwd: string,
  title: string | undefined,
  prompt: string
): string {
  const what =
    title && title.trim() ? `t:${title.trim().toLowerCase()}` : `p:${sha1(prompt.trim())}`;
  return sha1(`${projectRoot}\0${normalizeDir(cwd)}\0${what}`).slice(0, 20);
}

export class ThreadService {
  readonly store: ThreadStore;
  private projects: ProjectResolver;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private inflight = new Map<string, Promise<ThreadsCreateResult>>();
  private reserved = new Set<string>();
  /** Serializes the check-then-record phase of createThread (dedupe must see every pending record). */
  private createLock: Promise<void> = Promise.resolve();

  constructor(private deps: ThreadServiceDeps) {
    this.store = deps.store;
    this.projects = deps.projects ?? new ProjectResolver();
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Thread facts for a summary row (sync: store only). */
  sessionInfo(sessionName: string): SessionThreadInfo | undefined {
    const r = this.store.get(sessionName);
    if (!r) return undefined;
    const info: SessionThreadInfo = {};
    if (r.parentSession) info.parentId = r.parentSession;
    if (r.title) info.title = r.title;
    if (r.projectRoot) {
      info.projectId = projectIdFor(r.projectRoot);
      info.projectName = this.store.projectLabel(r.projectRoot) || path.basename(r.projectRoot);
    }
    if (isPendingState(r) && !r.threadId) info.pending = true;
    return Object.keys(info).length ? info : undefined;
  }

  // --- caller ---

  private async caller(
    hint: ThreadCallerHint | undefined,
    live: LiveSession[]
  ): Promise<{ info: ThreadCallerInfo; project: ProjectRef | null }> {
    const fallback = await this.deps.resolveCaller(hint);
    // Shared app servers can pass a sibling's TMUX_PANE. Only trust a unique
    // current rollout, never a historical conversation associated with a pane.
    const matches =
      typeof hint?.threadId === 'string' && hint.threadId
        ? live.filter((s) => this.deps.conversationIdFor(s.name) === hint.threadId)
        : [];
    const res: Pick<ThreadCallerInfo, 'sessionName' | 'via'> =
      fallback.via === 'explicit' || fallback.via === 'pid' || !hint?.threadId
        ? fallback
        : matches.length === 1
          ? { sessionName: matches[0].name, via: 'thread' }
          : { sessionName: null, via: 'none' };
    const name = res.sessionName;
    const liveRow = name ? live.find((s) => s.name === name) : undefined;
    const rec = name ? this.store.get(name) : undefined;
    const cwd =
      liveRow?.cwd || rec?.cwd || (hint?.cwd && path.isAbsolute(hint.cwd) ? hint.cwd : undefined);
    let project: ProjectRef | null = null;
    if (rec?.projectRoot) project = await this.projects.resolve(rec.projectRoot);
    else if (cwd) project = await this.projects.resolve(cwd);
    const info: ThreadCallerInfo = {
      sessionName: name,
      threadId: name ? this.deps.conversationIdFor(name) : null,
      via: res.via,
      ...(cwd ? { cwd } : {}),
      ...(project ? { projectId: project.id } : {}),
      ...(liveRow?.profileId ? { profileId: liveRow.profileId } : {}),
    };
    return { info, project };
  }

  // --- projects ---

  private labelled(ref: ProjectRef): string | undefined {
    return this.store.projectLabel(ref.root);
  }

  async listProjects(hint?: ThreadCallerHint): Promise<ThreadsListProjectsResult> {
    const live = await this.deps.liveSessions();
    const { info, project: callerProject } = await this.caller(hint, live);
    const byRoot = new Map<
      string,
      { ref: ProjectRef; folders: Set<string>; threads: Set<string> }
    >();
    const add = (ref: ProjectRef, folder?: string, thread?: string) => {
      let e = byRoot.get(ref.root);
      if (!e) {
        e = { ref, folders: new Set(), threads: new Set() };
        byRoot.set(ref.root, e);
      }
      if (folder && normalizeDir(folder) !== ref.root) e.folders.add(normalizeDir(folder));
      if (thread) e.threads.add(thread);
    };
    for (const s of live) {
      if (!s.cwd) continue;
      const rec = this.store.get(s.name);
      const ref = await this.projects.resolve(rec?.projectRoot || s.cwd);
      add(ref, s.cwd, s.agent === 'codex' || rec ? s.name : undefined);
    }
    for (const r of this.store.all()) {
      const ref = await this.projects.resolve(r.projectRoot || r.cwd);
      add(ref, r.cwd, r.sessionName);
    }
    if (callerProject) add(callerProject, info.cwd);
    const projects: ThreadProject[] = [...byRoot.values()].map((e) => ({
      id: e.ref.id,
      name: e.ref.name,
      ...(this.labelled(e.ref) ? { label: this.labelled(e.ref) } : {}),
      sourceFolder: e.ref.root,
      folders: [...e.folders].sort(),
      isGit: e.ref.isGit,
      isCurrent: !!callerProject && callerProject.root === e.ref.root,
      threadCount: e.threads.size,
    }));
    projects.sort(
      (a, b) => Number(b.isCurrent) - Number(a.isCurrent) || a.name.localeCompare(b.name)
    );
    return { caller: info, projects };
  }

  /** A project by id, folder, label or name (current project wins a name tie). */
  matchProject(projects: ThreadProject[], query: string): ThreadProject | null {
    const q = query.trim();
    if (!q) return null;
    const byId = projects.find((p) => p.id === q);
    if (byId) return byId;
    if (path.isAbsolute(q)) {
      const n = normalizeDir(q);
      const hit = projects.find((p) => p.sourceFolder === n || p.folders.includes(n));
      if (hit) return hit;
    }
    const lower = q.toLowerCase();
    const named = projects.filter(
      (p) => p.label?.toLowerCase() === lower || p.name.toLowerCase() === lower
    );
    if (named.length) return named.find((p) => p.isCurrent) || named[0];
    return null;
  }

  // --- threads ---

  private async buildThreads(
    live: LiveSession[],
    callerName: string | null,
    agentFilter: 'codex' | 'all'
  ): Promise<ThreadInfo[]> {
    const now = this.now();
    const liveByName = new Map(live.map((s) => [s.name, s]));
    const names = new Set<string>();
    for (const s of live)
      if (agentFilter === 'all' || s.agent === 'codex' || this.store.get(s.name)) names.add(s.name);
    for (const r of this.store.all()) names.add(r.sessionName);
    const out: ThreadInfo[] = [];
    let dirty = false;
    for (const name of names) {
      const s = liveByName.get(name);
      let rec = this.store.get(name);
      const convId = s ? this.deps.conversationIdFor(name) : null;
      if (rec) {
        if (s) {
          this.store.touch(name, { lastSeenAt: now });
          dirty = true;
          if (
            convId &&
            (rec.threadId !== convId || rec.state !== 'ready') &&
            rec.state !== 'failed'
          ) {
            rec = this.store.update(name, { threadId: convId, state: 'ready' })!;
          }
        } else if (rec.state === 'spawning' && now - rec.createdAt > SPAWN_STALE_MS) {
          rec = this.store.update(name, {
            state: 'failed',
            error: rec.error || 'spawn did not finish',
          })!;
        }
      }
      const threadId = convId || rec?.threadId || null;
      // Young pending records count as live: the tmux listing is cached for ~2 s.
      const youngSpawn = !!rec && isPendingState(rec) && now - rec.createdAt <= SPAWN_STALE_MS;
      const archived = !s && !youngSpawn && rec?.state !== 'failed';
      const pending = !!rec && isPendingState(rec) && !threadId && !archived;
      const cwd = s?.cwd || rec?.cwd || '';
      const projectRef = rec?.projectRoot
        ? await this.projects.resolve(rec.projectRoot)
        : cwd
          ? await this.projects.resolve(cwd)
          : null;
      let status: ThreadStatus;
      if (rec?.state === 'failed') status = 'failed';
      else if (archived) status = 'archived';
      else if (pending) status = 'pending';
      else status = s?.status ?? 'idle';
      const parent = rec?.parentSession || null;
      const friendly = this.deps.friendlyName(name);
      out.push({
        id: threadId || `tmux:${name}`,
        threadId,
        sessionName: name,
        title: rec?.title || friendly || name,
        titleSet: !!rec?.title,
        projectId: projectRef?.id ?? null,
        projectName: projectRef ? this.labelled(projectRef) || projectRef.name : null,
        cwd,
        parentSessionName: parent,
        parentThreadId: parent
          ? this.deps.conversationIdFor(parent) || this.store.get(parent)?.threadId || null
          : null,
        archived,
        pending,
        status,
        ...(status === 'waiting' ? { waitingFor: s?.promptKind ?? 'input' } : {}),
        agent: s?.agent || rec?.agent || 'codex',
        ...(s?.profileId || rec?.profileId ? { profileId: s?.profileId || rec?.profileId } : {}),
        ...(rec?.createdAt ? { createdAt: rec.createdAt } : {}),
        ...(s?.lastActivity ? { lastActivity: s.lastActivity } : {}),
        isCaller: name === callerName,
        ...(rec?.error ? { error: rec.error } : {}),
      });
    }
    if (dirty) this.store.flush();
    out.sort((a, b) => (b.createdAt ?? b.lastActivity ?? 0) - (a.createdAt ?? a.lastActivity ?? 0));
    return out;
  }

  async listThreads(req: ThreadsListRequest = {}): Promise<ThreadsListResult> {
    const live = await this.deps.liveSessions();
    const { info } = await this.caller(req.caller, live);
    let threads = await this.buildThreads(
      live,
      info.sessionName,
      req.agent === 'all' ? 'all' : 'codex'
    );
    if (req.project) {
      const { projects } = await this.listProjects(req.caller);
      const p = this.matchProject(projects, req.project);
      if (!p) throw new ThreadError('unknown_project', `No project matches "${req.project}"`);
      threads = threads.filter((t) => t.projectId === p.id);
    }
    if (req.includeArchived === false) threads = threads.filter((t) => !t.archived);
    return { caller: info, threads, pendingCreations: threads.filter((t) => t.pending) };
  }

  /** Session name for a thread id, "tmux:<name>" or a bare session name. */
  async resolveThread(idOrName: string, live?: LiveSession[]): Promise<string | null> {
    const raw = idOrName.trim();
    if (!raw) return null;
    const name = raw.startsWith('tmux:') ? raw.slice(5) : raw;
    const sessions = live ?? (await this.deps.liveSessions());
    if (sessions.some((s) => s.name === name) || this.store.get(name)) return name;
    const viaConv = this.deps.sessionForConversation(raw);
    if (viaConv) return viaConv;
    const rec = this.store.all().find((r) => r.threadId === raw);
    return rec ? rec.sessionName : null;
  }

  async setTitle(
    hint: ThreadCallerHint | undefined,
    idOrName: string,
    title: string
  ): Promise<ThreadInfo> {
    const clean = (title || '').trim().slice(0, 200);
    if (!clean) throw new ThreadError('invalid_payload', 'title is required');
    const live = await this.deps.liveSessions();
    const name = await this.resolveThread(idOrName || '', live);
    if (!name) throw new ThreadError('unknown_thread', `No thread "${idOrName}"`);
    const rec = this.store.get(name);
    if (rec) this.store.update(name, { title: clean });
    else {
      const s = live.find((x) => x.name === name);
      const projectRoot = s?.cwd ? (await this.projects.resolve(s.cwd)).root : undefined;
      this.store.put({
        sessionName: name,
        cwd: s?.cwd || '',
        agent: s?.agent || 'codex',
        ...(s?.profileId ? { profileId: s.profileId } : {}),
        ...(projectRoot ? { projectRoot } : {}),
        createdAt: this.now(),
        state: 'ready',
        title: clean,
      });
    }
    this.deps.setFriendlyName(name, clean);
    const { info } = await this.caller(hint, live);
    const threads = await this.buildThreads(live, info.sessionName, 'all');
    return threads.find((t) => t.sessionName === name)!;
  }

  private async reserveName(cwd: string): Promise<string> {
    const base = this.deps.generateSessionName(cwd);
    let candidate = base;
    for (let n = 1; n <= 200; n++) {
      if (
        !this.reserved.has(candidate) &&
        !this.store.get(candidate) &&
        !(await this.deps.sessionExists(candidate))
      ) {
        this.reserved.add(candidate);
        return candidate;
      }
      candidate = `${base}-t${n}`;
    }
    throw new ThreadError('tmux_create_failed', 'no free session name');
  }

  async createThread(req: ThreadsCreateRequest): Promise<ThreadsCreateResult> {
    let release!: () => void;
    const prev = this.createLock;
    this.createLock = new Promise<void>((r) => (release = r));
    await prev;
    let released = false;
    const unlock = () => {
      if (!released) {
        released = true;
        release();
      }
    };
    try {
      return await this.createLocked(req, unlock);
    } finally {
      unlock();
    }
  }

  private async createLocked(
    req: ThreadsCreateRequest,
    unlock: () => void
  ): Promise<ThreadsCreateResult> {
    const prompt = typeof req.prompt === 'string' ? req.prompt : '';
    if (!prompt.trim()) throw new ThreadError('invalid_payload', 'prompt is required');
    const live = await this.deps.liveSessions();
    const { info: caller, project: callerProject } = await this.caller(req.caller, live);
    const cwdRaw = (req.commandRoot || caller.cwd || '').trim();
    if (!cwdRaw)
      throw new ThreadError(
        'invalid_payload',
        'commandRoot is required (the caller has no working folder)'
      );
    if (!path.isAbsolute(cwdRaw))
      throw new ThreadError('invalid_cwd', `commandRoot must be absolute: ${cwdRaw}`);
    const cwd = normalizeDir(cwdRaw);
    if (!this.deps.dirExists(cwd))
      throw new ThreadError('invalid_cwd', `Folder does not exist: ${cwd}`);
    if (!this.deps.isCwdAllowed(cwd))
      throw new ThreadError('invalid_cwd', `Folder not allowed: ${cwd}`);

    let projectRoot: string;
    if (req.project && req.project.trim()) {
      const { projects } = await this.listProjects(req.caller);
      const p = this.matchProject(projects, req.project);
      if (!p) throw new ThreadError('unknown_project', `No project matches "${req.project}"`);
      projectRoot = p.sourceFolder;
    } else if (callerProject) projectRoot = callerProject.root;
    else projectRoot = (await this.projects.resolve(cwd)).root;

    const title = req.title?.trim() ? req.title.trim().slice(0, 200) : undefined;
    const key = createKeyFor(projectRoot, cwd, title, prompt);

    // Same request already running in this daemon: share its outcome.
    const running = this.inflight.get(key);
    if (running) {
      unlock();
      const r = await running;
      return {
        ...r,
        result: 'existing',
        note: 'the same creation was already in progress; nothing new was spawned',
      };
    }

    const threads = await this.buildThreads(live, caller.sessionName, 'all');
    const sameKey = this.store
      .all()
      .find(
        (r) =>
          r.createKey === key &&
          r.state !== 'failed' &&
          !threads.find((t) => t.sessionName === r.sessionName)?.archived
      );
    if (sameKey) {
      const t = threads.find((x) => x.sessionName === sameKey.sessionName);
      if (t)
        return {
          result: 'existing',
          thread: t,
          note: t.pending
            ? 'a pending creation with the same folder and title/prompt exists; not spawned again'
            : 'a chat from the same request exists; not spawned again',
        };
    }
    if (title && !req.allowDuplicate) {
      const dup = threads.find(
        (t) =>
          !t.archived &&
          t.status !== 'failed' &&
          t.titleSet &&
          t.title.toLowerCase() === title.toLowerCase() &&
          normalizeDir(t.cwd || '/') === cwd &&
          t.projectId === projectIdFor(projectRoot)
      );
      if (dup)
        return {
          result: 'existing',
          thread: dup,
          note: 'a chat with this title and folder exists in the project; not spawned',
        };
    }

    const p = this.doCreate(req, { caller, cwd, projectRoot, title, key, prompt }, unlock);
    this.inflight.set(key, p);
    try {
      return await p;
    } finally {
      this.inflight.delete(key);
    }
  }

  private async doCreate(
    req: ThreadsCreateRequest,
    c: {
      caller: ThreadCallerInfo;
      cwd: string;
      projectRoot: string;
      title?: string;
      key: string;
      prompt: string;
    },
    unlock: () => void
  ): Promise<ThreadsCreateResult> {
    const sessionName = await this.reserveName(c.cwd);
    const parent = c.caller.sessionName || undefined;
    const permissionMode =
      req.permissionMode === 'default' || req.permissionMode === 'bypassPermissions'
        ? req.permissionMode
        : parent
          ? this.deps.permissionModeFor(parent)
          : 'default';
    const ignoredSettings = req.model ? ['model'] : undefined;
    try {
      // Pending record BEFORE the spawn: a re-list shows it, a retry dedupes on it.
      this.store.put({
        sessionName,
        ...(parent ? { parentSession: parent } : {}),
        ...(c.title ? { title: c.title } : {}),
        projectRoot: c.projectRoot,
        cwd: c.cwd,
        agent: 'codex',
        ...(c.caller.profileId ? { profileId: c.caller.profileId } : {}),
        createdAt: this.now(),
        state: 'spawning',
        createKey: c.key,
        ...(req.model ? { model: req.model } : {}),
      });
      // The pending record is visible now: other creations may proceed (and dedupe on it).
      unlock();
      const out = await this.deps.spawn({
        sessionName,
        cwd: c.cwd,
        prompt: c.prompt,
        ...(c.caller.profileId ? { profileId: c.caller.profileId } : {}),
        permissionMode,
      });
      if (!out.ok) {
        this.store.update(sessionName, { state: 'failed', error: out.error });
        throw new ThreadError('spawn_failed', out.error);
      }
      this.store.update(sessionName, { state: 'started', lastSeenAt: this.now() });
      if (c.title) this.deps.setFriendlyName(sessionName, c.title);

      let threadId: string | null = null;
      if (out.promptSent) {
        const wait = Math.min(Math.max(req.waitMs ?? DEFAULT_WAIT_MS, 0), MAX_WAIT_MS);
        const deadline = this.now() + wait;
        threadId = this.deps.conversationIdFor(sessionName);
        while (!threadId && this.now() < deadline) {
          await this.sleep(POLL_MS);
          threadId = this.deps.conversationIdFor(sessionName);
        }
      }
      if (threadId) this.store.update(sessionName, { state: 'ready', threadId });
      const live = await this.deps.liveSessions();
      const threads = await this.buildThreads(live, c.caller.sessionName, 'all');
      const thread = threads.find((t) => t.sessionName === sessionName)!;
      return {
        result: threadId ? 'created' : 'pending',
        thread,
        ...(ignoredSettings ? { ignoredSettings } : {}),
        ...(out.note
          ? { note: out.note }
          : threadId
            ? {}
            : {
                note: 'spawned; the Codex thread id is not known yet. Do not retry: call list_threads until it resolves',
              }),
      };
    } finally {
      this.reserved.delete(sessionName);
    }
  }

  async setProjectLabel(query: string, label: string): Promise<ThreadProject> {
    const { projects } = await this.listProjects();
    const p = this.matchProject(projects, query);
    if (!p) throw new ThreadError('unknown_project', `No project matches "${query}"`);
    this.store.setProjectLabel(p.sourceFolder, label.trim().slice(0, 80));
    const after = await this.listProjects();
    return after.projects.find((x) => x.id === p.id)!;
  }
}
