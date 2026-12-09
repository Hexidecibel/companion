/**
 * ThreadService over the real daemon (tmux, watcher, spawn path). Kept apart
 * from service.ts so the service stays unit-testable without a daemon.
 */
import * as fs from 'fs';
import { execSync } from 'child_process';
import type { HandlerContext } from '../handler-context';
import { createAgentSession, resolveSpawnProfile } from '../session-spawn';
import { getAgentAdapter } from '../agents';
import { isCwdAllowed, waitForAgentReady } from '../handlers/remote';
import { listPanes, resolveCallerSession } from './caller';
import { ThreadService, type LiveSession, type SpawnOutcome, type SpawnRequest } from './service';
import type { ThreadStore } from './store';

const POST_SPAWN_DELAY_MS = 300;
const READY_TIMEOUT_MS = 15_000;

async function spawnCodexThread(ctx: HandlerContext, req: SpawnRequest): Promise<SpawnOutcome> {
  let bin = '';
  try {
    bin = execSync('which codex', { encoding: 'utf-8' }).trim();
  } catch {
    bin = '';
  }
  if (!bin) return { ok: false, error: 'codex is not installed on the daemon host' };

  // The caller's profile when it is a Codex profile; otherwise the default Codex one.
  let ref = resolveSpawnProfile(ctx.watcher.profiles, 'codex', req.profileId);
  if ('error' in ref) ref = { agent: 'codex' };
  const r = await createAgentSession(
    {
      tmux: ctx.tmux,
      storeTmuxSessionConfig: ctx.storeTmuxSessionConfig,
      sessionNameStore: ctx.sessionNameStore,
      watcher: ctx.watcher,
      broadcast: (type, p) => ctx.broadcast(type, p),
    },
    {
      workingDir: req.cwd,
      name: req.sessionName,
      agent: 'codex',
      ...(ref.profile ? { profile: ref.profile } : {}),
      permissionMode: req.permissionMode,
    }
  );
  if (!r.success) return { ok: false, error: r.error || 'tmux session could not be created' };

  await new Promise((resolve) => setTimeout(resolve, POST_SPAWN_DELAY_MS));
  const state = await waitForAgentReady(ctx, req.sessionName, 'codex', READY_TIMEOUT_MS);
  if (state === 'trust_prompt' || state === 'bypass_warning') {
    // Never answered on the user's behalf: the chat exists, the prompt waits.
    const what = state === 'trust_prompt' ? 'trust prompt' : 'bypass warning';
    console.log(
      `[threads] ${req.sessionName}: ${getAgentAdapter('codex').displayName} shows its ${what}; startup prompt not sent`
    );
    return {
      ok: true,
      promptSent: false,
      note: `The chat was created but Codex is waiting on its ${what} in ${req.sessionName}; the startup prompt was NOT sent. Ask the user to answer it in Companion and send the prompt. Do not create this chat again.`,
    };
  }
  if (state === 'timeout') {
    console.log(
      `[threads] ${req.sessionName}: Codex readiness not detected after ${READY_TIMEOUT_MS}ms; sending the prompt anyway`
    );
  }
  await ctx.injector.sendInput(req.prompt, req.sessionName);
  return { ok: true, promptSent: true };
}

async function liveSessions(ctx: HandlerContext): Promise<LiveSession[]> {
  const tmuxSessions = await ctx.tmux.listSessions();
  const summary = await ctx.watcher.getServerSummary(tmuxSessions);
  const dirs = new Map(tmuxSessions.map((t) => [t.name, t.workingDir || '']));
  return summary.sessions.map((s) => ({
    name: s.id,
    cwd: dirs.get(s.id) || s.projectPath || '',
    agent: s.agent || 'claude',
    ...(s.profileId ? { profileId: s.profileId } : {}),
    status: s.status,
    lastActivity: s.lastActivity,
  }));
}

export function createThreadService(ctx: HandlerContext, store: ThreadStore): ThreadService {
  return new ThreadService({
    store,
    resolveCaller: (hint) => resolveCallerSession(hint, { listPanes }),
    liveSessions: () => liveSessions(ctx),
    conversationIdFor: (name) =>
      ctx.watcher.getConversationIdsForSession(name).slice(-1)[0] ?? null,
    sessionForConversation: (id) => ctx.watcher.getTmuxSessionForConversation(id),
    friendlyName: (name) => ctx.sessionNameStore.get(name),
    setFriendlyName: (name, title) => {
      ctx.sessionNameStore.set(name, title);
      ctx.broadcast('session_renamed', { sessionId: name, friendlyName: title });
    },
    permissionModeFor: (name) =>
      ctx.tmuxSessionConfigs.get(name)?.permissionMode === 'bypassPermissions'
        ? 'bypassPermissions'
        : 'default',
    sessionExists: (name) => ctx.tmux.sessionExists(name),
    generateSessionName: (cwd) => ctx.tmux.generateSessionName(cwd),
    dirExists: (dir) => {
      try {
        return fs.statSync(dir).isDirectory();
      } catch {
        return false;
      }
    },
    isCwdAllowed: (dir) => isCwdAllowed(ctx, dir),
    spawn: (req) => spawnCodexThread(ctx, req),
  });
}
