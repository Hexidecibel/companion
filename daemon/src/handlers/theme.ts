import type { AuthenticatedClient, HandlerContext, MessageHandler } from '../handler-context';
import type { ThemeFailure, ThemeGenerateRequest } from '../theme/protocol';
import { ThemeError, ThemeService } from '../theme/service';

/** "Describe it" (theme/protocol.ts). Neither the description nor an unexpected error's text is logged. */
export function registerThemeHandlers(
  ctx: HandlerContext,
  service: ThemeService = new ThemeService({ brain: ctx.herald })
): Record<string, MessageHandler> {
  const ok = (client: AuthenticatedClient, type: string, payload: unknown, requestId?: string) =>
    ctx.send(client.ws, { type, success: true, payload, requestId });

  return {
    theme_status(client, _payload, requestId) {
      ok(client, 'theme_status', service.status(), requestId);
    },
    theme_cancel(client, _payload, requestId) {
      service.cancel(client.id);
      ok(client, 'theme_cancel', {}, requestId);
    },
    async theme_generate(client, payload: Partial<ThemeGenerateRequest> | undefined, requestId) {
      // Gone before the answer: nobody would see it, so stop paying for it.
      const gone = () => service.cancel(client.id);
      client.ws.once?.('close', gone);
      try {
        ok(client, 'theme_generate', await service.generate(payload, client.id), requestId);
      } catch (err) {
        const e = err instanceof ThemeError ? err : new ThemeError('failed');
        const failure: ThemeFailure = {
          code: e.code,
          ...(e.retryAfterMs ? { retryAfterMs: e.retryAfterMs } : {}),
        };
        ctx.send(client.ws, {
          type: 'theme_generate',
          success: false,
          error: e.message,
          payload: failure,
          requestId,
        });
      } finally {
        client.ws.off?.('close', gone);
      }
    },
  };
}
