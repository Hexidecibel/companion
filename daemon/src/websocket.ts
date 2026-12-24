import { isValidEffort, isValidModelId } from './model/catalog';
import { logRecv, logSend } from './ws-log';
import { WebSocket, WebSocketServer } from 'ws';
import { IncomingMessage, Server, ServerResponse } from 'http';
import { v4 as uuidv4 } from 'uuid';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';

import { SessionWatcher } from './watcher';
import { InputInjector } from './input-injector';
import { PushNotificationService } from './push';
import { TmuxManager } from './tmux-manager';
import {
  WebSocketMessage,
  WebSocketResponse,
  DaemonConfig,
  TmuxSessionConfig,
  ListenerConfig,
} from './types';
import { loadConfig, saveConfig } from './config';
import { atomicWriteFileSync, registerShutdownCallback } from './utils';
import { SubAgentWatcher } from './subagent-watcher';
import { WorkGroupManager } from './work-group-manager';
import { SkillCatalog } from './skill-catalog';
import { EscalationService, EscalationEvent } from './escalation';
import { NotificationEventType, WorkerSession } from './types';
import { OAuthUsageFetcher, UsageMonitor } from './oauth-usage';
import { SessionNameStore } from './session-names';
import { AuditLog } from './audit-log';
import { RateLimiter } from './rate-limiter';

import {
  AuthenticatedClient,
  ClientError,
  HandlerContext,
  MessageHandler,
} from './handler-context';
import { registerAllHandlers } from './handlers';
import { ThreadStore } from './threads/store';
import { createThreadService } from './threads/wire';
import { updateLastActivity } from './metrics';
import { HeraldService } from './herald/service';
import { HeraldStore } from './herald/store';
import { defaultCapturePane, LocalSessionSource } from './herald/session-source';
import { createClaudeSession, resolveSpawnProfile } from './session-spawn';
import { resolveHeraldConfig } from './herald/config';
import { createProvider } from './herald/llm';
import { deriveSelfInfo } from './herald/self-info';
import { HeraldVoiceService } from './herald/voice/service';
import { VoiceServiceClient } from './herald/voice/client';
import { HeraldTriggerService } from './herald/trigger';
import { ReviewService } from './review/service';
import { StuckDetector } from './stuck/detector';
import { inQuietHours } from './stuck/store';
import { SubagentAlerts } from './subagents/alerts';
import { factsFor, sessionOf, type SubagentLinkDeps } from './subagents/links';
import { DeviceRegistry, isDeviceToken, normalizePlatform } from './pairing/registry';
import { PairingManager, PairResult, PendingPairing } from './pairing/manager';
import { DaemonIdentity, ephemeralIdentity } from './pairing/identity';
import { registerPairingHandlers } from './handlers/pairing';
import { classifyTriggerOrigin } from './herald/trigger';
import { resolveTriggerConfig } from './herald/config';
import { daemonDisplayName } from './pairing/identity';
import { isSetupMode } from './config';
import { localAutoPairAllowed } from './setup/gate';
import { containerInfo } from './container';
import { SetupService } from './setup/service';
import { SetupStateStore } from './setup/state';
import { CheckRunner, execRunner, realCheckEnv } from './setup/checks';
import { defaultServicePaths } from './setup/info';
import { registerSetupHandlers } from './handlers/setup';
import { updatesDir } from './update-feed';
import { lanAddresses } from './mdns';
import { resolveVoiceUrl } from './herald/config';
import { ModelService } from './model/service';
import { parseCodexStatusLine } from './agents/codex/model-footer';
import { SESSION_MODEL_EVENT } from './model/protocol';
import { PermissionModeService } from './permission-mode/service';
import { PERMISSION_MODE_EVENT, type PermissionMode } from './permission-mode/protocol';
import { promptNotification } from './pending-prompt';
import { BOX_CAPTURE_LINES } from './constants';
import { BackgroundWorkMonitor, FOOTER_TTL_MS, PANE_APPROVAL_ACTIVITY } from './background-work';
import {
  formatClientInfoLine,
  formatDisconnectLine,
  isClientDead,
  sanitizeClientInfo,
} from './connection/log';

const normalizePlatformSafe = (p: unknown) => normalizePlatform(p);

// File for persisting tmux session configs
const TMUX_CONFIGS_FILE = path.join(os.homedir(), '.companion', 'tmux-sessions.json');

interface StatusChangeData {
  sessionId?: string;
  isWaitingForInput: boolean;
  currentActivity?: string;
  lastMessage?: { content: string };
  [k: string]: unknown;
}
interface CompletedData {
  sessionId: string;
  sessionName: string;
  content: string;
}
export class WebSocketHandler {
  private wssMap: Map<number, WebSocketServer> = new Map();
  private tokenMap: Map<number, string> = new Map();
  private clients: Map<string, AuthenticatedClient> = new Map();
  private watcher: SessionWatcher;
  private subAgentWatcher: SubAgentWatcher | null;
  private injector: InputInjector;
  private push: PushNotificationService;
  private tmux: TmuxManager;
  private tmuxSessionConfigs: Map<string, TmuxSessionConfig> = new Map();
  private config: DaemonConfig;
  private clientErrors: ClientError[] = [];
  private readonly MAX_CLIENT_ERRORS = 50;
  private scrollLogs: Array<{ event: string; ts: number; [key: string]: unknown }> = [];
  private readonly MAX_SCROLL_LOGS = 200;
  public autoApproveSessions: Set<string> = new Set();
  private pendingSentMessages: Map<
    string,
    Array<{
      clientMessageId: string;
      content: string;
      sentAt: number;
    }>
  > = new Map();
  private static readonly PENDING_SENT_TTL = 10 * 60 * 1000;
  private escalation: EscalationService;
  /** Background agents / shells per session (background-work.ts). */
  private backgroundWork: BackgroundWorkMonitor;
  /**
   * Sessions whose turn ended while background work ran: the needs-input /
   * finished flow is held back until the work is done (checked in memory).
   */
  private deferredIdle = new Map<
    string,
    { status?: StatusChangeData; completed?: CompletedData; since: number }
  >();
  private deferredIdleTimer: NodeJS.Timeout | null = null;
  private workGroupManager: WorkGroupManager | null;
  private skillCatalog: SkillCatalog;
  private oauthUsageFetcher: OAuthUsageFetcher;
  private usageMonitor: UsageMonitor;
  private sessionNameStore: SessionNameStore;
  private threadStore: ThreadStore;
  private auditLog: AuditLog;
  private rateLimiter: RateLimiter;
  private handlers: Map<string, MessageHandler>;
  private herald: HeraldService | null = null;
  private heraldVoice: HeraldVoiceService | null = null;
  private heraldTrigger: HeraldTriggerService;
  private review: ReviewService | null = null;
  private stuck: StuckDetector | null = null;
  private model: ModelService | null = null;
  private permissionMode: PermissionModeService | null = null;
  private subagentAlerts: SubagentAlerts | null = null;
  private identity: DaemonIdentity;
  private devices: DeviceRegistry;
  private pairing: PairingManager;
  private pairingSweep: ReturnType<typeof setInterval>;
  private setup: SetupService;
  /** Env keys that came from ~/.companion/secrets.env (index.ts fills it at startup). */
  private secretsFromFile = new Set<string>();
  /** Unauthenticated message types: the pairing handshake, nothing else. */
  private static readonly PAIR_UNAUTH_TYPES = new Set([
    'pair_hello',
    'pair_request',
    'pair_confirm',
    'pair_redeem_qr',
    'setup_pair_local',
  ]);
  /** Socket close code sent to a revoked device. */
  static readonly CLOSE_DEVICE_REVOKED = 4401;
  private deadConnectionInterval: ReturnType<typeof setInterval>;
  // Reaper: a client heard from (native pong, app ping or any message) less
  // than this long ago is alive. Two missed SERVER_PING_INTERVAL_MS rounds
  // plus slack; clients also ping every 15 s, so a healthy socket refreshes
  // at least every ~15-30 s. Checked every DEAD_CHECK_INTERVAL_MS, so a dead
  // socket is closed 60-75 s after it went silent.
  private static readonly PONG_TIMEOUT_MS = 60_000;
  private static readonly DEAD_CHECK_INTERVAL_MS = 15_000;
  // Server-initiated liveness ping. Native ws ping frames are auto-answered by
  // the browser with a pong frame, so client liveness no longer depends solely
  // on the client managing to ping into a momentarily busy event loop.
  private static readonly SERVER_PING_INTERVAL_MS = 30_000;

  constructor(
    servers: { server: Server; listener: ListenerConfig }[],
    config: DaemonConfig,
    watcher: SessionWatcher,
    injector: InputInjector,
    push: PushNotificationService,
    tmux?: TmuxManager,
    subAgentWatcher?: SubAgentWatcher,
    workGroupManager?: WorkGroupManager
  ) {
    this.config = config;
    this.watcher = watcher;
    this.subAgentWatcher = subAgentWatcher || null;
    this.workGroupManager = workGroupManager || null;
    this.injector = injector;
    this.push = push;
    this.tmux = tmux || new TmuxManager('companion');

    this.escalation = new EscalationService(this.push.getStore(), this.push);
    // No push for a session a connected client has on screen (client_presence).
    this.escalation.setViewedCheck((sessionId) => {
      for (const c of this.clients.values()) {
        if (c.authenticated && c.presence?.visible && c.presence.sessionIds.includes(sessionId)) {
          return true;
        }
      }
      return false;
    });
    this.escalation.setStillOpenCheck((id, keys) => this.promptStillOpen(id, keys));
    this.backgroundWork = new BackgroundWorkMonitor({
      runningAgents: (sessionId) => this.runningAgentsFor(sessionId),
      // Codex's edit approval leaves no transcript mark: read it from the pane
      // captures Herald's listing takes anyway (every Codex choice box is an
      // approval). Claude sessions are left to their transcript.
      paneApproval: (sessionId, capture) => {
        const agent = this.watcher.agentFor?.(sessionId);
        if (!agent || agent.id === 'claude') return false;
        const box = agent.terminal.detectActiveChoicePrompt(capture);
        return !!box && box.kind !== 'trust';
      },
      onPaneApprovalChange: (sessionId, up) => this.watcher.notePaneApproval?.(sessionId, up),
      choiceBox: (sessionId, capture) =>
        !!this.watcher.agentFor?.(sessionId)?.terminal.detectActiveChoicePrompt(capture),
      onFooter: (sessionId, footer) => {
        // A box may contain anything, also something like a footer.
        if (footer.mode && !footer.box) this.permissionMode?.notePane(sessionId, footer.mode);
      },
    });
    if (typeof this.watcher.setBackgroundWork === 'function') {
      this.watcher.setBackgroundWork(this.backgroundWork);
    }
    this.skillCatalog = new SkillCatalog();
    this.sessionNameStore = new SessionNameStore(path.join(os.homedir(), '.companion'));
    this.threadStore = new ThreadStore(path.join(os.homedir(), '.companion'));
    this.auditLog = new AuditLog();
    this.rateLimiter = new RateLimiter();
    this.oauthUsageFetcher = new OAuthUsageFetcher(config.codeHome);
    this.usageMonitor = new UsageMonitor(
      this.oauthUsageFetcher,
      this.push.getStore(),
      (event: EscalationEvent) => {
        const result = this.escalation.handleEvent(event);
        if (result.shouldBroadcast) {
          console.log(`Escalation: usage_warning broadcast — ${event.content}`);
        }
        this.broadcast('usage_warning', { message: event.content });
      },
      // Codex logins: their rollouts carry the plan's rate-limit windows.
      () =>
        this.watcher.profiles
          .list()
          .filter((p) => p.agent === 'codex')
          .map((p) => ({ id: p.id, label: p.label, home: p.home, isDefault: p.isDefault }))
    );
    this.usageMonitor.start();

    this.herald = this.createHerald();
    this.heraldVoice = this.createHeraldVoice();
    this.heraldTrigger = new HeraldTriggerService({
      available: () => !!this.herald && !!this.heraldVoice,
      activeClient: () => this.heraldVoice?.announcerClient ?? null,
      claimDevice: (device, pin) => this.heraldVoice?.claimByName(device, pin) ?? null,
      deliver: (clientId, event) => this.sendToClient(clientId, 'herald_event', event),
      show: (session, clientId) =>
        this.herald
          ? this.herald.showCached(session, clientId, { via: 'trigger', ack: true })
          : { status: 'no_device' },
      audit: (entry) => this.auditLog.append(entry),
      trust: resolveHeraldConfig(this.config.herald).trigger,
    });

    this.review = this.createReview();
    if (this.review && this.herald) {
      const review = this.review;
      review.setHerald(this.herald);
      this.herald.setReview({ digest: (id, scope) => review.digest(id, scope) });
    }

    this.model = this.createModelService();
    this.permissionMode = this.createPermissionModeService();
    this.stuck = this.createStuck();
    if (this.stuck && this.subAgentWatcher?.tracker) {
      const stuck = this.stuck;
      this.subAgentWatcher.tracker.setStuckSettings(() => stuck.getSettings());
    }
    if (this.stuck && this.herald) {
      const stuck = this.stuck;
      stuck.setHerald(this.herald);
      this.herald.setStuck({
        list: (id) => stuck.list(id),
        snooze: (id, kind, minutes) => stuck.snooze(id, kind, minutes),
      });
    }

    // Subagents -> Herald: subagent_status facts + inbox alerts (group done, failed, stuck),
    // fed by the tracker's coalesced 'changed' events (in-memory only).
    if (this.herald && this.subAgentWatcher?.tracker) {
      const tracker = this.subAgentWatcher.tracker;
      const herald = this.herald;
      const links: SubagentLinkDeps = {
        watcher: this.watcher,
        sessionName: (id) => this.sessionNameStore.get(id),
        tracker: () => tracker,
      };
      herald.setSubagents({ facts: (id) => factsFor(links, id) });
      this.subagentAlerts = new SubagentAlerts({
        summary: (id) => {
          const rec = tracker.get(id);
          return rec ? tracker.summary(rec) : undefined;
        },
        label: (conv) => sessionOf(links, conv),
        quiet: () =>
          inQuietHours(this.push.getStore().getEscalation().quietHours ?? null, new Date()),
        publish: (alerts) => herald.syncSubagentAlerts(alerts),
      });
      const alerts = this.subagentAlerts;
      tracker.on('changed', (ids: string[], removed: string[]) => alerts.onChanged(ids, removed));
    }

    // Device pairing (registry is read lazily: nothing touches devices.json until used)
    this.identity = ephemeralIdentity(config.name);
    this.devices = new DeviceRegistry();
    this.pairing = new PairingManager({
      registry: this.devices,
      daemon: () => ({ id: this.identity.id, name: this.identity.name }),
      enabled: () => this.config.pairing !== false,
      allowPublic: () => this.config.pairingAllowPublic === true,
      deliver: (clientId, result) => this.deliverPairResult(clientId, result),
      onChange: (pending) => {
        this.broadcastPairPending(pending);
        // Herald: a "wants to pair" inbox item per request (approved on screen only).
        this.herald?.syncPairingRequests(
          pending.map((p) => ({
            pairingId: p.pairingId,
            deviceName: p.deviceName,
            platform: p.platform,
            code: p.code,
            expiresAt: p.expiresAt,
          }))
        );
      },
      audit: (action, info, ok) =>
        this.auditLog.append({
          ts: Date.now(),
          origin: {
            addr: String(info.addr ?? ''),
            clientId: String(info.clientId ?? ''),
            isLocal: false,
            tls: false,
            origin: null,
          },
          action,
          payload: Object.fromEntries(
            Object.entries(info).filter(([k]) => k !== 'addr' && k !== 'clientId')
          ),
          result: { ok },
          durationMs: 0,
        }),
    });
    this.pairingSweep = setInterval(() => this.pairing.sweep(), 5_000);
    this.pairingSweep.unref?.();

    // Register all handler modules
    this.handlers = registerAllHandlers(this.createHandlerContext());
    for (const [type, h] of Object.entries(
      registerPairingHandlers({
        pairing: this.pairing,
        devices: this.devices,
        identity: () => this.identity,
        send: (ws, r) => this.send(ws, r),
        disconnectDevice: (id) => this.disconnectDevice(id),
        listenerTls: (c) =>
          Boolean(this.config.listeners.find((l) => l.port === c.listenerPort)?.tls),
        audit: (action, c, info, ok) =>
          this.auditLog.append({
            ts: Date.now(),
            origin: {
              addr: c.remoteAddress || '',
              clientId: c.id,
              isLocal: c.isLocal,
              tls: false,
              origin: c.origin,
            },
            action,
            payload: info,
            result: { ok },
            durationMs: 0,
          }),
      })
    )) {
      this.handlers.set(type, h);
    }

    // First-run setup wizard (setup/). Gated per request (setup/gate.ts).
    this.setup = this.createSetup();
    for (const [type, h] of Object.entries(
      registerSetupHandlers({
        setup: this.setup,
        send: (ws, r) => this.send(ws, r),
        network: (c) => this.pairingNetwork(c).network,
        audit: (action, c, info, ok) =>
          this.auditLog.append({
            ts: Date.now(),
            origin: {
              addr: c.remoteAddress || '',
              clientId: c.id,
              isLocal: c.isLocal,
              tls: false,
              origin: c.origin,
            },
            action,
            payload: info,
            result: { ok },
            durationMs: 0,
          }),
      })
    )) {
      this.handlers.set(type, h);
    }

    // Create a WebSocketServer for each listener
    for (const { server, listener } of servers) {
      const wss = new WebSocketServer({ server });
      this.wssMap.set(listener.port, wss);
      this.tokenMap.set(listener.port, listener.token);
      wss.on('connection', (ws, req) => this.handleConnection(ws, req, listener.port));
      console.log(`WebSocket: Listener initialized on port ${listener.port}`);
    }

    // Forward watcher events to subscribed clients
    this.watcher.on('conversation-update', (data) => {
      this.broadcast('conversation_update', data, data.sessionId);
    });

    this.watcher.on('status-change', (raw) => {
      // A main thread idle while its background work runs is working: clients see
      // isWaitingForInput false + backgroundWork, and nothing notifies until the
      // work is done (releaseDeferredIdle then replays this as a real wait).
      const data = this.applyBackgroundOverlay(raw);
      if (raw.sessionId) {
        if (raw.isWaitingForInput && !data.isWaitingForInput)
          this.deferIdle(raw.sessionId, { status: raw });
        else this.deferredIdle.delete(raw.sessionId);
      }
      this.handleStatusChange(data);
      // Model chip: a pending switch runs on the idle edge; else refresh the state.
      if (raw.sessionId && this.model) {
        try {
          if (data.isWaitingForInput) void this.model.onIdle(raw.sessionId).catch(() => undefined);
          else this.model.refresh(raw.sessionId);
        } catch (err) {
          console.error('[model] state refresh failed:', err);
        }
      }
      if (raw.sessionId) {
        try {
          this.permissionMode?.refresh(raw.sessionId);
        } catch (err) {
          console.error('[permission-mode] state refresh failed:', err);
        }
      }
    });

    // A box appeared on a pane: a question, an approval, auto mode's confirmation.
    this.watcher.on('pane-choice', (data: { sessionId: string }) => {
      if (data?.sessionId) this.escalateWaiting(data.sessionId, undefined, undefined);
    });

    this.watcher.on('other-session-activity', (data) => {
      this.broadcast('other_session_activity', this.applyBackgroundOverlay(data));
    });

    this.watcher.on('compaction', (data) => {
      this.broadcast('compaction', data, data.sessionId);
    });

    const handleEscalationEvent = (
      eventType: NotificationEventType,
      data: { sessionId: string; sessionName: string; content: string },
      opts: { gated?: boolean } = {}
    ) => {
      const event: EscalationEvent = {
        eventType,
        sessionId: data.sessionId,
        sessionName: data.sessionName,
        content: data.content,
      };
      const result = this.escalation.handleEvent(event);
      if (result.shouldBroadcast) {
        console.log(`Escalation: ${eventType} broadcast for session "${data.sessionName}"`);
      }
      // Gated events reach clients (browser notifications) only when escalation
      // let them through: the type toggle, mute and rate limit apply there too.
      if (!opts.gated || result.shouldBroadcast) this.broadcast(eventType, data);
    };

    this.watcher.on('error-detected', (data) =>
      handleEscalationEvent('error_detected', data, { gated: true })
    );
    this.watcher.on('session-completed', (data) => {
      // Finished, but its background agents / shells still run: say so only once they are done.
      const o = data?.sessionId ? this.watcher.sessionOverlay?.(data.sessionId, true) : undefined;
      if (o && !o.waiting) {
        this.deferIdle(data.sessionId, { completed: data });
        return;
      }
      handleEscalationEvent('session_completed', data);
    });

    if (this.workGroupManager) {
      this.workGroupManager.on('work-group-update', (group) => {
        this.broadcast('work_group_update', group);
      });
      // Work-group pushes go through escalation like every other notification
      // (type toggles, quiet hours, rate limit, push delay, delivery result).
      this.workGroupManager.on(
        'worker-waiting',
        ({ groupName, worker }: { groupName: string; worker: WorkerSession }) => {
          this.escalation.handleEvent({
            eventType: 'worker_waiting',
            sessionId: worker.tmuxSessionName || worker.sessionId || `workgroup:${groupName}`,
            sessionName: groupName,
            content: worker.lastQuestion?.text
              ? `${worker.taskSlug}: ${worker.lastQuestion.text}`
              : `Worker "${worker.taskSlug}" needs input`,
          });
        }
      );
      this.workGroupManager.on(
        'worker-error',
        ({ groupName, worker }: { groupName: string; worker: WorkerSession }) => {
          this.escalation.handleEvent({
            eventType: 'worker_error',
            sessionId: worker.tmuxSessionName || worker.sessionId || `workgroup:${groupName}`,
            sessionName: groupName,
            content: worker.error
              ? `${worker.taskSlug}: ${worker.error}`
              : `Worker "${worker.taskSlug}" encountered an error`,
          });
        }
      );
      this.workGroupManager.on(
        'group-ready-to-merge',
        ({ groupId, name }: { groupId: string; name: string }) => {
          this.escalation.handleEvent({
            eventType: 'work_group_ready',
            sessionId: `workgroup:${groupId}`,
            sessionName: name,
            content: 'All workers complete. Ready to merge.',
          });
        }
      );
    }

    this.loadTmuxSessionConfigs();

    if (this.herald) {
      const herald = this.herald;
      this.watcher.on('status-change', () => herald.notifyActivity());
      this.watcher.on('conversation-update', () => herald.notifyActivity());
      herald.start().catch((err) => console.error('Herald: failed to start:', err));
    }

    // Periodically close dead connections that haven't sent a ping recently
    this.deadConnectionInterval = setInterval(() => {
      const now = Date.now();
      for (const [id, client] of this.clients) {
        if (isClientDead(client, now, WebSocketHandler.PONG_TIMEOUT_MS)) {
          const heard = Math.max(client.lastPongTime, client.lastMessageAt || 0);
          console.log(
            `WebSocket: Closing dead connection (${id}) — nothing heard for ${Math.round((now - heard) / 1000)}s`
          );
          try {
            client.ws.close(1000, 'Ping timeout');
          } catch {
            client.ws.terminate();
          }
          this.clients.delete(id);
        }
      }
    }, WebSocketHandler.DEAD_CHECK_INTERVAL_MS);

    // Register timer cleanup for graceful shutdown
    registerShutdownCallback(() => this.shutdown());

    console.log('WebSocket: Server initialized');
  }

  private createHandlerContext(): HandlerContext {
    const ctx: HandlerContext = {
      watcher: this.watcher,
      injector: this.injector,
      push: this.push,
      tmux: this.tmux,
      escalation: this.escalation,
      workGroupManager: this.workGroupManager,
      skillCatalog: this.skillCatalog,
      sessionNameStore: this.sessionNameStore,
      subAgentWatcher: this.subAgentWatcher,
      auditLog: this.auditLog,
      rateLimiter: this.rateLimiter,
      config: this.config,
      herald: this.herald,
      heraldVoice: this.heraldVoice,
      heraldTrigger: this.heraldTrigger,
      review: this.review,
      stuck: this.stuck,
      model: this.model,
      permissionMode: this.permissionMode,

      send: (ws, response) => this.send(ws, response),
      broadcast: (type, payload, sessionId) => this.broadcast(type, payload, sessionId),
      sendToClient: (clientId, type, payload) => this.sendToClient(clientId, type, payload),
      requireRemoteCapability: (client, action) => this.requireRemoteCapability(client, action),

      clients: this.clients,
      autoApproveSessions: this.autoApproveSessions,
      pendingSentMessages: this.pendingSentMessages,
      tmuxSessionConfigs: this.tmuxSessionConfigs,
      clientErrors: this.clientErrors,
      scrollLogs: this.scrollLogs,

      storeTmuxSessionConfig: (name, workingDir, startCli, opts) =>
        this.storeTmuxSessionConfig(name, workingDir, startCli, opts),
      saveTmuxSessionConfigs: () => this.saveTmuxSessionConfigs(),
      getProjectRoot: (sessionId) => this.getProjectRoot(sessionId),

      PENDING_SENT_TTL: WebSocketHandler.PENDING_SENT_TTL,
      MAX_CLIENT_ERRORS: this.MAX_CLIENT_ERRORS,
      MAX_SCROLL_LOGS: this.MAX_SCROLL_LOGS,
    };
    ctx.threads = createThreadService(ctx, this.threadStore);
    return ctx;
  }

  // --- Setup wizard ---

  private createSetup(): SetupService {
    const spawnDeps = {
      tmux: this.tmux,
      storeTmuxSessionConfig: (
        n: string,
        d: string,
        c?: boolean,
        o?: Parameters<WebSocketHandler['storeTmuxSessionConfig']>[3]
      ) => this.storeTmuxSessionConfig(n, d, c, o),
      sessionNameStore: this.sessionNameStore,
      watcher: this.watcher,
      broadcast: (type: string, payload: unknown) => this.broadcast(type, payload),
    };
    return new SetupService({
      config: this.config,
      identity: () => this.identity,
      rename: (name) => {
        this.identity = { ...this.identity, name: daemonDisplayName(name) };
      },
      deviceCount: () => this.devices.list().length,
      checks: new CheckRunner(() =>
        realCheckEnv({
          codeHome: this.config.codeHome,
          voiceUrl: resolveVoiceUrl(this.config.herald),
          daemonPorts: this.config.listeners.map((l) => l.port),
          container: containerInfo(),
        })
      ),
      run: execRunner,
      state: new SetupStateStore(),
      feedDir: () => updatesDir(),
      lanAddresses: () => lanAddresses(),
      servicePaths: () => ({ ...defaultServicePaths(), container: containerInfo() }),
      container: containerInfo(),
      reloadHerald: () => this.reloadHerald(),
      spawnSession: async (dir) => {
        const r = await createClaudeSession(spawnDeps, { workingDir: dir });
        return { ok: r.success, sessionName: r.sessionName, error: r.error };
      },
      sessionExists: (name) => this.injector.checkSessionExists(name),
      capturePane: (name) => defaultCapturePane(name),
      conversationFor: (name) => this.watcher.getConversationIdsForSession(name).length > 0,
      sendToSession: (name, text) => this.injector.sendInput(text, name),
      secretsFromFile: this.secretsFromFile,
    });
  }

  /** index.ts: which env keys were loaded from secrets.env (names only). */
  setSecretsLoaded(keys: string[]): void {
    for (const k of keys) this.secretsFromFile.add(k);
  }

  /** Swap Herald's brain after a provider / key change; 'restart' when only a restart can. */
  private reloadHerald(): 'live' | 'restart' | 'unavailable' {
    if (!this.herald) return 'restart';
    try {
      const cfg = resolveHeraldConfig(this.config.herald);
      if (cfg.featureEnabled !== this.herald.featureEnabled) return 'restart';
      this.herald.reloadBrain(cfg, createProvider(cfg));
      return 'live';
    } catch (err) {
      console.error('Herald: brain reload failed:', err instanceof Error ? err.message : 'error');
      return 'restart';
    }
  }

  // --- Herald ---

  private createHerald(): HeraldService | null {
    try {
      const cfg = resolveHeraldConfig(this.config.herald);
      const source = this.makeLocalSource();
      return new HeraldService({
        config: cfg,
        projectRoots: this.config.projectRoots,
        provider: createProvider(cfg),
        sources: [source],
        store: new HeraldStore(cfg.stateDir),
        broadcast: (event) => this.broadcast('herald_event', event),
        audit: (entry) => this.auditLog.append(entry),
        selfInfo: deriveSelfInfo(this.config.listeners[0]),
        codeHome: this.config.codeHome,
        extraMemoryRoots: () =>
          (this.watcher.profiles?.ofAgent('claude') ?? [])
            .filter((p) => !p.isDefault)
            .map((p) => path.join(p.home, 'projects')),
        profiles: () =>
          (this.watcher.profiles?.list() ?? []).map((p) => ({
            id: p.id,
            label: p.label,
            agent: p.agent,
            isDefault: p.isDefault,
          })),
        devices: () => this.heraldVoice?.devicesSnapshot() ?? null,
        // propose_spawn_session: the app's own session-creation path. It does not
        // become the active session (Herald never switches the user's view).
        spawner: {
          spawn: async ({ dir, agent, profileId }) => {
            const ref = resolveSpawnProfile(this.watcher.profiles, agent, profileId);
            if ('error' in ref) return { ok: false, error: ref.error };
            const r = await createClaudeSession(
              {
                tmux: this.tmux,
                storeTmuxSessionConfig: (n, d, c, o) => this.storeTmuxSessionConfig(n, d, c, o),
                sessionNameStore: this.sessionNameStore,
                watcher: this.watcher,
                broadcast: (type, payload) => this.broadcast(type, payload),
              },
              {
                workingDir: dir,
                agent: ref.agent,
                ...(ref.profile ? { profile: ref.profile } : {}),
              }
            );
            return r.success
              ? { ok: true, sessionId: r.sessionName, sessionName: r.friendlyName }
              : { ok: false, error: r.error };
          },
          capturePane: (id) => defaultCapturePane(id),
          exists: (id) => this.injector.checkSessionExists(id),
        },
        voiceEvidence: (clientId, streamId) =>
          this.heraldVoice?.voiceEvidence(clientId, streamId) ?? null,
        consumeTranscript: (clientId, streamId) =>
          this.heraldVoice?.consumeTranscript(clientId, streamId),
        activeClientId: () => this.heraldVoice?.announcerClient ?? null,
        deliverToClient: (clientId, event) => this.sendToClient(clientId, 'herald_event', event),
        speakingSuppresses: (clientId) => this.heraldVoice?.speakingSuppresses(clientId) ?? false,
      });
    } catch (err) {
      console.error('Herald: failed to initialize:', err);
      return null;
    }
  }

  /** A session source over this daemon's tmux sessions (Herald + Code Review). */
  private makeLocalSource(): LocalSessionSource {
    return new LocalSessionSource({
      watcher: this.watcher,
      injector: this.injector,
      sessionNames: this.sessionNameStore,
      onCapture: (tmuxName, pane) => {
        this.backgroundWork.noteCapture(tmuxName, pane);
        this.watcher.noteStartupPane?.(tmuxName, pane);
      },
      onSent: (tmuxName, text, tag) => {
        // Same bookkeeping as send_input: optimistic chat echo + escalation ack.
        if (text) {
          const pending = this.pendingSentMessages.get(tmuxName) || [];
          pending.push({ clientMessageId: tag, content: text, sentAt: Date.now() });
          this.pendingSentMessages.set(tmuxName, pending);
        }
        this.escalation.acknowledgeSession(tmuxName);
      },
    });
  }

  // --- Code Review ---

  private createReview(): ReviewService | null {
    try {
      const source = this.makeLocalSource();
      const review = new ReviewService({
        watcher: this.watcher,
        gitEnabled: () => this.config.git !== false,
        // Review events are GLOBAL with sessionId in the payload: a session-scoped
        // broadcast only reaches a client's single subscribed pane.
        broadcast: (type, payload) => this.broadcast(type, payload),
        sendToClient: (clientId, type, payload) => this.sendToClient(clientId, type, payload),
        sessionName: (id) => this.sessionNameStore.get(id) || id,
        audit: (entry) => this.auditLog.append(entry),
        sendDirect: (id, text) => source.sendText(id, text, `review-${Date.now()}`),
        hasLiveChoice: async (id) => (await source.getLiveChoice(id)) !== null,
        allowedPaths: () => this.config.allowedPaths || [],
      });
      review.attach(this.watcher);
      return review;
    } catch (err) {
      console.error('Review: failed to initialize:', err);
      return null;
    }
  }

  // --- Stuck-session detection ---

  private createStuck(): StuckDetector | null {
    try {
      const source = this.makeLocalSource();
      const stuck = new StuckDetector({
        watcher: this.watcher,
        sessionName: (id) => this.sessionNameStore.get(id) || id,
        agentOf: (id) => this.watcher.agentFor(id).id,
        // GLOBAL: every client keeps the whole list (sidebar badges).
        broadcast: (type, payload) => this.broadcast(type, payload),
        // Guarded inside the detector: dedupe, liveness, per-tick cap, timeout.
        capturePane: (id) => defaultCapturePane(id),
        quietHours: () => this.push.getStore().getEscalation().quietHours,
        sendDirect: (id, text) => source.sendText(id, text, `stuck-${Date.now()}`),
        audit: (entry) => this.auditLog.append(entry),
      });
      stuck.attach(this.watcher);
      return stuck;
    } catch (err) {
      console.error('Stuck: failed to initialize:', err);
      return null;
    }
  }

  private createHeraldVoice(): HeraldVoiceService | null {
    if (!this.herald) return null;
    const url = resolveHeraldConfig(this.config.herald).voiceUrl;
    if (!url) {
      console.log('Herald voice: disabled (herald.voice_enabled=false or invalid voice_url)');
      return null;
    }
    const voice = new HeraldVoiceService({
      client: new VoiceServiceClient(url),
      sendEvent: (clientId, event) => this.sendToClient(clientId, 'herald_voice_event', event),
      debugTranscripts: !!process.env.HERALD_DEBUG_TOOLS && process.env.HERALD_DEBUG_TOOLS !== '0',
      sttHints: () => this.herald?.sttHints() ?? null,
      onDevices: (snap) => this.broadcast('herald_event', { kind: 'devices', ...snap }),
      onSpeaking: (speaking) => this.broadcast('herald_event', { kind: 'speaking', speaking }),
      deliverEvent: (clientId, event) => this.sendToClient(clientId, 'herald_event', event),
    });
    voice.start();
    console.log(`Herald voice: using voice service at ${url}`);
    return voice;
  }

  /** Push to one full-scope client; false when it is gone or not allowed to receive. */
  private sendToClient(clientId: string, type: string, payload: unknown): boolean {
    const client = this.clients.get(clientId);
    if (!client || !client.authenticated || client.scope === 'trigger') return false;
    if (client.ws.readyState !== WebSocket.OPEN) return false;
    this.send(client.ws, { type, success: true, payload });
    return true;
  }

  /** POST /herald/trigger on the daemon's HTTP server(s). */
  handleHeraldTriggerHttp(req: IncomingMessage, res: ServerResponse): void {
    const port = req.socket.localPort;
    const tls = Boolean(this.config.listeners.find((l) => l.port === port)?.tls);
    this.heraldTrigger.handleHttp(req, res, tls);
  }

  // --- Tmux session config persistence ---

  private loadTmuxSessionConfigs(): void {
    try {
      if (fs.existsSync(TMUX_CONFIGS_FILE)) {
        const content = fs.readFileSync(TMUX_CONFIGS_FILE, 'utf-8');
        const configs = JSON.parse(content) as TmuxSessionConfig[];
        for (const config of configs) {
          this.tmuxSessionConfigs.set(config.name, config);
          // A session the app launched Codex in stays a Codex session across a
          // daemon restart (until its process shows up, it must never be read
          // as a Claude session of the same folder).
          if (config.agent && config.startCli !== false)
            this.watcher.noteSessionAgent?.(config.name, config.agent);
        }
        console.log(`WebSocket: Loaded ${configs.length} saved tmux session configs`);
      }
    } catch (err) {
      console.error('Failed to load tmux session configs:', err);
    }
  }

  private saveTmuxSessionConfigs(): void {
    try {
      const dir = path.dirname(TMUX_CONFIGS_FILE);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const configs = Array.from(this.tmuxSessionConfigs.values());
      atomicWriteFileSync(TMUX_CONFIGS_FILE, JSON.stringify(configs, null, 2));
    } catch (err) {
      console.error('Failed to save tmux session configs:', err);
    }
  }

  /** Per-session model / effort chooser (model/service.ts). */
  private createModelService(): ModelService {
    const svc = new ModelService({
      agentOf: (id) => (this.watcher.agentFor?.(id)?.id === 'codex' ? 'codex' : 'claude'),
      configDirOf: (id) => this.watcher.profileFor?.(id)?.home,
      transcriptState: (id) => this.watcher.transcriptModelStateFor?.(id),
      launchConfig: (id) => {
        const c = this.tmuxSessionConfigs.get(id);
        return c ? { model: c.model, effort: c.effort } : undefined;
      },
      saveConfig: (id, v) => {
        const c = this.tmuxSessionConfigs.get(id);
        if (!c) return;
        if (isValidModelId(v.model)) c.model = v.model;
        if (isValidEffort(v.effort)) c.effort = v.effort;
        this.saveTmuxSessionConfigs();
      },
      isWorking: (id) => this.watcher.isSessionWorking?.(id) ?? false,
      sessionExists: (id) => this.injector.checkSessionExists(id),
      send: (id, text) => this.injector.sendInputDetailed(text, id),
      capture: (id, lines) => this.injector.captureTmuxPane(id, lines, { ansi: true }),
      pressKey: (id, key) => this.injector.sendKeypress(key, id),
      hasChoiceBox: (id, pane) =>
        !!this.watcher.agentFor?.(id)?.terminal.detectActiveChoicePrompt(pane),
      codexFooter: (pane) => parseCodexStatusLine(pane),
      broadcast: (sessionId, state) => this.broadcast(SESSION_MODEL_EVENT, { sessionId, state }),
    });
    this.watcher.modelStateFor = (id) => svc.stateFor(id);
    return svc;
  }

  /** Per-session Claude permission mode (permission-mode/service.ts). */
  private createPermissionModeService(): PermissionModeService {
    const svc = new PermissionModeService({
      agentOf: (id) => (this.watcher.agentFor?.(id)?.id === 'codex' ? 'codex' : 'claude'),
      transcriptState: (id) => this.watcher.transcriptPermissionModeFor?.(id) ?? null,
      launchConfig: (id) => {
        const c = this.tmuxSessionConfigs.get(id);
        return c
          ? { mode: c.permissionMode, launched: c.launchPermissionMode, at: c.permissionModeAt }
          : undefined;
      },
      saveMode: (id, mode, at) => {
        const c = this.tmuxSessionConfigs.get(id);
        if (!c) return;
        // Which modes the running process can reach depends on how it started.
        if (c.permissionMode !== mode) c.launchPermissionMode ??= c.permissionMode ?? 'default';
        c.permissionMode = mode;
        c.permissionModeAt = at;
        this.saveTmuxSessionConfigs();
      },
      isWorking: (id) => this.watcher.isSessionWorking?.(id) ?? false,
      hasPendingPrompt: (id) => !!this.watcher.pendingPromptFor?.(id),
      sessionExists: (id) => this.injector.checkSessionExists(id),
      capture: (id) => this.capturePaneNoted(id),
      pressCycleKey: (id, check, opts) => this.injector.pressKeyGuarded('BTab', id, check, opts),
      withHold: (id, fn) => this.injector.withHold(id, fn),
      broadcast: (sessionId, state) => this.broadcast(PERMISSION_MODE_EVENT, { sessionId, state }),
    });
    this.watcher.permissionModeStateFor = (id) => {
      svc.lookOnce(id);
      return svc.stateFor(id);
    };
    return svc;
  }

  /** Capture a pane and feed the caches that read captures (footer, choice box). */
  private async capturePaneNoted(sessionId: string): Promise<string> {
    const pane = await this.injector.captureTmuxPane(sessionId, BOX_CAPTURE_LINES, { ansi: true });
    if (pane) {
      this.backgroundWork.noteCapture(sessionId, pane);
      this.watcher.noteStartupPane?.(sessionId, pane);
    }
    return pane;
  }

  private storeTmuxSessionConfig(
    name: string,
    workingDir: string,
    startCli: boolean = true,
    opts: {
      permissionMode?: PermissionMode;
      launchPermissionMode?: 'default' | PermissionMode;
      sameProcess?: boolean;
      agent?: 'claude' | 'codex';
      profileId?: string;
      model?: string;
      effort?: string;
    } = {}
  ): void {
    if (!opts.sameProcess) this.permissionMode?.forget(name);
    const modeAt = opts.sameProcess
      ? this.tmuxSessionConfigs.get(name)?.permissionModeAt
      : Date.now();
    this.tmuxSessionConfigs.set(name, {
      name,
      workingDir,
      startCli,
      lastUsed: Date.now(),
      ...(opts.permissionMode ? { permissionMode: opts.permissionMode } : {}),
      ...(opts.launchPermissionMode ? { launchPermissionMode: opts.launchPermissionMode } : {}),
      ...(modeAt !== undefined ? { permissionModeAt: modeAt } : {}),
      ...(opts.agent && opts.agent !== 'claude' ? { agent: opts.agent } : {}),
      ...(opts.profileId && !this.watcher.profiles?.get(opts.profileId)?.isDefault
        ? { profileId: opts.profileId }
        : {}),
      ...(isValidModelId(opts.model) ? { model: opts.model } : {}),
      ...(isValidEffort(opts.effort) ? { effort: opts.effort } : {}),
    });
    this.saveTmuxSessionConfigs();
    console.log(`WebSocket: Stored tmux session config for "${name}" (${workingDir})`);
  }

  // --- Connection management ---

  private handleConnection(ws: WebSocket, req: IncomingMessage, listenerPort: number): void {
    const clientId = uuidv4();
    const remoteAddress = req.socket.remoteAddress || '';
    const isLocal =
      remoteAddress === '127.0.0.1' ||
      remoteAddress === '::1' ||
      remoteAddress === '::ffff:127.0.0.1';
    const client: AuthenticatedClient = {
      id: clientId,
      ws,
      authenticated: false,
      subscribed: false,
      listenerPort,
      isLocal,
      lastPongTime: Date.now(),
      connectedAt: Date.now(),
      origin: null,
      remoteAddress,
    };
    const xff = req.headers?.['x-forwarded-for'];
    if (xff) client.forwardedFor = Array.isArray(xff) ? xff.join(', ') : xff;
    const h = req.headers || {};
    const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
    const ua = one(h['user-agent']);
    if (ua) client.userAgent = ua;
    client.upgrade = {
      peer: remoteAddress,
      proxied: !!(
        h['x-forwarded-for'] ||
        h['forwarded'] ||
        h['x-real-ip'] ||
        h['x-forwarded-host']
      ),
      host: one(h.host),
      origin: one(h.origin),
    };

    this.clients.set(clientId, client);
    console.log(`WebSocket: Client connected (${clientId})`);

    // Server-initiated liveness ping. The browser auto-answers native ping frames
    // with a pong, keeping lastPongTime fresh without relying on the client's own
    // app-level ping. Cleared on close/error below.
    const serverPingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.ping();
        } catch {
          // ignore — the close/error handlers will clean up
        }
      }
    }, WebSocketHandler.SERVER_PING_INTERVAL_MS);

    // Native pong (reply to ws.ping()) refreshes liveness, same as app-level ping.
    ws.on('pong', () => {
      client.lastPongTime = Date.now();
    });

    ws.on('message', (data) => {
      try {
        const message: WebSocketMessage = JSON.parse(data.toString());
        this.handleMessage(client, message);
      } catch (err) {
        this.sendError(ws, 'Invalid JSON message');
      }
    });

    ws.on('close', (code, reason) => {
      clearInterval(serverPingInterval);
      this.clients.delete(clientId);
      this.pairing.clientGone(clientId);
      this.heraldVoice?.clientGone(clientId);
      this.review?.dropClient(clientId);
      this.subAgentWatcher?.hubInstance?.dropClient(clientId);
      console.log(formatDisconnectLine(client, code, reason?.toString() || '', Date.now()));
    });

    ws.on('error', (err) => {
      clearInterval(serverPingInterval);
      console.error(`WebSocket: Client error (${clientId}):`, err);
      this.clients.delete(clientId);
      this.pairing.clientGone(clientId);
      this.heraldVoice?.clientGone(clientId);
      this.review?.dropClient(clientId);
    });

    this.send(ws, {
      type: 'connected',
      success: true,
      payload: { clientId },
    });
  }

  // --- Message dispatch ---

  private handleMessage(client: AuthenticatedClient, message: WebSocketMessage): void {
    const { type, token, payload, requestId } = message;
    client.lastMessageAt = Date.now();
    // Audio chunks arrive ~10/s while someone talks, speaking heartbeats ~1/s
    // while Herald plays: never log them.
    if (type !== 'ping' && type !== 'herald_voice_audio' && type !== 'herald_speaking') {
      // Polled read-only requests are summarised once a minute (ws-log.ts).
      if (logRecv(type))
        console.log(`WebSocket: >> recv ${type} (${requestId || 'no-id'}) from ${client.id}`);
      updateLastActivity();
    }

    // Authenticate first
    if (type === 'authenticate') {
      const expectedToken = client.listenerPort
        ? this.tokenMap.get(client.listenerPort)
        : undefined;

      const authPayload =
        (payload as { deviceId?: string; origin?: string; clientInfo?: unknown }) || {};
      client.clientInfo = sanitizeClientInfo(authPayload.clientInfo);
      const topLevelOrigin = (message as { origin?: unknown }).origin;
      const providedOrigin =
        typeof topLevelOrigin === 'string' && topLevelOrigin
          ? topLevelOrigin
          : typeof authPayload.origin === 'string' && authPayload.origin
            ? authPayload.origin
            : null;

      const listener = this.config.listeners.find((l) => l.port === client.listenerPort);
      const origins = listener?.remoteCapabilities?.origins;

      // --- Paired-device token (cdt1.<id>.<secret>) ---
      if (isDeviceToken(token)) {
        const device = this.devices.verify(token);
        const allowedOrigins = listener?.remoteCapabilities?.allowedOrigins;
        const originOk =
          !Array.isArray(allowedOrigins) ||
          allowedOrigins.length === 0 ||
          (!!providedOrigin && allowedOrigins.includes(providedOrigin));
        if (!device || !originOk) {
          this.send(client.ws, {
            type: 'authenticated',
            success: false,
            error: device ? 'origin_not_allowed' : 'device_revoked',
            requestId,
          });
          console.log(
            `WebSocket: Client rejected (${client.id}) - ${device ? 'origin not allowed' : 'unknown or revoked device token'}`
          );
          return;
        }
        client.authenticated = true;
        client.scope = 'full';
        client.authKind = 'device';
        client.pairedDeviceId = device.id;
        client.deviceCapabilities = device.capabilities;
        client.deviceId = authPayload.deviceId;
        client.origin = providedOrigin;
        this.devices.touch(device.id);
        this.send(client.ws, {
          type: 'authenticated',
          success: true,
          isLocal: client.isLocal,
          gitEnabled: this.config.git,
          authKind: 'device',
          deviceId: device.id,
          daemonId: this.identity.id,
          daemonName: this.identity.name,
          requestId,
        });
        console.log(
          `WebSocket: Client authenticated (${client.id}) as device "${device.name}" (${device.id})`
        );
        console.log(formatClientInfoLine(client));
        return;
      }

      // --- Per-origin credential path (only when origins[] is configured) ---
      if (Array.isArray(origins) && origins.length > 0) {
        const matched = origins.find(
          (o) => !o.disabled && o.origin === providedOrigin && o.token === token
        );
        if (matched) {
          client.authenticated = true;
          client.scope = 'full';
          client.deviceId = authPayload.deviceId;
          client.origin = providedOrigin;
          client.originCredential = matched;
          client.authKind = 'origin';

          this.send(client.ws, {
            type: 'authenticated',
            success: true,
            isLocal: client.isLocal,
            gitEnabled: this.config.git,
            requestId,
          });
          console.log(
            `WebSocket: Client authenticated (${client.id}) on port ${client.listenerPort} via per-origin credential origin=${providedOrigin ?? 'none'}`
          );
          console.log(formatClientInfoLine(client));
          return;
        }
        // No matching per-origin credential — fall through to the listener-token
        // path below (so a valid listener token still works alongside origins[]).
      }

      // Scoped trigger credential: may ONLY fire Herald triggers (see handleMessage).
      const triggerCred =
        token !== undefined && !(expectedToken && token === expectedToken)
          ? this.heraldTrigger.identify(token)
          : null;
      if (triggerCred) {
        client.authenticated = true;
        client.scope = 'trigger';
        client.authKind = 'trigger';
        client.triggerCredential = triggerCred;
        client.origin = providedOrigin;
        this.send(client.ws, {
          type: 'authenticated',
          success: true,
          isLocal: client.isLocal,
          scope: 'trigger',
          requestId,
        });
        console.log(
          `WebSocket: Client authenticated (${client.id}) with trigger token "${triggerCred.name}"`
        );
        console.log(formatClientInfoLine(client));
        return;
      }

      if (expectedToken && token === expectedToken) {
        const allowedOrigins = listener?.remoteCapabilities?.allowedOrigins;
        if (Array.isArray(allowedOrigins) && allowedOrigins.length > 0) {
          if (!providedOrigin || !allowedOrigins.includes(providedOrigin)) {
            this.send(client.ws, {
              type: 'authenticated',
              success: false,
              error: 'origin_not_allowed',
              requestId,
            });
            console.log(
              `WebSocket: Client rejected (${client.id}) on port ${client.listenerPort} — origin "${providedOrigin}" not in allowedOrigins`
            );
            return;
          }
        }

        client.authenticated = true;
        client.scope = 'full';
        client.authKind = 'legacy';
        client.deviceId = authPayload.deviceId;
        client.origin = providedOrigin;

        this.send(client.ws, {
          type: 'authenticated',
          success: true,
          isLocal: client.isLocal,
          gitEnabled: this.config.git,
          authKind: 'legacy',
          daemonId: this.identity.id,
          daemonName: this.identity.name,
          requestId,
        });
        console.log(
          `WebSocket: Client authenticated (${client.id}) on port ${client.listenerPort} isLocal=${client.isLocal} origin=${providedOrigin ?? 'none'}`
        );
        console.log(formatClientInfoLine(client));
      } else {
        this.send(client.ws, {
          type: 'authenticated',
          success: false,
          error: 'Invalid token',
          requestId,
        });
      }
      return;
    }

    // The pairing handshake is the only thing an unauthenticated socket may do.
    if (WebSocketHandler.PAIR_UNAUTH_TYPES.has(type)) {
      this.handleUnauthPairing(client, type, payload, requestId);
      return;
    }

    // All other messages require authentication
    if (!client.authenticated) {
      this.send(client.ws, {
        type: 'error',
        success: false,
        error: 'Not authenticated',
        requestId,
      });
      return;
    }

    // The trigger token can fire triggers (and keep its socket alive), nothing else.
    if (client.scope === 'trigger' && type !== 'herald_trigger' && type !== 'ping') {
      this.send(client.ws, {
        type,
        success: false,
        error: 'Forbidden: this credential can only fire Herald triggers',
        payload: { code: 'forbidden' },
        requestId,
      });
      return;
    }

    // Trivial inline handlers
    if (type === 'ping') {
      client.lastPongTime = Date.now();
      if (client.deviceId) {
        this.push.updateDeviceLastSeen(client.deviceId);
      }
      if (client.pairedDeviceId) this.devices.touch(client.pairedDeviceId);
      this.send(client.ws, {
        type: 'pong',
        success: true,
        requestId,
      });
      return;
    }

    if (type === 'rotate_token') {
      this.handleRotateToken(client, requestId);
      return;
    }

    // Dispatch to registered handlers
    const handler = this.handlers.get(type);
    if (handler) {
      let result;
      try {
        result = handler(client, payload, requestId);
      } catch (err) {
        console.error(`Handler error for ${type}:`, err);
        this.send(client.ws, {
          type: 'error',
          success: false,
          error: `Internal error handling ${type}`,
          requestId,
        });
        return;
      }
      // If handler returns a promise, catch any unhandled errors
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch((err) => {
          console.error(`Handler error for ${type}:`, err);
          this.send(client.ws, {
            type: 'error',
            success: false,
            error: `Internal error handling ${type}`,
            requestId,
          });
        });
      }
    } else {
      this.send(client.ws, {
        type: 'error',
        success: false,
        error: `Unknown message type: ${type}`,
        requestId,
      });
    }
  }

  // --- Token rotation (kept inline — modifies auth state) ---

  private handleRotateToken(client: AuthenticatedClient, requestId?: string): void {
    try {
      if (!client.listenerPort) {
        throw new Error('Client has no listener port');
      }

      const newToken = crypto.randomBytes(32).toString('hex');

      const config = loadConfig();
      const listenerIndex = config.listeners.findIndex((l) => l.port === client.listenerPort);
      if (listenerIndex === -1) {
        throw new Error(`Listener not found for port ${client.listenerPort}`);
      }
      config.listeners[listenerIndex].token = newToken;
      saveConfig(config);

      this.tokenMap.set(client.listenerPort, newToken);

      this.send(client.ws, {
        type: 'token_rotated',
        success: true,
        payload: { newToken },
        requestId,
      });

      console.log(`WebSocket: Token rotated successfully for port ${client.listenerPort}`);

      for (const [id, c] of this.clients) {
        if (id !== client.id && c.authenticated && c.listenerPort === client.listenerPort) {
          this.send(c.ws, {
            type: 'token_invalidated',
            success: true,
            payload: { reason: 'Token has been rotated' },
          });
          c.authenticated = false;
          c.subscribed = false;
        }
      }
    } catch (err) {
      console.error('Failed to rotate token:', err);
      this.send(client.ws, {
        type: 'token_rotated',
        success: false,
        error: 'Failed to rotate token',
        requestId,
      });
    }
  }

  // --- Pairing ---

  /** index.ts hands over the persisted identity (tests keep an ephemeral one). */
  setIdentity(identity: DaemonIdentity): void {
    this.identity = identity;
  }

  getIdentity(): DaemonIdentity {
    return this.identity;
  }

  private pairingNetwork(client: AuthenticatedClient) {
    return classifyTriggerOrigin({
      peer: client.remoteAddress || '',
      forwardedFor: client.forwardedFor,
      trustedProxies: resolveTriggerConfig(this.config.herald).trustedProxies,
    });
  }

  private handleUnauthPairing(
    client: AuthenticatedClient,
    type: string,
    payload: unknown,
    requestId?: string
  ): void {
    const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
    const origin = this.pairingNetwork(client);
    const answer = (
      r:
        | { ok: true; payload: unknown }
        | { ok: false; code: string; error: string; retryAfterMs?: number; attemptsLeft?: number }
    ) =>
      this.send(client.ws, {
        type,
        success: r.ok,
        payload: r.ok
          ? r.payload
          : { code: r.code, retryAfterMs: r.retryAfterMs, attemptsLeft: r.attemptsLeft },
        ...(r.ok ? {} : { error: r.error }),
        requestId,
      });

    switch (type) {
      case 'pair_hello':
        answer({
          ok: true,
          payload: {
            daemonId: this.identity.id,
            name: this.identity.name,
            version: this.identity.version,
            pairing: this.config.pairing !== false,
            codePairing:
              this.config.pairing !== false &&
              (origin.network !== 'public' || this.config.pairingAllowPublic === true),
            // Only on a fresh daemon, and only to trusted networks.
            ...(isSetupMode(this.config) && origin.network !== 'public' && origin.network !== 'home'
              ? {
                  setupMode: true,
                  localAutoPair: this.localAutoPair(client),
                  // Docker: the first code is in `docker compose logs`, not a terminal.
                  ...(containerInfo() ? { container: true } : {}),
                }
              : {}),
          },
        });
        return;
      case 'setup_pair_local': {
        if (!this.localAutoPair(client)) {
          this.auditLog.append({
            ts: Date.now(),
            origin: {
              addr: origin.client,
              clientId: client.id,
              isLocal: client.isLocal,
              tls: false,
              origin: null,
            },
            action: 'setup_pair_local',
            payload: { reason: 'not_allowed' },
            result: { ok: false },
            durationMs: 0,
          });
          answer({
            ok: false,
            code: 'not_allowed',
            error:
              'Automatic pairing only works from a browser on the server itself, before any device is paired',
          });
          return;
        }
        let issued: ReturnType<DeviceRegistry['create']>;
        try {
          issued = this.devices.create({
            name: typeof p.deviceName === 'string' ? p.deviceName : 'This computer',
            platform: normalizePlatformSafe(p.platform),
            via: 'setup_local',
          });
        } catch {
          answer({ ok: false, code: 'registry_error', error: 'Could not save the device' });
          return;
        }
        console.log(
          `Pairing: "${issued.device.name}" paired automatically from this machine (first-run setup)`
        );
        this.auditLog.append({
          ts: Date.now(),
          origin: {
            addr: origin.client,
            clientId: client.id,
            isLocal: client.isLocal,
            tls: false,
            origin: null,
          },
          action: 'setup_pair_local',
          payload: { deviceId: issued.device.id, deviceName: issued.device.name },
          result: { ok: true },
          durationMs: 0,
        });
        answer({
          ok: true,
          payload: {
            status: 'approved',
            pairingId: 'local',
            token: issued.token,
            deviceId: issued.device.id,
            deviceName: issued.device.name,
            daemonId: this.identity.id,
            daemonName: this.identity.name,
          },
        });
        return;
      }
      case 'pair_request': {
        const r = this.pairing.request({
          clientId: client.id,
          addr: origin.client,
          network: origin.network,
          deviceName: p.deviceName,
          platform: p.platform,
          publicNonce: p.publicNonce,
        });
        answer(
          r.ok
            ? {
                ok: true,
                payload: {
                  pairingId: r.pairingId,
                  expiresAt: r.expiresAt,
                  daemonId: this.identity.id,
                  daemonName: this.identity.name,
                },
              }
            : r
        );
        return;
      }
      case 'pair_confirm': {
        const r = this.pairing.confirm({
          clientId: client.id,
          addr: origin.client,
          pairingId: p.pairingId,
          code: p.code,
        });
        answer(r.ok ? { ok: true, payload: r.result } : r);
        return;
      }
      case 'pair_redeem_qr': {
        const r = this.pairing.redeemQr({
          clientId: client.id,
          addr: origin.client,
          otp: p.otp,
          deviceName: p.deviceName,
          platform: p.platform,
        });
        answer(r.ok ? { ok: true, payload: r.result } : r);
        return;
      }
    }
  }

  /** First-run, loopback-only pairing without a code (setup/gate.ts). */
  private localAutoPair(client: AuthenticatedClient): boolean {
    return localAutoPairAllowed({
      setupMode: isSetupMode(this.config),
      deviceCount: this.devices.list().length,
      pairingEnabled: this.config.pairing !== false,
      upgrade: client.upgrade ?? {
        peer: client.remoteAddress || '',
        proxied: !!client.forwardedFor,
      },
    });
  }

  /** A pairing request was decided elsewhere: tell the waiting requester. */
  private deliverPairResult(clientId: string, result: PairResult): void {
    const c = this.clients.get(clientId);
    if (!c || c.ws.readyState !== WebSocket.OPEN) return;
    this.send(c.ws, { type: 'pair_result', success: true, payload: result });
  }

  /** The pending list goes to every signed-in (full scope) client, subscribed or not. */
  private broadcastPairPending(pending: PendingPairing[]): void {
    const msg = JSON.stringify({ type: 'pair_pending', success: true, payload: { pending } });
    for (const c of this.clients.values()) {
      if (!c.authenticated || c.scope === 'trigger' || c.ws.readyState !== WebSocket.OPEN) continue;
      c.ws.send(msg);
    }
  }

  /** Revoked: close the device's sockets now. Returns how many were closed. */
  private disconnectDevice(deviceId: string): number {
    let n = 0;
    for (const [id, c] of this.clients) {
      if (c.pairedDeviceId !== deviceId) continue;
      n++;
      this.send(c.ws, {
        type: 'token_invalidated',
        success: true,
        payload: { reason: 'device_revoked' },
      });
      c.authenticated = false;
      c.subscribed = false;
      try {
        c.ws.close(WebSocketHandler.CLOSE_DEVICE_REVOKED, 'device_revoked');
      } catch {
        c.ws.terminate();
      }
      this.clients.delete(id);
      this.pairing.clientGone(id);
    }
    return n;
  }

  // --- Shared helpers ---

  private requireRemoteCapability(
    client: AuthenticatedClient,
    action: 'exec' | 'dispatch' | 'write'
  ): string | null {
    const listener = this.config.listeners.find((l) => l.port === client.listenerPort);
    const caps = listener?.remoteCapabilities;

    if (!caps?.enabled) return 'capability_disabled';

    let actionEnabled = false;
    if (action === 'exec') actionEnabled = Boolean(caps.exec?.enabled);
    else if (action === 'dispatch') actionEnabled = Boolean(caps.dispatch?.enabled);
    else if (action === 'write') actionEnabled = Boolean(caps.write?.enabled);

    if (!actionEnabled) return 'capability_disabled';

    // Per-origin capability narrowing: when the client authenticated against an
    // origins[] credential that explicitly disables this action, deny even if the
    // listener allows it. An absent per-origin cap leaves the listener decision intact.
    const originCaps = client.originCredential?.capabilities;
    if (originCaps && originCaps[action] === false) {
      return 'capability_disabled';
    }
    // Same narrowing for a paired device's own capabilities.
    if (client.deviceCapabilities && client.deviceCapabilities[action] === false) {
      return 'capability_disabled';
    }

    const requireSecure = caps.requireLoopbackOrTls !== false;
    if (requireSecure) {
      const isTls = Boolean(listener?.tls);
      if (!client.isLocal && !isTls) return 'transport_insecure';
    }

    return null;
  }

  private getProjectRoot(sessionId?: string): string | null {
    if (sessionId) {
      const conv = this.watcher.getConversationInfo(sessionId);
      if (conv?.projectPath) {
        return conv.projectPath;
      }
    }
    const conv = this.watcher.getActiveConversation();
    if (conv?.projectPath) {
      return conv.projectPath;
    }
    return null;
  }

  // --- Send / broadcast ---

  private send(ws: WebSocket, response: WebSocketResponse): void {
    if (ws.readyState === WebSocket.OPEN) {
      const data = JSON.stringify(response);
      if (
        response.type !== 'pong' &&
        response.requestId &&
        logSend(response.type, response.success)
      ) {
        console.log(
          `WebSocket: << send ${response.type} (${response.requestId}) ${data.length} bytes`
        );
      }
      ws.send(data);
    } else {
      console.log(
        `WebSocket: !! send FAILED - ws not open (state: ${ws.readyState}) for ${response.type}`
      );
    }
  }

  /** Display name of a session for notifications: its custom name, else its tmux name. */
  private notificationNameFor(sessionId: string): string {
    const named = this.sessionNameStore.get(sessionId);
    if (named) return named;
    const tmux = this.watcher.getTmuxSessionForConversation?.(sessionId) || undefined;
    return (tmux && this.sessionNameStore.get(tmux)) || tmux || sessionId;
  }

  private handleStatusChange(data: StatusChangeData): void {
    this.broadcast('status_change', data, data.sessionId);

    if (data.isWaitingForInput && data.sessionId) {
      this.escalateWaiting(data.sessionId, data.currentActivity, data.lastMessage?.content);
    } else if (!data.isWaitingForInput && data.sessionId) {
      this.escalation.acknowledgeSession(data.sessionId);
    }
  }

  /** Sessions whose pane is being captured before a needs-input decision (one at a time). */
  private waitCaptureInFlight = new Set<string>();

  /**
   * A session waits: notify 'needs_input' when it needs the user (a pending
   * prompt, a pane-only approval or AskUserQuestion box, a trust prompt, or a
   * turn ending on a question), else 'waiting_for_input' (done, in-app only by
   * default). A tool approval known only from the transcript may just be a
   * tool running in bypass or auto mode: judged by the live mode, on a fresh
   * capture (in auto one that shows no box: background-work.ts).
   */
  private escalateWaiting(
    sessionId: string,
    currentActivity: string | undefined,
    fallbackContent: string | undefined,
    opts: { captured?: boolean } = {}
  ): void {
    const info = this.watcher.attentionFor?.(sessionId);
    const paneApproval = currentActivity === PANE_APPROVAL_ACTIVITY;
    if (info?.stoppedByUser && !paneApproval) {
      // They did it themselves: no news, and what it was asking is settled.
      this.escalation.acknowledgeSession(sessionId);
      return;
    }
    const prompt = info?.prompt ?? null;
    const needsYou = paneApproval || info?.attention === 'needs_you';
    if (!needsYou && !info?.lastText && !fallbackContent) return;

    if (needsYou && prompt?.kind === 'approval' && !paneApproval) {
      const boxOnScreen = !!this.watcher.onScreenChoiceFor?.(sessionId);
      if (!boxOnScreen) {
        const footer = this.backgroundWork.footer(sessionId);
        const mode = footer?.mode ?? this.permissionMode?.stateFor(sessionId)?.mode;
        const bypass = mode === 'bypassPermissions';
        if (bypass && (footer?.mode || opts.captured)) {
          console.log(`Escalation: "${sessionId}" runs in bypass mode — pending tool is running`);
          return;
        }
        // Bypass from the transcript or the launch may be out of date, and an
        // auto footer that did not settle it is older than the pending tool.
        // Any other mode: the box itself says what is asked, and a second alert for the
        // same approval is spared.
        if (!opts.captured) {
          this.captureThenEscalate(sessionId, currentActivity, fallbackContent);
          return;
        }
      }
    }

    const auto = prompt?.autoConfirm;
    const content = prompt
      ? promptNotification(prompt)
      : needsYou && paneApproval
        ? 'Approval needed'
        : info?.lastText || fallbackContent || 'Waiting for input';
    // The same approval, alerted from the transcript before its box was drawn, or from
    // the pane before the transcript had its call.
    const seenAs = prompt ? this.otherPromptKeys(sessionId) : [];
    const event: EscalationEvent = {
      eventType: needsYou ? 'needs_input' : 'waiting_for_input',
      sessionId,
      sessionName: this.notificationNameFor(sessionId),
      content,
      ...(auto && !auto.source ? { immediate: true } : {}),
      ...(seenAs.length ? { sameAs: seenAs } : {}),
      ...(paneApproval && !prompt
        ? { episodeKey: `pane-approval:${info?.episodeKey ?? ''}` }
        : info?.episodeKey
          ? { episodeKey: info.episodeKey }
          : {}),
    };
    const result = this.escalation.handleEvent(event);
    if (result.shouldBroadcast) {
      console.log(`Escalation: ${event.eventType} for session "${event.sessionName}"`);
    }
  }

  /** Other episode keys the prompt now up may have been notified under. */
  private otherPromptKeys(sessionId: string): string[] {
    const sig = this.watcher.transcriptPromptSignatureFor?.(sessionId);
    return sig ? [`prompt:${sig}`] : [];
  }

  /** Before a push held by the rate limit: is what it is about still being asked? */
  private async promptStillOpen(sessionId: string, keys: ReadonlySet<string>): Promise<boolean> {
    // Nothing readable: better a late alert than none.
    if (!(await this.capturePaneNoted(sessionId))) return true;
    const info = this.watcher.attentionFor?.(sessionId);
    if (!info) return true;
    const asked = [...keys].filter((k) => k.startsWith('prompt:'));
    if (asked.length === 0) return info.attention === 'needs_you' || keys.size === 0;
    return [info.episodeKey, ...this.otherPromptKeys(sessionId)].some((k) => asked.includes(k));
  }

  /** Capture the pane (feeds the footer cache), then decide with fresh evidence. */
  private captureThenEscalate(
    sessionId: string,
    currentActivity: string | undefined,
    fallbackContent: string | undefined
  ): void {
    if (this.waitCaptureInFlight.has(sessionId)) return;
    this.waitCaptureInFlight.add(sessionId);
    void (async () => {
      try {
        await this.capturePaneNoted(sessionId);
        const status = this.watcher.getClientStatus?.(sessionId);
        if (status && !status.isWaitingForInput) {
          console.log(`Escalation: "${sessionId}" is working per its pane — no needs-input`);
          if (this.watcher.getStatus(sessionId).isWaitingForInput) {
            // Clients were just told it waits: correct that, and keep watching.
            const raw = { sessionId, isWaitingForInput: true, currentActivity };
            this.deferIdle(sessionId, { status: raw });
            this.broadcast('status_change', this.applyBackgroundOverlay(raw), sessionId);
          }
          return;
        }
        this.escalateWaiting(sessionId, currentActivity, fallbackContent, { captured: true });
      } catch (err) {
        console.error(`Escalation: pane capture for "${sessionId}" failed:`, err);
      } finally {
        this.waitCaptureInFlight.delete(sessionId);
      }
    })();
  }

  /** Overlay the background-work state on a watcher status payload. */
  private applyBackgroundOverlay<
    T extends { sessionId?: string; isWaitingForInput?: boolean; currentActivity?: string },
  >(data: T): T {
    if (!data || !data.isWaitingForInput || !data.sessionId) return data;
    if (typeof this.watcher.sessionOverlay !== 'function') return data;
    const o = this.watcher.sessionOverlay(data.sessionId, true, data.currentActivity);
    if (o.waiting) return data;
    return {
      ...data,
      isWaitingForInput: false,
      currentActivity: o.currentActivity ?? data.currentActivity,
      ...(o.backgroundWork ? { backgroundWork: o.backgroundWork } : {}),
    };
  }

  private runningAgentsFor(sessionId: string): number {
    if (!this.subAgentWatcher) return 0;
    const info = this.watcher.getConversationInfo?.(sessionId);
    const base = info?.path?.split('/').pop()?.replace('.jsonl', '');
    if (!base) return 0;
    return this.subAgentWatcher.getAgentTree([base]).runningCount || 0;
  }

  private deferIdle(
    sessionId: string,
    part: { status?: StatusChangeData; completed?: CompletedData }
  ): void {
    const cur = this.deferredIdle.get(sessionId) || { since: Date.now() };
    this.deferredIdle.set(sessionId, { ...cur, ...part });
    if (!this.deferredIdleTimer) {
      // In-memory (tracker + cached pane footers), except a bounded pane
      // re-check while a tool is pending (recheckRunningTool).
      this.deferredIdleTimer = setInterval(() => this.releaseDeferredIdle(), 5000);
      this.deferredIdleTimer.unref?.();
    }
  }

  /**
   * A tool counted as running (bypass / auto) while the transcript has it
   * pending: capture the pane again when the last look is getting old, since
   * auto mode can still raise an approval box. True = a capture is on its way,
   * decide on the next tick. One at a time per session, bounded by the
   * injector's tmux timeout; after FOOTER_TTL_MS without a readable pane this
   * gives up and the session counts as waiting.
   */
  private recheckRunningTool(sessionId: string, since: number): boolean {
    if (this.waitCaptureInFlight.has(sessionId)) return true;
    if (this.watcher.onScreenChoiceFor?.(sessionId)) return false;
    if (this.watcher.attentionFor?.(sessionId)?.prompt?.kind !== 'approval') return false;
    const mode = this.permissionMode?.stateFor(sessionId)?.mode;
    if (mode !== 'auto' && mode !== 'bypassPermissions') return false;
    const now = Date.now();
    const age = now - this.backgroundWork.capturedAt(sessionId);
    if (age > FOOTER_TTL_MS) return false;
    // Boxes come soon after the tool call: look often at first, then less.
    const every = mode === 'auto' ? Math.min(20_000, Math.max(4_000, (now - since) / 4)) : 20_000;
    if (age < every) return false;
    this.waitCaptureInFlight.add(sessionId);
    void this.capturePaneNoted(sessionId)
      .catch((err) => console.error(`Escalation: re-check of "${sessionId}" failed:`, err))
      .finally(() => this.waitCaptureInFlight.delete(sessionId));
    return true;
  }

  /** Background work done and the main thread still idle: run the normal waiting / finished flow now. */
  releaseDeferredIdle(): void {
    for (const [sessionId, d] of [...this.deferredIdle]) {
      const status = this.watcher.getStatus(sessionId);
      if (!status.isWaitingForInput) {
        // The main thread moved on (a new turn): its own events take over.
        this.deferredIdle.delete(sessionId);
        continue;
      }
      if (this.recheckRunningTool(sessionId, d.since)) continue;
      const o = this.watcher.sessionOverlay(sessionId, true, status.currentActivity);
      // Still running, unless another capture has seen a tool's approval box since.
      const box =
        !o.waiting &&
        !!this.watcher.onScreenChoiceFor?.(sessionId) &&
        this.watcher.attentionFor?.(sessionId)?.prompt?.kind === 'approval';
      if (!o.waiting && !box) continue;
      this.deferredIdle.delete(sessionId);
      if (d.status) {
        this.handleStatusChange({
          ...d.status,
          sessionId,
          isWaitingForInput: true,
          currentActivity: status.currentActivity,
        });
      }
      if (d.completed) {
        const event: EscalationEvent = { eventType: 'session_completed', ...d.completed };
        const result = this.escalation.handleEvent(event);
        if (result.shouldBroadcast) {
          console.log(
            `Escalation: session_completed broadcast for session "${d.completed.sessionName}"`
          );
        }
        this.broadcast('session_completed', d.completed);
      }
    }
    if (this.deferredIdle.size === 0 && this.deferredIdleTimer) {
      clearInterval(this.deferredIdleTimer);
      this.deferredIdleTimer = null;
    }
  }

  private sendError(ws: WebSocket, error: string): void {
    this.send(ws, {
      type: 'error',
      success: false,
      error,
    });
  }

  private broadcast(type: string, payload: unknown, sessionId?: string): void {
    const SESSION_SCOPED_TYPES = new Set(['conversation_update', 'status_change', 'compaction']);

    // Session-scoped events without a sessionId are dropped — never broadcast to everyone
    if (SESSION_SCOPED_TYPES.has(type) && !sessionId) {
      console.log(`WebSocket: Dropping session-scoped broadcast "${type}" with no sessionId`);
      return;
    }

    const message = JSON.stringify({
      type,
      success: true,
      payload,
      sessionId: sessionId || undefined,
    });

    for (const client of this.clients.values()) {
      if (!client.authenticated || !client.subscribed || client.ws.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (sessionId) {
        // Session-scoped: only deliver to clients subscribed to this exact session
        if (client.subscribedSessionId === sessionId) {
          client.ws.send(message);
        }
      } else {
        // Global events (other_session_activity, usage_warning, work_group_update, etc.): deliver to all
        client.ws.send(message);
      }
    }
  }

  // --- Public API ---

  getConnectedClientCount(): number {
    return this.clients.size;
  }

  getAuthenticatedClientCount(): number {
    return Array.from(this.clients.values()).filter((c) => c.authenticated).length;
  }

  shutdown(): void {
    clearInterval(this.deadConnectionInterval);
    clearInterval(this.pairingSweep);
    this.devices.shutdown();
    this.escalation.destroy();
    this.usageMonitor.stop();
    this.herald?.shutdown();
    this.heraldVoice?.shutdown();
    this.review?.shutdown();
    this.stuck?.shutdown();
    this.subagentAlerts?.dispose();
    this.model?.dispose();
  }
}
