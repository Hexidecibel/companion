/**
 * Codex-app thread tools over WebSocket (docs/codex-app-compat.md):
 * threads_list_projects, threads_list, threads_create, threads_set_title,
 * threads_set_project_label. threads_create spawns a session, so it is gated
 * like remote_dispatch_spawn (the `dispatch` remote capability + a rate limit
 * + the audit log).
 */
import { AuthenticatedClient, HandlerContext, MessageHandler } from '../handler-context';
import { ThreadError } from '../threads/service';
import { getOrigin } from './remote';
import type {
  ThreadsCreateRequest,
  ThreadsListProjectsRequest,
  ThreadsListRequest,
  ThreadsSetProjectLabelRequest,
  ThreadsSetTitleRequest,
} from '../threads/protocol';

const T_PROJECTS = 'threads_projects';
const T_LIST = 'threads';
const T_CREATED = 'thread_created';
const T_TITLE = 'thread_title_set';
const T_LABEL = 'thread_project_label_set';

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

export function registerThreadHandlers(ctx: HandlerContext): Record<string, MessageHandler> {
  const fail = (
    client: AuthenticatedClient,
    type: string,
    error: string,
    requestId?: string,
    payload?: unknown
  ) =>
    ctx.send(client.ws, {
      type,
      success: false,
      error,
      ...(payload ? { payload } : {}),
      requestId,
    });

  const ok = (client: AuthenticatedClient, type: string, payload: unknown, requestId?: string) =>
    ctx.send(client.ws, { type, success: true, payload, requestId });

  const guard = (client: AuthenticatedClient, type: string, requestId?: string) => {
    if (!ctx.threads) {
      fail(client, type, 'threads_unavailable', requestId);
      return null;
    }
    return ctx.threads;
  };

  /** Errors the service raises go back as codes with a detail; anything else is internal. */
  const report = (client: AuthenticatedClient, type: string, err: unknown, requestId?: string) => {
    if (err instanceof ThreadError) {
      fail(client, type, err.code, requestId, { detail: err.message });
      return err.code;
    }
    console.log(`[threads] ${type} failed: ${String(err)}`);
    fail(client, type, 'internal_error', requestId, { detail: String(err) });
    return 'internal_error';
  };

  // Titles / labels only touch Companion's own names: same gate as changing favorites.
  const renameDenied = (client: AuthenticatedClient): string | null => {
    if (client.deviceCapabilities?.dispatch === false) return 'capability_disabled';
    return client.originCredential ? ctx.requireRemoteCapability(client, 'dispatch') : null;
  };

  return {
    async threads_list_projects(client, payload, requestId) {
      const svc = guard(client, T_PROJECTS, requestId);
      if (!svc) return;
      try {
        const req = (payload || {}) as ThreadsListProjectsRequest;
        ok(client, T_PROJECTS, await svc.listProjects(req.caller), requestId);
      } catch (err) {
        report(client, T_PROJECTS, err, requestId);
      }
    },

    async threads_list(client, payload, requestId) {
      const svc = guard(client, T_LIST, requestId);
      if (!svc) return;
      try {
        const p = (payload || {}) as ThreadsListRequest;
        ok(
          client,
          T_LIST,
          await svc.listThreads({
            ...(p.caller ? { caller: p.caller } : {}),
            ...(str(p.project) ? { project: str(p.project) } : {}),
            ...(typeof p.includeArchived === 'boolean'
              ? { includeArchived: p.includeArchived }
              : {}),
            ...(p.agent === 'all' ? { agent: 'all' as const } : {}),
          }),
          requestId
        );
      } catch (err) {
        report(client, T_LIST, err, requestId);
      }
    },

    async threads_create(client, payload, requestId) {
      const startedAt = Date.now();
      const svc = guard(client, T_CREATED, requestId);
      if (!svc) return;
      const listener = ctx.config.listeners.find((l) => l.port === client.listenerPort);
      const origin = getOrigin(client, Boolean(listener?.tls));
      const p = (payload || {}) as ThreadsCreateRequest;
      const req: ThreadsCreateRequest = {
        prompt: str(p.prompt) ?? '',
        ...(p.caller ? { caller: p.caller } : {}),
        ...(str(p.commandRoot) ? { commandRoot: str(p.commandRoot) } : {}),
        ...(str(p.project) ? { project: str(p.project) } : {}),
        ...(str(p.title) ? { title: str(p.title) } : {}),
        ...(p.permissionMode === 'default' || p.permissionMode === 'bypassPermissions'
          ? { permissionMode: p.permissionMode }
          : {}),
        ...(typeof p.waitMs === 'number' && Number.isFinite(p.waitMs) ? { waitMs: p.waitMs } : {}),
        ...(p.allowDuplicate === true ? { allowDuplicate: true } : {}),
        ...(str(p.model) ? { model: str(p.model) } : {}),
      };
      const auditPayload = {
        commandRoot: req.commandRoot,
        project: req.project,
        title: req.title,
        promptBytes: Buffer.byteLength(req.prompt, 'utf-8'),
      };
      const audit = (result: { ok: boolean; [key: string]: unknown }) =>
        ctx.auditLog.append({
          ts: startedAt,
          origin,
          action: 'threads_create',
          payload: auditPayload,
          result,
          durationMs: Date.now() - startedAt,
        });

      const capError = ctx.requireRemoteCapability(client, 'dispatch');
      if (capError) {
        fail(client, T_CREATED, capError, requestId);
        audit({ ok: false, error: capError });
        return;
      }
      const retryAfterMs = ctx.rateLimiter.check(client.id, 'thread_create');
      if (retryAfterMs !== null) {
        fail(client, T_CREATED, 'rate_limited', requestId, { retryAfterMs });
        audit({ ok: false, error: 'rate_limited' });
        return;
      }
      try {
        const out = await svc.createThread(req);
        ok(client, T_CREATED, out, requestId);
        audit({
          ok: true,
          result: out.result,
          sessionName: out.thread.sessionName,
          threadId: out.thread.threadId,
        });
        console.log(
          `[threads] create ${out.result}: ${out.thread.sessionName} (${out.thread.threadId ?? 'id pending'})`
        );
      } catch (err) {
        const code = report(client, T_CREATED, err, requestId);
        audit({ ok: false, error: code });
      }
    },

    async threads_set_title(client, payload, requestId) {
      const svc = guard(client, T_TITLE, requestId);
      if (!svc) return;
      const denied = renameDenied(client);
      if (denied) return fail(client, T_TITLE, denied, requestId);
      try {
        const p = (payload || {}) as ThreadsSetTitleRequest;
        const thread = await svc.setTitle(p.caller, str(p.threadId) ?? '', str(p.title) ?? '');
        ok(client, T_TITLE, { thread }, requestId);
      } catch (err) {
        report(client, T_TITLE, err, requestId);
      }
    },

    async threads_set_project_label(client, payload, requestId) {
      const svc = guard(client, T_LABEL, requestId);
      if (!svc) return;
      const denied = renameDenied(client);
      if (denied) return fail(client, T_LABEL, denied, requestId);
      try {
        const p = (payload || {}) as ThreadsSetProjectLabelRequest;
        const project = await svc.setProjectLabel(str(p.project) ?? '', str(p.label) ?? '');
        ok(client, T_LABEL, { project }, requestId);
      } catch (err) {
        report(client, T_LABEL, err, requestId);
      }
    },
  };
}
