import { HandlerContext, MessageHandler } from '../handler-context';
import { formatReconnectReasonLine, sanitizeReconnectReason } from '../connection/log';

/**
 * Connection diagnostics (daemon/src/connection/protocol.ts).
 * `client_reconnect_reason`: fire-and-forget, logged once per reconnect.
 */
export function registerConnectionHandlers(ctx: HandlerContext): Record<string, MessageHandler> {
  return {
    client_reconnect_reason(client, payload, requestId) {
      const reason = sanitizeReconnectReason(payload);
      if (reason) console.log(formatReconnectReasonLine(client.id, reason, client.clientInfo));
      if (requestId)
        ctx.send(client.ws, { type: 'client_reconnect_reason', success: !!reason, requestId });
    },
  };
}
