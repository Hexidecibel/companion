import { AuthenticatedClient, HandlerContext, MessageHandler } from '../handler-context';
import type { ModelOptionsRequest, SetSessionModelRequest } from '../model/protocol';

/**
 * Per-session model / effort (model/service.ts): options + current state,
 * and the Claude mid-session switch (types into the session, so it goes
 * through the same idle / draft / typing guards as sending a message).
 */
export function registerModelHandlers(ctx: HandlerContext): Record<string, MessageHandler> {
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

  const sessionOf = (payload: unknown): string | null => {
    const id = (payload as { sessionId?: unknown } | undefined)?.sessionId;
    if (typeof id !== 'string' || !id || id.length > 200) return null;
    return ctx.watcher.getTmuxSessionForConversation(id) || id;
  };

  return {
    async get_model_options(client, payload, requestId) {
      const svc = ctx.model;
      const req = (payload ?? {}) as ModelOptionsRequest;
      if (svc && !req.sessionId && (req.agent === 'claude' || req.agent === 'codex')) {
        const reg = ctx.watcher.profiles;
        const p = typeof req.profileId === 'string' ? reg?.get(req.profileId) : undefined;
        const home = p && p.agent === req.agent ? p.home : reg?.defaultFor(req.agent).home;
        return reply(client, 'model_options', requestId, {
          payload: svc.launchOptions(req.agent, home),
        });
      }
      const sessionId = sessionOf(req);
      if (!svc || !sessionId)
        return reply(client, 'model_options', requestId, { error: 'Missing sessionId' });
      try {
        reply(client, 'model_options', requestId, { payload: await svc.options(sessionId) });
      } catch (err) {
        reply(client, 'model_options', requestId, { error: (err as Error).message });
      }
    },

    async set_session_model(client, payload, requestId) {
      const svc = ctx.model;
      const p = (payload ?? {}) as Partial<SetSessionModelRequest>;
      const sessionId = sessionOf(p);
      if (!svc || !sessionId)
        return reply(client, 'session_model_set', requestId, { error: 'Missing sessionId' });
      const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
      try {
        const res = await svc.request({
          sessionId,
          model: str(p.model),
          effort: str(p.effort),
          whenIdle: p.whenIdle === true,
          cancel: p.cancel === true,
        });
        reply(client, 'session_model_set', requestId, { payload: res });
      } catch (err) {
        reply(client, 'session_model_set', requestId, { error: (err as Error).message });
      }
    },
  };
}
