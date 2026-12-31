/**
 * ThreadService over the real daemon (tmux, watcher, spawn path). Kept apart
 * from service.ts so the service stays unit-testable without a daemon.
 */
import * as fs from 'fs';
import type { HandlerContext } from '../handler-context';
import { createAgentSession, resolveSpawnProfile } from '../session-spawn';
import { getAgentAdapter } from '../agents';
import { isCwdAllowed, waitForAgentReady, type AgentReadyOptions } from '../handlers/remote';
import { listPanes, resolveCallerSession } from './caller';
import { ThreadService, type LiveSession, type SpawnOutcome, type SpawnRequest } from './service';
import type { ThreadStore } from './store';

const POST_SPAWN_DELAY_MS = 300;
const READY_TIMEOUT_MS = 15_000;

async function spawnCodexThread(ctx: HandlerContext, req: SpawnRequest): Promise<SpawnOutcome> {
  // No `which codex` here: the daemon's own PATH (systemd) often lacks nvm/npm
  // bins. createAgentSession checks the binary in the tmux shell's PATH, which
  // is where Codex actually runs.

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
  return deliverStartupPrompt(ctx, req, r.launchLine);
}

/**
 * Wait for the new Codex session, then type the startup prompt. Codex's
 * update prompt is skipped (Esc, never Enter = "Update now"); a Codex that
 * updated itself and quit is launched again once. A refused send (draft,
 * prompt on screen) is reported, never claimed as sent.
 */
export async function deliverStartupPrompt(
  ctx: Pick<HandlerContext, 'injector'> & { tmux: Pick<HandlerContext['tmux'], 'sendKeys'> },
  req: Pick<SpawnRequest, 'sessionName' | 'prompt'>,
  launchLine?: string,
  readyOpts: Pick<AgentReadyOptions, 'pollMs' | 'skipRetryMs'> & { timeoutMs?: number } = {}
): Promise<SpawnOutcome> {
  const timeoutMs = readyOpts.timeoutMs ?? READY_TIMEOUT_MS;
  const state = await waitForAgentReady(ctx, req.sessionName, 'codex', timeoutMs, {
    skipUpdatePrompt: true,
    ...(launchLine ? { relaunchCommand: launchLine } : {}),
    ...(readyOpts.pollMs !== undefined ? { pollMs: readyOpts.pollMs } : {}),
    ...(readyOpts.skipRetryMs !== undefined ? { skipRetryMs: readyOpts.skipRetryMs } : {}),
  });
  const name = getAgentAdapter('codex').displayName;
  if (state === 'trust_prompt' || state === 'bypass_warning') {
    // Never answered on the user's behalf: the chat exists, the prompt waits.
    const what = state === 'trust_prompt' ? 'trust prompt' : 'bypass warning';
    console.log(`[threads] ${req.sessionName}: ${name} shows its ${what}; startup prompt not sent`);
    return {
      ok: true,
      promptSent: false,
      note: `The chat was created but Codex is waiting on its ${what} in ${req.sessionName}; the startup prompt was NOT sent. Ask the user to answer it in Companion and send the prompt. Do not create this chat again.`,
    };
  }
  if (state === 'update_exited') {
    console.log(
      `[threads] ${req.sessionName}: ${name} updated itself and exited (relaunch failed or already tried); startup prompt not sent`
    );
    return {
      ok: true,
      promptSent: false,
      note: `The chat was created but Codex updated itself and exited in ${req.sessionName}; the startup prompt was NOT sent. Ask the user to start Codex there again and send the prompt. Do not create this chat again.`,
    };
  }
  if (state === 'timeout') {
    console.log(
      `[threads] ${req.sessionName}: Codex readiness not detected after ${timeoutMs}ms; sending the prompt anyway`
    );
  }
  const sent = await ctx.injector.sendInputDetailed(req.prompt, req.sessionName);
  if (!sent.ok) {
    console.log(
      `[threads] ${req.sessionName}: startup prompt not sent (${sent.reason}): ${sent.message}`
    );
    return {
      ok: true,
      promptSent: false,
      note: `The chat was created but the startup prompt was NOT sent: ${sent.message} Ask the user to check ${req.sessionName} in Companion. Do not create this chat again.`,
    };
  }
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
    ...(s.pendingPrompt ? { promptKind: s.pendingPrompt.kind } : {}),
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
