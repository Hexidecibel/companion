import { AuthenticatedClient, HandlerContext, MessageHandler } from '../handler-context';

/**
 * Messages that mean "the user is in this session": typing, answering a
 * choice, sending an image or feedback, cancelling a queued message. Remote
 * MCP `remote_send_input` arrives as send_input, so it counts too. Herald and
 * auto-approval do not go through these handlers.
 */
export const INTERACTION_MESSAGE_TYPES = [
  'send_input',
  'send_choice',
  'send_image',
  'upload_image',
  'send_with_images',
  'send_feedback',
  'cancel_input',
] as const;

/** The tmux session an interaction message targets (same precedence as the input handlers). */
export function interactionSession(
  ctx: HandlerContext,
  client: AuthenticatedClient,
  payload: unknown
): string | null {
  const p = (payload ?? {}) as { tmuxSessionName?: unknown; sessionId?: unknown };
  if (typeof p.tmuxSessionName === 'string' && p.tmuxSessionName) return p.tmuxSessionName;
  const id =
    (typeof p.sessionId === 'string' && p.sessionId) || client.subscribedSessionId || undefined;
  if (id) return ctx.watcher.getTmuxSessionForConversation(id) || id;
  return ctx.injector.getActiveSession() || null;
}

/**
 * Wrap the interaction handlers so a handled message arms that session's
 * auto bell (escalation.noteUserInteraction) and tells clients the new bell.
 */
export function wrapInteractionHandlers(
  handlers: Map<string, MessageHandler>,
  ctx: HandlerContext
): void {
  for (const type of INTERACTION_MESSAGE_TYPES) {
    const inner = handlers.get(type);
    if (!inner) continue;
    handlers.set(type, async (client, payload, requestId) => {
      await inner(client, payload, requestId);
      try {
        const sessionId = interactionSession(ctx, client, payload);
        if (!sessionId) return;
        const bell = ctx.escalation.noteUserInteraction(sessionId);
        ctx.broadcast('session_bell_changed', { sessionId, ...bell });
      } catch (err) {
        console.error(`Escalation: failed to note interaction for ${type}:`, err);
      }
    });
  }
}
