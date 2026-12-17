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

    it('should send text and Enter to tmux', async () => {
      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'send_terminal_text',
          payload: { sessionName: 'claude', text: 'ls -la' },
          requestId: 'req-1',
        })
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockTmux.sendKeys).toHaveBeenCalledWith('claude', 'ls -la');
      expect(mockTmux.sendRawKeys).toHaveBeenCalledWith('claude', ['Enter']);
      expect(authenticatedClient.send).toHaveBeenCalledWith(
        expect.stringContaining('"success":true')
      );
    });

    it('should not send Enter if sendKeys fails', async () => {
      mockTmux.sendKeys.mockResolvedValue(false);

      authenticatedClient.emit(
        'message',
        JSON.stringify({
          type: 'send_terminal_text',
          payload: { sessionName: 'claude', text: 'echo hello' },
          requestId: 'req-2',
        })
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockTmux.sendKeys).toHaveBeenCalledWith('claude', 'echo hello');
      expect(mockTmux.sendRawKeys).not.toHaveBeenCalled();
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

      expect(mockTmux.sendKeys).not.toHaveBeenCalled();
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

      expect(mockTmux.sendKeys).not.toHaveBeenCalled();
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

      expect(mockTmux.sendKeys).toHaveBeenCalledWith(
        'claude',
        'echo "hello world!" | grep -i \'hello\''
      );
      expect(mockTmux.sendRawKeys).toHaveBeenCalledWith('claude', ['Enter']);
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

      it('a transcript-only approval in a bypass-permissions session is not a wait', () => {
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
        (handler as any).handleStatusChange({ sessionId: 'bp', isWaitingForInput: true });
        expect(esc).not.toHaveBeenCalled();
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
    });
  });
});
