import { AuthenticatedClient, HandlerContext, MessageHandler } from '../handler-context';
import type { PermissionModeRequest, SetPermissionModeRequest } from '../permission-mode/protocol';

/** Per-session Claude permission mode (permission-mode/service.ts): state, choices, switch. */
export function registerPermissionModeHandlers(
  ctx: HandlerContext
): Record<string, MessageHandler> {
  const reply = (
    client: AuthenticatedClient,
    type: string,
    requestId: string | undefined,
    r: { payload?: unknown; error?: string }
  ) =>
    ctx.send(client.ws, {
      type,
      success: !r.error,
      ...(r.error ? { error: r.error } : { payload: r.payload }),
      requestId,
    });

  const sessionOf = (id: unknown): string | null => {
    if (typeof id !== 'string' || !id || id.length > 200) return null;
    return ctx.watcher.getTmuxSessionForConversation(id) || id;
  };

  return {
    async get_permission_mode(client, payload, requestId) {
      const svc = ctx.permissionMode;
      const req = (payload ?? {}) as PermissionModeRequest;
      const type = 'permission_mode';
      if (!svc) return reply(client, type, requestId, { error: 'Not available' });
      if (!req.sessionId) return reply(client, type, requestId, { payload: svc.launchOptions() });
      const sessionId = sessionOf(req.sessionId);
      if (!sessionId) return reply(client, type, requestId, { error: 'Invalid sessionId' });
      try {
        reply(client, type, requestId, { payload: await svc.options(sessionId) });
      } catch (err) {
        reply(client, type, requestId, { error: (err as Error).message });
      }
    },

    async set_session_permission_mode(client, payload, requestId) {
      const svc = ctx.permissionMode;
      const p = (payload ?? {}) as Partial<SetPermissionModeRequest>;
      const type = 'session_permission_mode_set';
      const sessionId = sessionOf(p.sessionId);
      if (!svc || !sessionId) return reply(client, type, requestId, { error: 'Missing sessionId' });
      try {
        // The service refuses anything outside the allowlist ('invalid').
        const res = await svc.request({
          sessionId,
          mode: p.mode as SetPermissionModeRequest['mode'],
        });
        reply(client, type, requestId, { payload: res });
      } catch (err) {
        reply(client, type, requestId, { error: (err as Error).message });
      }
    },
  };
}
