import { HandlerContext, MessageHandler } from '../handler-context';
import { EscalationConfig, PushTokenType, SessionBellMode } from '../types';
import { deviceTokenType } from '../push';
import { FCM_TOKEN_LOG_PREVIEW_LENGTH, DEFAULT_DIGEST_PERIOD_MS } from '../constants';

/** An APNs device token: hex, 32 bytes today (Apple says do not assume a fixed length). */
const APNS_TOKEN_RE = /^[0-9a-f]{64,200}$/i;

export function registerNotificationHandlers(ctx: HandlerContext): Record<string, MessageHandler> {
  return {
    register_push(client, payload, requestId) {
      // fcmToken carries every token type (older daemons only know that field).
      const p = (payload ?? {}) as {
        fcmToken?: unknown;
        deviceId?: unknown;
        tokenType?: unknown;
        apnsEnv?: unknown;
        platform?: unknown;
      };
      const fail = (error: string) =>
        ctx.send(client.ws, { type: 'push_registered', success: false, error, requestId });
      if (
        typeof p.fcmToken !== 'string' ||
        !p.fcmToken ||
        typeof p.deviceId !== 'string' ||
        !p.deviceId
      ) {
        fail('Missing fcmToken or deviceId');
        return;
      }
      const tokenType: PushTokenType | undefined =
        p.tokenType === 'apns' || p.tokenType === 'fcm' || p.tokenType === 'expo'
          ? p.tokenType
          : undefined;
      let token = p.fcmToken;
      if (tokenType === 'apns') {
        if (!APNS_TOKEN_RE.test(token)) {
          fail('Invalid APNs token');
          return;
        }
        token = token.toLowerCase();
      }
      const apnsEnv =
        tokenType === 'apns'
          ? p.apnsEnv === 'sandbox'
            ? ('sandbox' as const)
            : ('production' as const)
          : undefined;
      const platform =
        typeof p.platform === 'string' && /^[a-z0-9_-]{1,32}$/i.test(p.platform)
          ? p.platform
          : undefined;
      const type = deviceTokenType({ token, tokenType });
      console.log(
        `Push registration: device=${p.deviceId}, type=${type}${apnsEnv ? `, env=${apnsEnv}` : ''}, token=${token.substring(0, FCM_TOKEN_LOG_PREVIEW_LENGTH)}...`
      );
      client.deviceId = p.deviceId;
      ctx.push.registerDevice(p.deviceId, token, { tokenType: type, apnsEnv, platform });
      ctx.send(client.ws, {
        type: 'push_registered',
        success: true,
        ...(type === 'apns' ? { payload: { apnsConfigured: ctx.push.apnsConfigured } } : {}),
        requestId,
      });
    },

    unregister_push(client, payload, requestId) {
      const unregPayload = payload as { deviceId: string };
      if (unregPayload?.deviceId) {
        ctx.push.unregisterDevice(unregPayload.deviceId);
        ctx.send(client.ws, {
          type: 'push_unregistered',
          success: true,
          requestId,
        });
      }
    },

    get_escalation_config(client, _payload, requestId) {
      const store = ctx.push.getStore();
      ctx.send(client.ws, {
        type: 'escalation_config',
        success: true,
        payload: { config: store.getEscalation() },
        requestId,
      });
    },

    update_escalation_config(client, payload, requestId) {
      const configPayload = payload as Partial<EscalationConfig>;
      const store = ctx.push.getStore();
      const updated = store.setEscalation(configPayload);
      ctx.send(client.ws, {
        type: 'escalation_config_updated',
        success: true,
        payload: { config: updated },
        requestId,
      });
    },

    get_pending_events(client, _payload, requestId) {
      const events = ctx.escalation.getPendingEvents();
      ctx.send(client.ws, {
        type: 'pending_events',
        success: true,
        payload: { events },
        requestId,
      });
    },

    get_devices(client, _payload, requestId) {
      const store = ctx.push.getStore();
      ctx.send(client.ws, {
        type: 'devices',
        success: true,
        payload: { devices: store.getDevices() },
        requestId,
      });
    },

    remove_device(client, payload, requestId) {
      const removePayload = payload as { deviceId: string };
      if (!removePayload?.deviceId) {
        ctx.send(client.ws, {
          type: 'device_removed',
          success: false,
          error: 'Missing deviceId',
          requestId,
        });
        return;
      }
      const store = ctx.push.getStore();
      const removed = store.removeDevice(removePayload.deviceId);
      ctx.send(client.ws, {
        type: 'device_removed',
        success: removed,
        error: removed ? undefined : 'Device not found',
        requestId,
      });
    },

    set_session_muted(client, payload, requestId) {
      const mutePayload = payload as { sessionId: string; muted: boolean };
      if (!mutePayload?.sessionId || mutePayload.muted === undefined) {
        ctx.send(client.ws, {
          type: 'session_muted_set',
          success: false,
          error: 'Missing sessionId or muted',
          requestId,
        });
        return;
      }
      const store = ctx.push.getStore();
      store.setSessionMuted(mutePayload.sessionId, mutePayload.muted);
      ctx.send(client.ws, {
        type: 'session_muted_set',
        success: true,
        payload: { sessionId: mutePayload.sessionId, muted: mutePayload.muted },
        requestId,
      });
      ctx.broadcast('session_mute_changed', {
        sessionId: mutePayload.sessionId,
        muted: mutePayload.muted,
      });
      ctx.broadcast('session_bell_changed', {
        sessionId: mutePayload.sessionId,
        ...store.getSessionBell(mutePayload.sessionId),
      });
    },

    set_session_bell(client, payload, requestId) {
      const p = payload as { sessionId?: string; mode?: SessionBellMode } | undefined;
      if (!p?.sessionId || (p.mode !== 'off' && p.mode !== 'on' && p.mode !== 'auto')) {
        ctx.send(client.ws, {
          type: 'session_bell_set',
          success: false,
          error: 'Missing sessionId or mode (off | on | auto)',
          requestId,
        });
        return;
      }
      const store = ctx.push.getStore();
      const bell = store.setSessionBell(p.sessionId, p.mode);
      const changed = { sessionId: p.sessionId, ...bell };
      ctx.send(client.ws, { type: 'session_bell_set', success: true, payload: changed, requestId });
      ctx.broadcast('session_bell_changed', changed);
      // Old clients track the mute flag.
      ctx.broadcast('session_mute_changed', { sessionId: p.sessionId, muted: bell.mode === 'off' });
    },

    /**
     * The client says what it has on screen: {sessionId, visible, sessionIds?}
     * (sessionIds for split view). No push for a session someone is viewing;
     * opening it cancels a scheduled push. Fire-and-forget unless requestId.
     */
    client_presence(client, payload, requestId) {
      const p = (payload ?? {}) as { sessionId?: unknown; sessionIds?: unknown; visible?: unknown };
      const raw = [p.sessionId, ...(Array.isArray(p.sessionIds) ? p.sessionIds : [])].filter(
        (id): id is string => typeof id === 'string' && id.length > 0
      );
      const ids = new Set<string>();
      for (const id of raw.slice(0, 8)) {
        ids.add(id);
        const tmux = ctx.watcher.getTmuxSessionForConversation(id);
        if (tmux) ids.add(tmux);
      }
      const visible = p.visible === true;
      client.presence = { sessionIds: [...ids], visible, at: Date.now() };
      if (visible) for (const id of ids) ctx.escalation.cancelPushes(id);
      if (requestId) {
        ctx.send(client.ws, { type: 'client_presence', success: true, requestId });
      }
    },

    get_session_bells(client, _payload, requestId) {
      const store = ctx.push.getStore();
      ctx.send(client.ws, {
        type: 'session_bells',
        success: true,
        payload: {
          bells: store.getSessionBells(),
          autoWindowMinutes: store.getEscalation().bellAutoWindowMinutes,
        },
        requestId,
      });
    },

    get_muted_sessions(client, _payload, requestId) {
      const store = ctx.push.getStore();
      ctx.send(client.ws, {
        type: 'muted_sessions',
        success: true,
        payload: { sessionIds: store.getMutedSessions() },
        requestId,
      });
    },

    get_notification_history(client, payload, requestId) {
      const histPayload = payload as { limit?: number } | undefined;
      const store = ctx.push.getStore();
      const history = store.getHistory(histPayload?.limit);
      ctx.send(client.ws, {
        type: 'notification_history',
        success: true,
        payload: history,
        requestId,
      });
    },

    get_digest(client, payload, requestId) {
      const digestPayload = payload as { since?: number } | undefined;
      const since = digestPayload?.since ?? Date.now() - DEFAULT_DIGEST_PERIOD_MS;
      const store = ctx.push.getStore();
      const digest = store.getHistorySince(since);
      ctx.send(client.ws, {
        type: 'digest',
        success: true,
        payload: { entries: digest.entries, total: digest.total, since },
        requestId,
      });
    },

    clear_notification_history(client, _payload, requestId) {
      const store = ctx.push.getStore();
      store.clearHistory();
      ctx.send(client.ws, {
        type: 'notification_history_cleared',
        success: true,
        requestId,
      });
    },

    async send_test_notification(client, _payload, requestId) {
      try {
        const result = await ctx.push.sendTestNotification();
        ctx.send(client.ws, {
          type: 'test_notification_sent',
          success: true,
          payload: result,
          requestId,
        });
      } catch (err) {
        ctx.send(client.ws, {
          type: 'test_notification_sent',
          success: false,
          error: String(err),
          requestId,
        });
      }
    },
  };
}
