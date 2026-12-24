import { EventEmitter } from 'events';
import WebSocket from 'ws';
import { Server } from 'http';

// Mock WebSocket classes
class MockWebSocket extends EventEmitter {
  readyState = WebSocket.OPEN;
  send = jest.fn();
  close = jest.fn();
}

class MockWebSocketServer extends EventEmitter {
  clients = new Set<MockWebSocket>();
  close = jest.fn((cb?: () => void) => cb?.());
}

jest.mock('ws', () => {
  return {
    __esModule: true,
    default: jest.fn().mockImplementation(() => new MockWebSocket()),
    WebSocket: jest.fn().mockImplementation(() => new MockWebSocket()),
    WebSocketServer: jest.fn().mockImplementation(() => new MockWebSocketServer()),
    OPEN: 1,
  };
});

// Mock the dependencies
const mockWatcher = new EventEmitter() as any;
mockWatcher.getMessages = jest.fn().mockReturnValue([]);
mockWatcher.getFreshMessages = jest.fn().mockReturnValue([]);
mockWatcher.getRecaps = jest.fn().mockReturnValue([]);
mockWatcher.getStatus = jest.fn().mockReturnValue({
  isRunning: true,
  isWaitingForInput: false,
  lastActivity: Date.now(),
});
mockWatcher.getSessions = jest.fn().mockReturnValue([]);
mockWatcher.getActiveSessionId = jest.fn().mockReturnValue('test-session');
mockWatcher.setActiveSession = jest.fn().mockReturnValue(true);
mockWatcher.getConversationChain = jest.fn().mockReturnValue([]);
mockWatcher.getActiveConversation = jest.fn().mockReturnValue(null);
mockWatcher.checkAndEmitPendingApproval = jest.fn();
mockWatcher.clearActiveSession = jest.fn();
mockWatcher.refreshTmuxPaths = jest.fn().mockResolvedValue(undefined);
mockWatcher.markSessionAsNew = jest.fn();
mockWatcher.getTmuxSessionForConversation = jest.fn().mockReturnValue(null);
mockWatcher.ensureConversationLoaded = jest.fn().mockReturnValue(false);
mockWatcher.getServerSummary = jest
  .fn()
  .mockResolvedValue({ sessions: [], totalSessions: 0, waitingCount: 0, workingCount: 0 });

const mockInjector = {
  sendInput: jest.fn().mockResolvedValue(true),
  // Guarded send (input-guard): delegates to sendInput so assertions stay on it.
  sendInputDetailed: jest.fn(async (input: string, session?: string) =>
    (await mockInjector.sendInput(input, session))
      ? { ok: true }
      : { ok: false, reason: 'tmux_error', code: 'send_failed', message: 'Failed' }
  ),
  sendTerminalTextDetailed: jest.fn().mockResolvedValue({ ok: true }),
  getActiveSession: jest.fn().mockReturnValue('claude'),
  setActiveSession: jest.fn(),
  checkSessionExists: jest.fn().mockResolvedValue(true),
} as any;

const mockStore = {
  getNotifications: jest.fn().mockReturnValue([]),
  addNotification: jest.fn(),
  markAsRead: jest.fn(),
  markAllAsRead: jest.fn(),
  getUnreadCount: jest.fn().mockReturnValue(0),
  deleteNotification: jest.fn(),
  getEscalation: jest.fn().mockReturnValue({
    events: {
      waiting_for_input: true,
      error_detected: true,
      session_completed: false,
      worker_waiting: true,
      worker_error: true,
      work_group_ready: true,
    },
    pushDelaySeconds: 300,
    rateLimitSeconds: 60,
    quietHours: { enabled: false, start: '22:00', end: '08:00' },
    mutedSessions: [],
  }),
  setEscalation: jest.fn(),
  getDevices: jest.fn().mockReturnValue([]),
  getDevice: jest.fn(),
  setDevice: jest.fn(),
  removeDevice: jest.fn(),
  isSessionMuted: jest.fn().mockReturnValue(false),
  muteSession: jest.fn(),
  unmuteSession: jest.fn(),
  addHistoryEntry: jest.fn(),
  getHistory: jest.fn().mockReturnValue([]),
} as any;

const mockPush = {
  registerDevice: jest.fn(),
  unregisterDevice: jest.fn(),
  updateDeviceLastSeen: jest.fn(),
  setInstantNotify: jest.fn(),
  scheduleWaitingNotification: jest.fn(),
  cancelPendingNotification: jest.fn(),
  getStore: jest.fn().mockReturnValue(mockStore),
  sendToAllDevices: jest.fn(),
} as any;

const mockServer = new EventEmitter() as unknown as Server;

import { WebSocketHandler } from '../src/websocket';
import { DaemonConfig } from '../src/types';

const mockListener = { port: 9877, token: 'test-token', tls: false };
const mockConfig: DaemonConfig = {
  port: 9877,
  token: 'test-token',
  tls: false,
  listeners: [mockListener],
  tmuxSession: 'claude',
  codeHome: '/home/test/.claude',
  mdnsEnabled: false,
  pushDelayMs: 60000,
  autoApproveTools: [],
  git: true,
};

// Never the real ~/.companion/tmux-sessions.json: a noted footer saves the mode.
beforeAll(() => {
  const proto = WebSocketHandler.prototype as any;
  jest.spyOn(proto, 'loadTmuxSessionConfigs').mockImplementation(() => undefined);
  jest.spyOn(proto, 'saveTmuxSessionConfigs').mockImplementation(() => undefined);
});

describe('WebSocketHandler', () => {
  let handler: WebSocketHandler;
  let mockWss: MockWebSocketServer;
  const token = 'test-token';

  beforeEach(() => {
    jest.clearAllMocks();
    handler = new WebSocketHandler(
      [{ server: mockServer, listener: mockListener }],
      mockConfig,
      mockWatcher,
      mockInjector,
      mockPush
    );
    // Access the internal WebSocketServer for testing (multi-listener: get the one for port 9877)
    mockWss = (handler as any).wssMap.get(9877);
  });

  describe('authentication', () => {
    it('should authenticate with valid token', () => {
      const mockClient = new MockWebSocket();
      mockWss.clients.add(mockClient);

      // Simulate connection
      mockWss.emit('connection', mockClient, { socket: { remoteAddress: '127.0.0.1' } });

      // Clear connection ack
      mockClient.send.mockClear();

      // Simulate auth message
      mockClient.emit(
        'message',
        JSON.stringify({
          type: 'authenticate',
          token: 'test-token',
          requestId: 'req-1',
        })
      );

      expect(mockClient.send).toHaveBeenCalledWith(expect.stringContaining('"success":true'));
    });

    it('should reject invalid token', () => {
      const mockClient = new MockWebSocket();
      mockWss.clients.add(mockClient);

      mockWss.emit('connection', mockClient, { socket: { remoteAddress: '127.0.0.1' } });
      mockClient.send.mockClear();

      mockClient.emit(
        'message',
        JSON.stringify({
          type: 'authenticate',
          token: 'wrong-token',
          requestId: 'req-1',
        })
      );

      expect(mockClient.send).toHaveBeenCalledWith(expect.stringContaining('"success":false'));
    });

    it('should reject messages before authentication', () => {
      const mockClient = new MockWebSocket();
      mockWss.clients.add(mockClient);

      mockWss.emit('connection', mockClient, { socket: { remoteAddress: '127.0.0.1' } });
      mockClient.send.mockClear();

      mockClient.emit(
        'message',
        JSON.stringify({
          type: 'subscribe',
          requestId: 'req-1',
        })
      );

      expect(mockClient.send).toHaveBeenCalledWith(expect.stringContaining('Not authenticated'));
    });
  });

  describe('message handling', () => {
    let authenticatedClient: MockWebSocket;

    beforeEach(() => {
      authenticatedClient = new MockWebSocket();
      mockWss.clients.add(authenticatedClient);
      mockWss.emit('connection', authenticatedClient, { socket: { remoteAddress: '127.0.0.1' } });

      // Authenticate
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'authenticate',
          token: 'test-token',
          requestId: 'auth-1',
        })
      );

      authenticatedClient.send.mockClear();
    });

    it('should handle subscribe message', () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'subscribe',
          requestId: 'req-1',
        })
      );

      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"success":true')
      );
    });

    it('should handle ping message', () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'ping',
          requestId: 'req-1',
        })
      );

      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"pong"')
      );
    });

    it('should handle get_highlights message', () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'get_highlights',
          requestId: 'req-1',
        })
      );

      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"highlights"')
      );
    });

    it('should handle get_full message', () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'get_full',
          requestId: 'req-1',
        })
      );

      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"full"')
      );
    });

    it('should handle get_status message', () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'get_status',
          requestId: 'req-1',
        })
      );

      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"status"')
      );
    });

    it('should handle get_sessions message', () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'get_sessions',
          requestId: 'req-1',
        })
      );

      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"sessions"')
      );
    });

    it('should handle switch_session message', async () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'switch_session',
          payload: { sessionId: 'test-session' },
          requestId: 'req-1',
        })
      );

      // Wait for async handling (resolveTmuxSession calls tmux list-sessions via exec)
      await new Promise((resolve) => setTimeout(resolve, 500));

      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"session_switched"')
      );
    });

    it('should handle send_input message', async () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'send_input',
          payload: { input: 'test input' },
          requestId: 'req-1',
        })
      );

      // Wait for async handling
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(mockInjector.sendInput).toHaveBeenCalledWith('test input', expect.anything());
    });

    it('send_input arms the target session bell and broadcasts it', async () => {
      const note = jest
        .spyOn((handler as any).escalation, 'noteUserInteraction')
        .mockReturnValue({ mode: 'auto', armedUntil: 123 });
      authenticatedClient.emit('message', JSON.stringify({ type: 'subscribe' }));
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'send_input',
          payload: { input: 'go on', tmuxSessionName: 'work-tmux' },
          requestId: 'req-bell',
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(note).toHaveBeenCalledWith('work-tmux');
      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"session_bell_changed"')
      );
      const sent = authenticatedClient.send.mock.calls
        .map((c: unknown[]) => JSON.parse(c[0] as string))
        .find((m: { type: string }) => m.type === 'session_bell_changed');
      expect(sent.payload).toEqual({ sessionId: 'work-tmux', mode: 'auto', armedUntil: 123 });
    });

    it('client_presence marks the session viewed, cancels its pushes, and is gone on disconnect', async () => {
      const escalation = (handler as any).escalation;
      const cancel = jest.spyOn(escalation, 'cancelPushes');
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'client_presence',
          payload: { sessionId: 'viewed-tmux', visible: true },
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(cancel).toHaveBeenCalledWith('viewed-tmux');
      expect(escalation.isViewed('viewed-tmux')).toBe(true);
      expect(escalation.isViewed('other')).toBe(false);

      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'client_presence',
          payload: { sessionId: 'viewed-tmux', visible: false },
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(escalation.isViewed('viewed-tmux')).toBe(false);

      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'client_presence',
          payload: { sessionId: 'viewed-tmux', visible: true },
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      authenticatedClient.emit('close');
      expect(escalation.isViewed('viewed-tmux')).toBe(false);
    });

    it('should handle register_push message', () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'register_push',
          payload: { fcmToken: 'test-token-123', deviceId: 'device-1' },
          requestId: 'req-1',
        })
      );

      expect(mockPush.registerDevice).toHaveBeenCalledWith(
        'device-1',
        'test-token-123',
        expect.objectContaining({ tokenType: 'fcm' })
      );
      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"push_registered"')
      );
    });

    it('should handle unknown message type', () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'unknown_type',
          requestId: 'req-1',
        })
      );

      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('Unknown message type')
      );
    });
  });

  describe('send_terminal_text', () => {
    let authenticatedClient: MockWebSocket;
    let mockTmux: any;
    let handlerWithTmux: WebSocketHandler;
    let tmuxWss: MockWebSocketServer;

    beforeEach(() => {
      mockInjector.sendTerminalTextDetailed.mockClear();
      mockTmux = {
        sendKeys: jest.fn().mockResolvedValue(true),
        sendRawKeys: jest.fn().mockResolvedValue(true),
        listSessions: jest.fn().mockResolvedValue([]),
        capturePane: jest.fn().mockResolvedValue(''),
        getHomeDir: jest.fn().mockReturnValue('/home/test'),
        sessionExists: jest.fn().mockResolvedValue(true),
        createSession: jest.fn().mockResolvedValue({ success: true }),
        killSession: jest.fn().mockResolvedValue(true),
        generateSessionName: jest.fn().mockReturnValue('test-session'),
        isGitRepo: jest.fn().mockResolvedValue(false),
        tagSession: jest.fn().mockResolvedValue(undefined),
      } as any;

      handlerWithTmux = new WebSocketHandler(
        [{ server: mockServer, listener: mockListener }],
        mockConfig,
        mockWatcher,
        mockInjector,
        mockPush,
        mockTmux
      );
      tmuxWss = (handlerWithTmux as any).wssMap.get(9877);

      authenticatedClient = new MockWebSocket();
      tmuxWss.clients.add(authenticatedClient);
      tmuxWss.emit('connection', authenticatedClient, { socket: { remoteAddress: '127.0.0.1' } });
      authenticatedClient.emit(
        'message',
        JSON.stringify({ type: 'authenticate', token: 'test-token', requestId: 'auth-1' })
      );
      authenticatedClient.send.mockClear();
    });

    it('should send the text through the injector', async () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'send_terminal_text',
          payload: { sessionName: 'claude', text: 'ls -la' },
          requestId: 'req-1',
        })
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockInjector.sendTerminalTextDetailed).toHaveBeenCalledWith('ls -la', 'claude');
      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"success":true')
      );
    });

    it('should say why the text was refused', async () => {
      mockInjector.sendTerminalTextDetailed.mockResolvedValueOnce({
        ok: false,
        reason: 'choice',
        code: 'prompt_waiting',
        message: 'Not sent: why',
      });

      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'send_terminal_text',
          payload: { sessionName: 'claude', text: 'echo hello' },
          requestId: 'req-2',
        })
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"payload":{"message":"Not sent: why"}')
      );
      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"success":false')
      );
    });

    it('should reject missing sessionName', async () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'send_terminal_text',
          payload: { text: 'ls' },
          requestId: 'req-3',
        })
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockInjector.sendTerminalTextDetailed).not.toHaveBeenCalled();
      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('Missing sessionName or text')
      );
    });

    it('should reject missing text', async () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'send_terminal_text',
          payload: { sessionName: 'claude' },
          requestId: 'req-4',
        })
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockInjector.sendTerminalTextDetailed).not.toHaveBeenCalled();
      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('Missing sessionName or text')
      );
    });

    it('should handle text with special characters', async () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'send_terminal_text',
          payload: { sessionName: 'claude', text: 'echo "hello world!" | grep -i \'hello\'' },
          requestId: 'req-5',
        })
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockInjector.sendTerminalTextDetailed).toHaveBeenCalledWith(
        'echo "hello world!" | grep -i \'hello\'',
        'claude'
      );
    });
  });

  describe('connection management', () => {
    it('should clean up on client close', () => {
      const mockClient = new MockWebSocket();
      mockWss.clients.add(mockClient);

      mockWss.emit('connection', mockClient, { socket: { remoteAddress: '127.0.0.1' } });

      // Authenticate and subscribe
      mockClient.emit('message', JSON.stringify({ type: 'authenticate', token: 'test-token' }));
      mockClient.emit('message', JSON.stringify({ type: 'subscribe' }));

      // Close connection
      mockClient.emit('close');
      mockWss.clients.delete(mockClient);

      // Handler should still work
      expect(handler.getConnectedClientCount()).toBe(0);
    });

    it('should handle malformed JSON messages', () => {
      const mockClient = new MockWebSocket();
      mockWss.clients.add(mockClient);

      mockWss.emit('connection', mockClient, { socket: { remoteAddress: '127.0.0.1' } });
      mockClient.send.mockClear();

      // Send malformed JSON
      mockClient.emit('message', 'not valid json');

      expect(mockClient.send).toHaveBeenCalledWith(expect.stringContaining('Invalid JSON'));
    });
  });

  describe('watcher events', () => {
    it('should forward conversation-update to subscribed clients', () => {
      const mockClient = new MockWebSocket();
      mockWss.clients.add(mockClient);
      mockWss.emit('connection', mockClient, { socket: { remoteAddress: '127.0.0.1' } });

      // Authenticate and subscribe to a specific session — broadcast() filters
      // session-scoped events (conversation_update, status_change, compaction)
      // by sessionId, so the client must be subscribed to the same id.
      mockClient.emit('message', JSON.stringify({ type: 'authenticate', token: 'test-token' }));
      mockClient.emit(
        'message',
        JSON.stringify({ type: 'subscribe', payload: { sessionId: 'test-session' } })
      );
      mockClient.send.mockClear();

      // Simulate watcher event with a matching sessionId
      mockWatcher.emit('conversation-update', {
        sessionId: 'test-session',
        messages: [],
        highlights: [],
      });

      expect(mockClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"conversation_update"')
      );
    });

    it('should forward status-change to subscribed clients', () => {
      const mockClient = new MockWebSocket();
      mockWss.clients.add(mockClient);
      mockWss.emit('connection', mockClient, { socket: { remoteAddress: '127.0.0.1' } });

      // Authenticate and subscribe to a specific session
      mockClient.emit('message', JSON.stringify({ type: 'authenticate', token: 'test-token' }));
      mockClient.emit(
        'message',
        JSON.stringify({ type: 'subscribe', payload: { sessionId: 'test-session' } })
      );
      mockClient.send.mockClear();

      // Simulate watcher status change with matching sessionId
      mockWatcher.emit('status-change', {
        sessionId: 'test-session',
        isWaitingForInput: true,
        lastMessage: { content: 'What should I do?' },
      });

      expect(mockClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"type":"status_change"')
      );
    });

    it('holds back needs-input while background agents run, then releases it once they finish', () => {
      const mockClient = new MockWebSocket();
      mockWss.clients.add(mockClient);
      mockWss.emit('connection', mockClient, { socket: { remoteAddress: '127.0.0.1' } });
      mockClient.emit('message', JSON.stringify({ type: 'authenticate', token: 'test-token' }));
      mockClient.emit(
        'message',
        JSON.stringify({ type: 'subscribe', payload: { sessionId: 'bg-session' } })
      );
      mockClient.send.mockClear();
      const escalate = jest.spyOn((handler as any).escalation, 'handleEvent');
      let running = true;
      mockWatcher.sessionOverlay = jest.fn(() =>
        running
          ? {
              waiting: false,
              backgroundWork: { agents: 2, shells: 0 },
              currentActivity: '2 agents running',
            }
          : { waiting: true }
      );
      mockWatcher.getStatus.mockReturnValue({
        isRunning: true,
        isWaitingForInput: true,
        lastActivity: 1,
      });
      try {
        // Only the latest handler reacts (older beforeEach handlers share the mock emitter).
        mockWatcher.removeAllListeners('status-change');
        mockWatcher.removeAllListeners('session-completed');
        handler = new WebSocketHandler(
          [{ server: mockServer, listener: mockListener }],
          mockConfig,
          mockWatcher,
          mockInjector,
          mockPush
        );
        const wss = (handler as any).wssMap.get(9877);
        const client = new MockWebSocket();
        wss.clients.add(client);
        wss.emit('connection', client, { socket: { remoteAddress: '127.0.0.1' } });
        client.emit('message', JSON.stringify({ type: 'authenticate', token: 'test-token' }));
        client.emit(
          'message',
          JSON.stringify({ type: 'subscribe', payload: { sessionId: 'bg-session' } })
        );
        client.send.mockClear();
        const esc = jest.spyOn((handler as any).escalation, 'handleEvent');

        mockWatcher.emit('status-change', {
          sessionId: 'bg-session',
          isWaitingForInput: true,
          lastMessage: { content: 'Dispatched 2 agents.' },
        });
        mockWatcher.emit('session-completed', {
          sessionId: 'bg-session',
          sessionName: 'bg',
          content: 'x',
        });
        const sent = client.send.mock.calls.map((c: unknown[]) => JSON.parse(c[0] as string));
        const status = sent.find((m: { type: string }) => m.type === 'status_change');
        expect(status.payload).toMatchObject({
          isWaitingForInput: false,
          backgroundWork: { agents: 2, shells: 0 },
          currentActivity: '2 agents running',
        });
        expect(esc).not.toHaveBeenCalled();
        expect(sent.some((m: { type: string }) => m.type === 'session_completed')).toBe(false);

        // Still running: nothing released.
        handler.releaseDeferredIdle();
        expect(esc).not.toHaveBeenCalled();

        // Work done, main thread still idle: the normal flow runs now.
        running = false;
        client.send.mockClear();
        handler.releaseDeferredIdle();
        expect(esc).toHaveBeenCalledWith(
          expect.objectContaining({ eventType: 'waiting_for_input', sessionId: 'bg-session' })
        );
        expect(esc).toHaveBeenCalledWith(
          expect.objectContaining({ eventType: 'session_completed', sessionId: 'bg-session' })
        );
        const after = client.send.mock.calls.map((c: unknown[]) => JSON.parse(c[0] as string));
        expect(
          after.find((m: { type: string }) => m.type === 'status_change').payload.isWaitingForInput
        ).toBe(true);
        // Released once.
        esc.mockClear();
        handler.releaseDeferredIdle();
        expect(esc).not.toHaveBeenCalled();
      } finally {
        escalate.mockRestore();
        delete mockWatcher.sessionOverlay;
        mockWatcher.getStatus.mockReturnValue({
          isRunning: true,
          isWaitingForInput: false,
          lastActivity: Date.now(),
        });
      }
    });

    it('should not forward events to unsubscribed clients', () => {
      const mockClient = new MockWebSocket();
      mockWss.clients.add(mockClient);
      mockWss.emit('connection', mockClient, { socket: { remoteAddress: '127.0.0.1' } });

      // Authenticate but don't subscribe
      mockClient.emit('message', JSON.stringify({ type: 'authenticate', token: 'test-token' }));
      mockClient.send.mockClear();

      // Simulate watcher event
      mockWatcher.emit('conversation-update', { messages: [], highlights: [] });

      expect(mockClient.send).not.toHaveBeenCalled();
    });
  });

  describe('client counts', () => {
    it('should track connected clients', () => {
      const mockClient1 = new MockWebSocket();
      const mockClient2 = new MockWebSocket();

      mockWss.clients.add(mockClient1);
      mockWss.clients.add(mockClient2);

      mockWss.emit('connection', mockClient1, { socket: { remoteAddress: '127.0.0.1' } });
      mockWss.emit('connection', mockClient2, { socket: { remoteAddress: '127.0.0.1' } });

      expect(handler.getConnectedClientCount()).toBe(2);
    });

    it('should track authenticated clients', () => {
      const mockClient1 = new MockWebSocket();
      const mockClient2 = new MockWebSocket();

      mockWss.clients.add(mockClient1);
      mockWss.clients.add(mockClient2);

      mockWss.emit('connection', mockClient1, { socket: { remoteAddress: '127.0.0.1' } });
      mockWss.emit('connection', mockClient2, { socket: { remoteAddress: '127.0.0.1' } });

      // Only authenticate one
      mockClient1.emit('message', JSON.stringify({ type: 'authenticate', token: 'test-token' }));

      expect(handler.getAuthenticatedClientCount()).toBe(1);
    });
  });

  describe('notification routing', () => {
    it('names the waiting session in the escalation event, not the active one', () => {
      const esc = jest.spyOn((handler as any).escalation, 'handleEvent');
      jest
        .spyOn((handler as any).sessionNameStore, 'get')
        .mockImplementation((id: unknown) => (id === 'work-tmux' ? 'API refactor' : undefined));
      mockInjector.getActiveSession.mockReturnValue('some-other-session');
      (handler as any).handleStatusChange({
        sessionId: 'work-tmux',
        isWaitingForInput: true,
        lastMessage: { content: 'Shall I continue?' },
      });
      expect(esc).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'work-tmux', sessionName: 'API refactor' })
      );
      esc.mockClear();
      (handler as any).handleStatusChange({
        sessionId: 'unnamed',
        isWaitingForInput: true,
        lastMessage: { content: 'Shall I continue?' },
      });
      expect(esc).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'unnamed', sessionName: 'unnamed' })
      );
      mockInjector.getActiveSession.mockReturnValue('claude');
    });

    describe('needs you vs done', () => {
      afterEach(() => {
        delete mockWatcher.attentionFor;
        delete mockWatcher.onScreenChoiceFor;
        delete mockWatcher.getClientStatus;
      });

      it('a pending prompt raises needs_input with the question and the prompt as episode', () => {
        const esc = jest.spyOn((handler as any).escalation, 'handleEvent');
        mockWatcher.attentionFor = jest.fn(() => ({
          attention: 'needs_you',
          prompt: {
            kind: 'choice',
            question: 'Which DB?',
            header: 'DB',
            options: [],
            signature: 's1',
          },
          episodeKey: 'prompt:s1',
        }));
        // Trust / pane emits carry no lastMessage: still notified.
        (handler as any).handleStatusChange({ sessionId: 'w', isWaitingForInput: true });
        expect(esc).toHaveBeenCalledWith(
          expect.objectContaining({
            eventType: 'needs_input',
            sessionId: 'w',
            content: 'DB: Which DB?',
            episodeKey: 'prompt:s1',
          })
        );
      });

      it('a finished turn without a question stays waiting_for_input (done)', () => {
        const esc = jest.spyOn((handler as any).escalation, 'handleEvent');
        mockWatcher.attentionFor = jest.fn(() => ({
          attention: 'done',
          prompt: null,
          episodeKey: 'msg:m9',
          lastText: 'All tests pass.',
        }));
        (handler as any).handleStatusChange({
          sessionId: 'w',
          isWaitingForInput: true,
          lastMessage: { content: 'All tests pass.' },
        });
        expect(esc).toHaveBeenCalledWith(
          expect.objectContaining({ eventType: 'waiting_for_input', episodeKey: 'msg:m9' })
        );
      });

      it('a turn the user stopped is no news, and settles what it was asking', () => {
        const escalation = (handler as any).escalation;
        const esc = jest.spyOn(escalation, 'handleEvent');
        const ack = jest.spyOn(escalation, 'acknowledgeSession');
        mockWatcher.attentionFor = jest.fn(() => ({
          attention: 'done',
          prompt: null,
          episodeKey: 'msg:m9',
          lastText: 'I will delete it.',
          stoppedByUser: true,
        }));
        (handler as any).handleStatusChange({ sessionId: 'w', isWaitingForInput: true });
        expect(esc).not.toHaveBeenCalled();
        expect(ack).toHaveBeenCalledWith('w');
      });

      it('a pane-only approval box needs you', () => {
        const esc = jest.spyOn((handler as any).escalation, 'handleEvent');
        mockWatcher.attentionFor = jest.fn(() => ({
          attention: 'done',
          prompt: null,
          episodeKey: 'msg:m1',
        }));
        (handler as any).handleStatusChange({
          sessionId: 'w',
          isWaitingForInput: true,
          currentActivity: 'Waiting for approval',
          lastMessage: { content: 'Editing' },
        });
        expect(esc).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'needs_input' }));
      });

      it('a pane AskUserQuestion box that appears raises needs_input', () => {
        mockWatcher.removeAllListeners('pane-choice');
        mockWatcher.removeAllListeners('status-change');
        handler = new WebSocketHandler(
          [{ server: mockServer, listener: mockListener }],
          mockConfig,
          mockWatcher,
          mockInjector,
          mockPush
        );
        const esc = jest.spyOn((handler as any).escalation, 'handleEvent');
        mockWatcher.attentionFor = jest.fn(() => ({
          attention: 'needs_you',
          prompt: { kind: 'choice', question: 'Ship it?', options: [], signature: 'auq1' },
          episodeKey: 'prompt:auq1',
        }));
        mockWatcher.emit('pane-choice', { sessionId: 'w' });
        expect(esc).toHaveBeenCalledWith(
          expect.objectContaining({ eventType: 'needs_input', content: 'Ship it?' })
        );
      });

      it('permission mode: old records lose to a launch, a footer is saved, one in a box is not', () => {
        const h = handler as any;
        const T = Date.now();
        mockWatcher.transcriptPermissionModeFor = jest.fn(() => ({
          mode: 'manual',
          seq: 3,
          at: T - 60_000,
        }));
        h.storeTmuxSessionConfig('pm', '/x', true, { permissionMode: 'bypassPermissions' });
        expect(h.permissionMode.stateFor('pm')).toEqual({
          mode: 'bypassPermissions',
          source: 'launch',
        });
        const R = '─'.repeat(60);
        const pane = (mode: string) => ['● ok', R, '❯ ', R, `  ⏸ ${mode} on`].join('\n');
        h.backgroundWork.noteCapture('pm', pane('plan mode'));
        expect(h.tmuxSessionConfigs.get('pm')).toMatchObject({
          permissionMode: 'plan',
          launchPermissionMode: 'bypassPermissions',
        });
        mockWatcher.agentFor = jest.fn(() => ({
          id: 'claude',
          terminal: { detectActiveChoicePrompt: () => ({ question: 'q', options: [] }) },
        }));
        h.backgroundWork.noteCapture('pm', pane('manual mode'));
        expect(h.tmuxSessionConfigs.get('pm').permissionMode).toBe('plan');
        const at = h.tmuxSessionConfigs.get('pm').permissionModeAt;
        h.storeTmuxSessionConfig('pm', '/x', true, { permissionMode: 'plan', sameProcess: true });
        expect(h.tmuxSessionConfigs.get('pm').permissionModeAt).toBe(at);
        h.tmuxSessionConfigs.delete('pm');
        delete mockWatcher.agentFor;
        delete mockWatcher.transcriptPermissionModeFor;
      });

      it.each([
        [{ command: 'rm -rf x' }, 'Confirm: rm -rf x. Sure?'],
        [{ openTerminal: true }, 'Open terminal to answer: auto mode blocked a command'],
      ])("auto mode's confirmation %j is pushed at once", (auto, content) => {
        const esc = jest.spyOn((handler as any).escalation, 'handleEvent');
        mockWatcher.onScreenChoiceFor = jest.fn(() => ({ question: 'Sure?', options: [] }));
        mockWatcher.attentionFor = jest.fn(() => ({
          attention: 'needs_you',
          prompt: {
            kind: 'approval',
            question: 'Sure?',
            options: [],
            signature: 'am',
            autoConfirm: { signature: 'am', ...auto },
          },
          episodeKey: 'prompt:am',
        }));
        (handler as any).escalateWaiting('w', undefined, undefined);
        expect(esc).toHaveBeenCalledWith(
          expect.objectContaining({ eventType: 'needs_input', immediate: true, content })
        );
      });

      it.each([
        [
          { autoConfirm: { signature: 'x', openTerminal: true, source: 'question' } },
          'Open terminal to answer: Claude is asking a question',
        ],
        [
          { autoConfirm: { signature: 'x', openTerminal: true, source: 'approval' } },
          'Open terminal to answer: Claude asks for your approval',
        ],
        [
          { approval: { title: 'Bash command', detail: 'Clean up', command: 'rm -rf x' } },
          'Approve? Bash command: rm -rf x',
        ],
        [
          { approval: { title: 'Edit file', detail: 'src/a.ts', command: '1 -a' } },
          'Approve? Edit file: src/a.ts',
        ],
      ])('a box seen only on the pane %j is pushed, saying what it is', (over, content) => {
        const esc = jest.spyOn((handler as any).escalation, 'handleEvent');
        mockWatcher.onScreenChoiceFor = jest.fn(() => ({ question: 'Go?', options: [] }));
        mockWatcher.attentionFor = jest.fn(() => ({
          attention: 'needs_you',
          prompt: { kind: 'approval', question: 'Go?', options: [], signature: 'x', ...over },
          episodeKey: 'prompt:x',
        }));
        (handler as any).escalateWaiting('w', undefined, undefined);
        expect(esc).toHaveBeenCalledWith(
          expect.objectContaining({ eventType: 'needs_input', content, episodeKey: 'prompt:x' })
        );
        // These do not run out: the usual grace delay.
        expect((esc.mock.calls[0][0] as any).immediate).toBeUndefined();
      });

      it('a push held by the rate limit goes out only while its prompt is up', async () => {
        const open = (keys: string[]) => (handler as any).promptStillOpen('w', new Set(keys));
        const up = (episodeKey: string, attention = 'needs_you') =>
          (mockWatcher.attentionFor = jest.fn(() => ({ attention, prompt: null, episodeKey })));
        const capture = jest.spyOn(handler as any, 'capturePaneNoted').mockResolvedValue('pane');
        mockWatcher.transcriptPromptSignatureFor = jest.fn(() => 'early');
        up('prompt:b');
        expect(await open(['prompt:b'])).toBe(true);
        expect(await open(['prompt:a'])).toBe(false);
        // Alerted from the transcript, before its box was drawn.
        expect(await open(['prompt:early'])).toBe(true);
        delete mockWatcher.transcriptPromptSignatureFor;
        // A question in plain text.
        expect(await open(['msg:1'])).toBe(true);
        up('msg:2', 'done');
        expect(await open(['msg:1'])).toBe(false);
        // A screen that cannot be read is no reason to stay silent.
        capture.mockResolvedValue('');
        expect(await open(['prompt:a'])).toBe(true);
        capture.mockRestore();
      });

      it('a transcript-only approval in a bypass-permissions session is not a wait', async () => {
        const esc = jest.spyOn((handler as any).escalation, 'handleEvent');
        (handler as any).tmuxSessionConfigs.set('bp', {
          name: 'bp',
          workingDir: '/x',
          startCli: true,
          lastUsed: 1,
          permissionMode: 'bypassPermissions',
        });
        mockWatcher.onScreenChoiceFor = jest.fn(() => null);
        mockWatcher.attentionFor = jest.fn(() => ({
          attention: 'needs_you',
          prompt: { kind: 'approval', question: 'Bash: npm test', options: [], signature: 'a1' },
          episodeKey: 'prompt:a1',
        }));
        // Launch config only: one look at the pane first, which may show another mode.
        mockInjector.captureTmuxPane = jest.fn().mockResolvedValue('');
        (handler as any).handleStatusChange({ sessionId: 'bp', isWaitingForInput: true });
        await new Promise((r) => setImmediate(r));
        expect(mockInjector.captureTmuxPane).toHaveBeenCalledTimes(1);
        expect(esc).not.toHaveBeenCalled();
        delete mockInjector.captureTmuxPane;
        (handler as any).tmuxSessionConfigs.delete('bp');
      });

      it('without a fresh pane footer, captures the pane first and skips when it is really working', async () => {
        const esc = jest.spyOn((handler as any).escalation, 'handleEvent');
        mockWatcher.onScreenChoiceFor = jest.fn(() => null);
        mockWatcher.attentionFor = jest.fn(() => ({
          attention: 'needs_you',
          prompt: { kind: 'approval', question: 'Bash: npm test', options: [], signature: 'a2' },
          episodeKey: 'prompt:a2',
        }));
        mockInjector.captureTmuxPane = jest.fn().mockResolvedValue('pane text');
        let working = true;
        mockWatcher.getClientStatus = jest.fn(() => ({ isWaitingForInput: !working }));
        (handler as any).handleStatusChange({ sessionId: 'u', isWaitingForInput: true });
        (handler as any).handleStatusChange({ sessionId: 'u', isWaitingForInput: true });
        await new Promise((r) => setImmediate(r));
        // One capture (in-flight dedupe), and it was running in bypass: no notification.
        expect(mockInjector.captureTmuxPane).toHaveBeenCalledTimes(1);
        expect(esc).not.toHaveBeenCalled();
        // A real approval box: notified after the capture.
        working = false;
        (handler as any).handleStatusChange({ sessionId: 'u', isWaitingForInput: true });
        await new Promise((r) => setImmediate(r));
        expect(esc).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'needs_input' }));
        delete mockInjector.captureTmuxPane;
      });

      describe('auto mode (live pane)', () => {
        const RULE = '─'.repeat(40);
        const AUTO = ['● x', RULE, '❯ ', RULE, '  ⏵⏵ auto mode on (shift+tab to cycle)'].join('\n');
        const BOX = ['Bash command', 'Do you want to proceed?', '❯ 1. Yes', '  2. No'].join('\n');
        const tick = () => new Promise((r) => setImmediate(r));
        let pane: string;
        let esc: jest.SpyInstance;
        let now: jest.SpyInstance;
        let t: number;

        beforeEach(() => {
          t = 1_800_000_000_000;
          now = jest.spyOn(Date, 'now').mockImplementation(() => t);
          esc = jest.spyOn((handler as any).escalation, 'handleEvent');
          pane = AUTO;
          let seen = '';
          mockInjector.captureTmuxPane = jest.fn(async () => (seen = pane));
          const { defaultAgent } = jest.requireActual('../src/agents');
          mockWatcher.agentFor = jest.fn(() => defaultAgent());
          const messages = [
            {
              id: 'm',
              type: 'assistant',
              content: '',
              timestamp: t - 3000,
              toolCalls: [{ id: 't', name: 'Bash', input: {}, status: 'pending' }],
            },
          ];
          const bg = (handler as any).backgroundWork;
          bg.now = () => t;
          mockWatcher.sessionOverlay = jest.fn((id: string, w: boolean, act?: string) =>
            bg.overlay(id, w, messages, act)
          );
          mockWatcher.getStatus.mockReturnValue({ isWaitingForInput: true });
          mockWatcher.getClientStatus = jest.fn((id: string) => ({
            isWaitingForInput: bg.overlay(id, true, messages).waiting,
          }));
          mockWatcher.onScreenChoiceFor = jest.fn(() => (seen === BOX ? { options: [] } : null));
          mockWatcher.attentionFor = jest.fn(() => ({
            attention: 'needs_you',
            prompt: { kind: 'approval', question: 'Bash: make', options: [], signature: 'a3' },
            episodeKey: 'prompt:a3',
          }));
        });
        afterEach(() => {
          clearInterval((handler as any).deferredIdleTimer);
          now.mockRestore();
          delete mockInjector.captureTmuxPane;
          delete mockWatcher.agentFor;
          delete mockWatcher.sessionOverlay;
          mockWatcher.getStatus.mockReturnValue({
            isRunning: true,
            isWaitingForInput: false,
            lastActivity: Date.now(),
          });
        });
        const wait = () =>
          (handler as any).handleStatusChange({ sessionId: 'au', isWaitingForInput: true });

        it('no box: running, not an alert; a box that comes later alerts', async () => {
          wait();
          await tick();
          expect(esc).not.toHaveBeenCalled();
          t += 5000;
          handler.releaseDeferredIdle(); // re-captures
          await tick();
          expect(mockInjector.captureTmuxPane).toHaveBeenCalledTimes(2);
          expect(esc).not.toHaveBeenCalled();
          pane = BOX;
          t += 5000;
          handler.releaseDeferredIdle();
          await tick();
          handler.releaseDeferredIdle();
          expect(esc).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'needs_input' }));
        });

        it('a footer read before the tool started is not trusted', async () => {
          t -= 10_000;
          (handler as any).backgroundWork.noteCapture('au', AUTO);
          t += 10_000;
          pane = BOX;
          wait();
          await tick();
          expect(mockInjector.captureTmuxPane).toHaveBeenCalledTimes(1);
          expect(esc).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'needs_input' }));
        });

        it('a box only another capture saw still alerts', async () => {
          wait();
          await tick();
          mockWatcher.onScreenChoiceFor = jest.fn(() => ({ options: [] }));
          handler.releaseDeferredIdle();
          expect(esc).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'needs_input' }));
        });

        it('an unreadable pane alerts', async () => {
          pane = '';
          wait();
          await tick();
          expect(esc).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'needs_input' }));
        });

        it('the live mode beats the launch mode: launched in bypass, now asking', async () => {
          (handler as any).tmuxSessionConfigs.set('au', {
            name: 'au',
            workingDir: '/x',
            startCli: true,
            lastUsed: 1,
            permissionMode: 'bypassPermissions',
          });
          pane = AUTO.replace('⏵⏵ auto mode', '⏸ manual mode');
          wait();
          await tick();
          expect(esc).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'needs_input' }));
          (handler as any).tmuxSessionConfigs.delete('au');
        });
      });
    });
  });
});
