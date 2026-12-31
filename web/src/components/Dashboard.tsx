import { useState, useCallback, useMemo, useEffect, useRef, lazy, Suspense } from 'react';
import { ActiveSession, SessionSummary, WorkGroup } from '../types';
import { useAllServerSummaries } from '../hooks/useAllServerSummaries';
import { useSceneMood } from '../hooks/useSceneMood';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useConnections } from '../hooks/useConnections';
import { useWorkGroups } from '../hooks/useWorkGroups';
import { SessionSidebar } from './SessionSidebar';
import { SessionView } from './SessionView';
import { MobileDashboard } from './MobileDashboard';
import { ShortcutHelpOverlay } from './ShortcutHelpOverlay';
import { ComponentErrorBoundary } from './ComponentErrorBoundary';
import { AgentsPage } from './agents/AgentsPage';
import { useSessionBell, type SessionBellMode } from '../hooks/useSessionBell';

const NotificationSettingsModal = lazy(() => import('./NotificationSettingsModal').then(m => ({ default: m.NotificationSettingsModal })));
const RemoteCapabilitiesPanel = lazy(() => import('./RemoteCapabilitiesPanel').then(m => ({ default: m.RemoteCapabilitiesPanel })));
import { useBrowserNotificationListener } from '../hooks/useBrowserNotificationListener';
import { initPush, registerWithAllServers } from '../services/push';
import { isTauri, isTauriDesktop, isMobileViewport } from '../utils/platform';
import { useServers } from '../hooks/useServers';
import { SIDEBAR_WIDTH_KEY, SPLIT_RATIO_KEY } from '../services/storageKeys';
import { eventBus } from '../utils/eventBus';
import { requestSessionFocus } from '../services/sessionFocus';
import { resolveHeraldServerId } from '../services/heraldNav';
import { useHeraldUi } from '../context/HeraldContext';
import { HeraldPanel } from './herald/HeraldPanel';
import { setViewedSessions } from '../services/tts/tonePolicy';
import { setPresenceSessions } from '../services/presence';
import { NeedsYouChip } from './mission/NeedsYouChip';
import { SessionActionsProvider } from './mission/SessionActions';
import { SwitchSheet } from './mission/SwitchSheet';
import { useActiveSessions } from '../hooks/useActiveSessions';
import { stepActive } from '../services/activeSessions';
import { missionKey } from '../services/missionOrder';
import { missionState } from '../services/missionState';
import { shownStatus } from '../services/connectionDisplay';
import { markViewed } from '../services/lastViewed';
import { nextWaiting } from '../services/nextWaiting';
import { primaryModifier } from '../utils/shortcutMatch';
import { useSessionMru } from '../hooks/useSessionMru';
import { switcherOrder } from '../utils/sessionMru';
import { sessionTitle } from '../utils/threadTree';
import { BackLevelContext, useBackLayer } from '../hooks/useBackLayer';
import { BACK_LEVEL, isNativeBackActive } from '../services/backStack';
import { SessionSwitcher, type SwitcherItem } from './SessionSwitcher';

interface DashboardProps {
  onSettings?: () => void;
}

export function Dashboard({ onSettings }: DashboardProps) {
  const [activeSession, setActiveSession] = useState<ActiveSession | null>(null);
  /** The all-sessions Agents page is showing (desktop: in the main area; mobile: full screen). */
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [showNotifSettings, setShowNotifSettings] = useState(false);
  const [capabilitiesServerId, setCapabilitiesServerId] = useState<string | null>(null);
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);
  /** Mobile: the switch sheet (Active and Others over the chat). */
  const [switchSheetOpen, setSwitchSheetOpen] = useState(false);
  const [merging, setMerging] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(isMobileViewport());
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const stored = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    return stored ? parseInt(stored, 10) : 280;
  });
  const draggingRef = useRef(false);
  const suppressPopstate = useRef(false);
  const [secondarySession, setSecondarySession] = useState<ActiveSession | null>(null);
  const [splitRatio, setSplitRatio] = useState(() => {
    const stored = localStorage.getItem(SPLIT_RATIO_KEY);
    return stored ? parseFloat(stored) : 50;
  });
  const [splitDragging, setSplitDragging] = useState(false);
  const [splitPreviewRatio, setSplitPreviewRatio] = useState<number | null>(null);
  const splitContainerRef = useRef<HTMLElement | null>(null);
  const summaries = useAllServerSummaries();
  const summariesRef = useRef(summaries);
  summariesRef.current = summaries;
  // Active and Others: one answer for the overview, the switch sheet, swipes, the sidebar and the jump keys.
  const sessionList = useActiveSessions(summaries, activeSession, { alwaysVisible: !isMobile });
  useSceneMood(summaries);
  const sessionMute = useSessionBell(activeSession?.serverId ?? null);
  const { snapshots } = useConnections();
  const { isParallelWorkersEnabled } = useServers();
  const herald = useHeraldUi();
  const heraldScreenOpen = isMobile && herald.screenOpen;

  // Herald tones skip the sessions on screen (tonePolicy.ts).
  useEffect(() => {
    setViewedSessions([activeSession, secondarySession].filter((x): x is ActiveSession => !!x));
  }, [activeSession, secondarySession]);
  useEffect(() => () => setViewedSessions([]), []);

  // No push for the sessions on screen (daemon client_presence); the Herald screen covers them on mobile.
  useEffect(() => {
    setPresenceSessions(
      heraldScreenOpen ? [] : [activeSession, secondarySession].filter((x): x is ActiveSession => !!x),
    );
  }, [activeSession, secondarySession, heraldScreenOpen]);
  useEffect(() => () => setPresenceSessions([]), []);

  // Mission Control "unseen" dots: a session counts as seen when it is opened and when it is left.
  const prevActiveRef = useRef<ActiveSession | null>(null);
  useEffect(() => {
    const prev = prevActiveRef.current;
    // A server whose clock is ahead: what it did last is seen too.
    const seen = ({ serverId, sessionId }: ActiveSession) => {
      const last = summariesRef.current.get(serverId)?.sessions.find((s) => s.id === sessionId)?.lastActivity ?? 0;
      markViewed(serverId, sessionId, Math.max(Date.now(), last));
    };
    if (prev && (prev.serverId !== activeSession?.serverId || prev.sessionId !== activeSession?.sessionId)) seen(prev);
    if (activeSession) seen(activeSession);
    prevActiveRef.current = activeSession;
  }, [activeSession]);

  // Use work groups for the active server (only if enabled and git is available)
  const gitEnabled = activeSession
    ? (snapshots.find(s => s.serverId === activeSession.serverId)?.gitEnabled ?? true)
    : true;
  const workersEnabled = gitEnabled && (activeSession ? isParallelWorkersEnabled(activeSession.serverId) : true);
  const activeWorkGroups = useWorkGroups(activeSession?.serverId ?? null);

  // Browser notification listener - listens on ALL connected servers
  useBrowserNotificationListener();

  // Initialize push notifications on mobile (request permission, register FCM token)
  useEffect(() => {
    initPush();
  }, []);

  // Re-register the push token when the SET of connected servers changes (a
  // server (re)connected), not on every connection-state snapshot.
  const connectedKey = useMemo(
    () => snapshots.filter(s => s.state.status === 'connected').map(s => s.serverId).sort().join('|'),
    [snapshots],
  );
  useEffect(() => {
    if (connectedKey) {
      registerWithAllServers();
    }
  }, [connectedKey]);

  // Track viewport width for mobile/desktop layout switching
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // Tauri menu event handler
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        unlisten = await listen<string>('menu-event', (event) => {
          switch (event.payload) {
            case 'reload':
              window.location.reload();
              break;
            case 'toggle-sidebar':
              setSidebarOpen(prev => !prev);
              break;
            case 'zoom-in':
              document.documentElement.style.fontSize =
                (parseFloat(getComputedStyle(document.documentElement).fontSize) + 1) + 'px';
              break;
            case 'zoom-out':
              document.documentElement.style.fontSize =
                Math.max(10, parseFloat(getComputedStyle(document.documentElement).fontSize) - 1) + 'px';
              break;
            case 'zoom-reset':
              document.documentElement.style.fontSize = '';
              break;
            case 'new-session':
              // Focus the input bar — same as '/' shortcut
              (document.querySelector('.input-bar-textarea') as HTMLElement | null)?.focus();
              break;
            case 'fullscreen': {
              if (document.fullscreenElement) {
                document.exitFullscreen();
              } else {
                document.documentElement.requestFullscreen();
              }
              break;
            }
          }
        });
      } catch {
        // Not in Tauri
      }
    })();
    return () => { unlisten?.(); };
  }, []);

  // Update tray tooltip with waiting session count (desktop only)
  useEffect(() => {
    if (!isTauriDesktop()) return;
    const waitingCount = Array.from(summaries.values()).reduce((count, serverSummary) => {
      return count + serverSummary.sessions.filter(s => s.status === 'waiting').length;
    }, 0);
    const tooltip = waitingCount > 0
      ? `Companion - ${waitingCount} session${waitingCount > 1 ? 's' : ''} waiting`
      : 'Companion';
    (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('set_tray_tooltip', { tooltip });
      } catch {
        // Not in Tauri
      }
    })();
  }, [summaries]);

  // Merge all work groups into a per-server map for sidebar
  const allWorkGroups = useMemo(() => {
    const map = new Map<string, WorkGroup[]>();
    if (activeSession?.serverId && activeWorkGroups.groups.length > 0) {
      map.set(activeSession.serverId, activeWorkGroups.groups);
    }
    return map;
  }, [activeSession?.serverId, activeWorkGroups.groups]);

  // Find the work group for the current active session (if it's a foreman)
  const activeWorkGroup = useMemo((): WorkGroup | undefined => {
    if (!activeSession) return undefined;
    return activeWorkGroups.getGroupForSession(activeSession.sessionId);
  }, [activeSession, activeWorkGroups]);

  // Is the active session a foreman of the work group? (only show if workers enabled)
  const isForemanView = workersEnabled && activeWorkGroup?.foremanSessionId === activeSession?.sessionId;

  // Build flat session list for j/k navigation
  const flatSessions = useMemo(() => {
    const result: { serverId: string; sessionId: string }[] = [];
    for (const snap of snapshots) {
      const summary = summaries.get(snap.serverId);
      if (!summary) continue;
      for (const session of summary.sessions) {
        result.push({ serverId: snap.serverId, sessionId: session.id });
      }
    }
    return result;
  }, [snapshots, summaries]);

  const serverNames = useMemo(() => new Map(snapshots.map((s) => [s.serverId, s.serverName])), [snapshots]);
  const offlineServers = useMemo(
    () => new Set(snapshots.filter((s) => shownStatus(s.state) !== 'connected').map((s) => s.serverId)),
    [snapshots],
  );
  const connectedServerIds = useMemo(
    () => snapshots.filter((s) => s.state.status === 'connected').map((s) => s.serverId),
    [snapshots],
  );

  // Mod+Alt+1..9: Active first, then the rest. On a wide screen the sidebar
  // says which rows are on screen, so that the numbers are the ones shown.
  const [sidebarOrder, setSidebarOrder] = useState<ActiveSession[] | null>(null);
  const jumpSessions = useMemo<ActiveSession[]>(
    () => (!isMobile && sidebarOrder)
      || [...sessionList.active, ...sessionList.others].map((e) => ({ serverId: e.serverId, sessionId: e.session.id })),
    [isMobile, sidebarOrder, sessionList],
  );

  // Jump numbers (1 to 9) by missionKey, for the badges while Mod+Alt is held.
  const jumpNumberMap = useMemo(
    () => new Map(jumpSessions.slice(0, 9).map((s, i) => [missionKey(s.serverId, s.sessionId), i + 1])),
    [jumpSessions],
  );

  // Track Ctrl+Alt held state for showing jump number badges
  const [showJumpNumbers, setShowJumpNumbers] = useState(false);

  useEffect(() => {
    // Ctrl or Cmd on every platform (remapped keyboards), never AltGr.
    const handleKeyDown = (e: KeyboardEvent) => {
      if (primaryModifier(e) && e.altKey) setShowJumpNumbers(true);
    };
    const handleKeyUp = () => {
      setShowJumpNumbers(false);
    };
    const handleBlur = () => setShowJumpNumbers(false);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  const navigateSession = useCallback((direction: 1 | -1) => {
    if (flatSessions.length === 0) return;
    if (!activeSession) {
      setActiveSession(flatSessions[0]);
      return;
    }
    const idx = flatSessions.findIndex(
      (s) => s.serverId === activeSession.serverId && s.sessionId === activeSession.sessionId,
    );
    const next = idx + direction;
    if (next >= 0 && next < flatSessions.length) {
      setActiveSession(flatSessions[next]);
    }
  }, [flatSessions, activeSession]);

  const handleSelectSession = useCallback((serverId: string, sessionId: string) => {
    setActiveSession({ serverId, sessionId });
    // Desktop: the session replaces the Agents page. Mobile: back returns to it.
    if (!isMobile) setAgentsOpen(false);
    if (isMobile) {
      setSidebarOpen(false);
      // Push history so Android back gesture returns to dashboard.
      // We always push here so the popstate handler has an entry to pop.
      history.pushState({ session: true }, '');
    }
  }, [isMobile]);

  // Overview tile tap: open it; with a prompt waiting, scroll to the prompt.
  const handleOpenFromOverview = useCallback((serverId: string, sessionId: string, pending: boolean) => {
    handleSelectSession(serverId, sessionId);
    if (pending) requestSessionFocus(serverId, sessionId, true);
  }, [handleSelectSession]);

  // Jump from one session straight to another waiting one ("N need you", ']').
  // Mobile: REPLACE the session history entry, so Back still lands on the
  // overview instead of walking back through a chain of sessions.
  const handleJumpToSession = useCallback((serverId: string, sessionId: string) => {
    setActiveSession({ serverId, sessionId });
    requestSessionFocus(serverId, sessionId, true);
    if (!isMobile) {
      setAgentsOpen(false);
      return;
    }
    if (history.state?.session) history.replaceState({ session: true }, '');
    else history.pushState({ session: true }, '');
  }, [isMobile]);

  const jumpToNextWaiting = useCallback(() => {
    const next = nextWaiting(summaries, activeSession);
    if (next) handleJumpToSession(next.serverId, next.sessionId);
  }, [summaries, activeSession, handleJumpToSession]);

  // MRU of viewed sessions: Ctrl+Tab / Alt+` switcher.
  const sessionMru = useSessionMru(activeSession);
  const liveSessions = useMemo(() => [...jumpSessions, ...flatSessions], [jumpSessions, flatSessions]);
  const switcherItems = useMemo((): SwitcherItem[] => {
    const states = new Map([...sessionList.active, ...sessionList.others].map((x) => [x.key, x.state]));
    return switcherOrder(sessionMru, activeSession, liveSessions).flatMap((e) => {
      const session = summaries.get(e.serverId)?.sessions.find((s) => s.id === e.sessionId);
      if (!session) return [];
      const snap = snapshots.find((s) => s.serverId === e.serverId);
      return [{
        serverId: e.serverId,
        sessionId: e.sessionId,
        name: sessionTitle(session),
        serverName: snap?.serverName ?? '',
        state: states.get(missionKey(e.serverId, e.sessionId)) ?? missionState(session, false),
        connected: snap?.state.status === 'connected',
      }];
    });
  }, [sessionMru, activeSession, liveSessions, summaries, snapshots, sessionList]);

  // Switch from one session to another (switcher, switch sheet, header swipe).
  // Mobile: replace the session history entry, like handleJumpToSession, so
  // Back still lands on the overview.
  const handleSwitchSession = useCallback((serverId: string, sessionId: string) => {
    setSwitchSheetOpen(false);
    setActiveSession({ serverId, sessionId });
    if (!isMobile) {
      setAgentsOpen(false);
      return;
    }
    if (history.state?.session) history.replaceState({ session: true }, '');
    else history.pushState({ session: true }, '');
  }, [isMobile]);

  const onSwitcherPick = useCallback((item: SwitcherItem) => {
    handleSwitchSession(item.serverId, item.sessionId);
  }, [handleSwitchSession]);

  // Header swipe: left = next Active session, right = the one before.
  const handleHeaderSwipe = useCallback((direction: 'left' | 'right') => {
    const current = activeSession && missionKey(activeSession.serverId, activeSession.sessionId);
    const to = stepActive(sessionList.active, current, direction === 'left' ? 1 : -1);
    if (to) handleSwitchSession(to.serverId, to.session.id);
  }, [sessionList, activeSession, handleSwitchSession]);

  // A row of the switch sheet.
  const handleSheetPick = useCallback((serverId: string, sessionId: string, pending: boolean) => {
    if (activeSession?.serverId === serverId && activeSession.sessionId === sessionId) setSwitchSheetOpen(false);
    else handleSwitchSession(serverId, sessionId);
    if (pending) requestSessionFocus(serverId, sessionId, true);
  }, [activeSession, handleSwitchSession]);

  const needsYouChip = (
    <NeedsYouChip summaries={summaries} current={activeSession} onJump={handleJumpToSession} />
  );

  // Ensure the base history entry has the 'base' flag on mobile so the popstate
  // handler recognizes it as the floor. App.tsx sets { screen, base } on mount;
  // this is a fallback in case it was overwritten.
  useEffect(() => {
    if (!isMobile) return;
    if (!history.state?.base) {
      history.replaceState({ ...history.state, base: true }, '');
    }
  }, [isMobile]);

  // Handle popstate (Android back gesture) — close overlays first, then deselect session
  useEffect(() => {
    if (!isMobile) return;
    const handler = (_e: PopStateEvent) => {
      // If the popstate was triggered programmatically (e.g. handleMobileBack),
      // skip handling since the caller already managed the state transition.
      if (suppressPopstate.current) {
        suppressPopstate.current = false;
        return;
      }
      if (isNativeBackActive()) return; // Android app: the layers below handle back

      if (heraldScreenOpen) {
        // Back from the full-screen Herald view: its history entry was just popped.
        herald.close();
      } else if (switchSheetOpen) {
        // Back closes the switch sheet and stays in the session.
        setSwitchSheetOpen(false);
        history.pushState({ session: true }, '');
      } else if (showNotifSettings) {
        // Close notification settings modal first
        setShowNotifSettings(false);
        history.pushState({ session: true }, '');
      } else if (document.body.dataset.overlay === 'true') {
        // An overlay panel (terminal, work group) is open — close it first.
        // Use the in-memory eventBus, not a DOM CustomEvent: all overlay
        // listeners (SessionView, MobileDashboard) subscribe via eventBus.on,
        // so a window CustomEvent would never reach them and the overlay
        // (e.g. terminal) would not close on back.
        eventBus.emit('close-overlay');
        // Re-push so the next back still has an entry to pop
        if (activeSession) {
          history.pushState({ session: true }, '');
        } else {
          history.pushState({ base: true }, '');
        }
      } else if (activeSession) {
        setActiveSession(null);
        // Re-push base entry so next back on dashboard doesn't exit the app
        history.pushState({ base: true }, '');
      } else if (agentsOpen) {
        setAgentsOpen(false);
        history.pushState({ base: true }, '');
      } else {
        // On dashboard with nowhere to go — re-push to prevent app exit
        history.pushState({ base: true }, '');
      }
    };
    window.addEventListener('popstate', handler);
    return () => window.removeEventListener('popstate', handler);
  }, [isMobile, activeSession, agentsOpen, showNotifSettings, switchSheetOpen, heraldScreenOpen, herald.close]);

  // The session under the sheet is gone (removed, Herald went elsewhere): the next chat must not open with it.
  useEffect(() => {
    if (!activeSession) setSwitchSheetOpen(false);
  }, [activeSession]);

  // Android app back button (backStack.ts), bottom to top.
  useBackLayer(agentsOpen, () => setAgentsOpen(false), BACK_LEVEL.agents);
  useBackLayer(isMobile && !!activeSession, () => setActiveSession(null), BACK_LEVEL.session);
  useBackLayer(heraldScreenOpen, herald.close, BACK_LEVEL.herald);

  // Mobile Herald is a full screen: give it a history entry so the back
  // gesture closes it like any other screen.
  const heraldHistoryPushed = useRef(false);
  useEffect(() => {
    if (heraldScreenOpen && !heraldHistoryPushed.current) {
      history.pushState({ herald: true }, '');
      heraldHistoryPushed.current = true;
    } else if (!heraldScreenOpen) {
      heraldHistoryPushed.current = false;
    }
  }, [heraldScreenOpen]);

  const closeHeraldScreen = useCallback(() => {
    if (history.state?.herald) {
      suppressPopstate.current = true;
      history.back();
    }
    herald.close();
  }, [herald.close]);

  // Herald names its own sessions under its own server id ('local'): those
  // live on the Herald host, which this app knows by its connection id.
  const snapshotsRef = useRef(snapshots);
  snapshotsRef.current = snapshots;
  const heraldHostId = herald.hostId;
  // Session chips inside Herald jump straight to that session's view.
  const handleHeraldOpenSession = useCallback((rawServerId: string, sessionId: string) => {
    const serverId = resolveHeraldServerId(rawServerId, heraldHostId, snapshotsRef.current.map((s) => s.serverId));
    setAgentsOpen(false);
    if (isMobile) {
      herald.close();
      setActiveSession({ serverId, sessionId });
      // Reuse Herald's history entry as the session entry (no extra back press).
      if (history.state?.herald) history.replaceState({ session: true }, '');
      else history.pushState({ session: true }, '');
      return;
    }
    setActiveSession({ serverId, sessionId });
  }, [isMobile, herald.close, heraldHostId]);

  // "Show me" (voice, the brain, a trigger): open the session, then let its
  // message list scroll to the waiting prompt (or the latest message).
  useEffect(() => eventBus.on('herald-show-session', ({ serverId, sessionId, pending }) => {
    handleHeraldOpenSession(serverId, sessionId);
    requestSessionFocus(
      resolveHeraldServerId(serverId, heraldHostId, snapshotsRef.current.map((s) => s.serverId)),
      sessionId,
      pending,
    );
  }), [handleHeraldOpenSession, heraldHostId]);

  const openAgents = useCallback(() => {
    if (isMobile && !agentsOpen) history.pushState({ agents: true }, '');
    setAgentsOpen(true);
  }, [isMobile, agentsOpen]);

  // Herald "show me the agents".
  useEffect(() => eventBus.on('herald-show-agents', () => {
    if (isMobile) {
      herald.close();
      setActiveSession(null);
      // Reuse Herald's history entry (no extra back press), like a session chip.
      if (history.state?.herald) {
        history.replaceState({ agents: true }, '');
        setAgentsOpen(true);
        return;
      }
    }
    openAgents();
  }), [isMobile, herald.close, openAgents]);

  const agentsPage = (onClose?: () => void) => (
    <ComponentErrorBoundary name="AgentsPage">
      <BackLevelContext.Provider value={BACK_LEVEL.inAgents}>
        <AgentsPage summaries={summaries} onOpenSession={handleSelectSession} onClose={onClose} />
      </BackLevelContext.Provider>
    </ComponentErrorBoundary>
  );

  const heraldScreen = heraldScreenOpen ? (
    <ComponentErrorBoundary name="Herald">
      <div className="herald-screen">
        <BackLevelContext.Provider value={BACK_LEVEL.inHerald}>
          <HeraldPanel variant="screen" onOpenSession={handleHeraldOpenSession} onClose={closeHeraldScreen} />
        </BackLevelContext.Provider>
      </div>
    </ComponentErrorBoundary>
  ) : null;

  const handleSessionCreated = useCallback((_serverId: string, sessionName: string) => {
    // If sessionName is empty, the JSONL UUID isn't known yet (session was just created).
    // Clear active session so the UI doesn't try to load a non-existent session.
    // The new session will appear in the server summary once the CLI creates its JSONL file.
    if (!sessionName) {
      setActiveSession(null);
    } else {
      setActiveSession({ serverId: _serverId, sessionId: sessionName });
    }
  }, []);

  // Select session by index (Cmd+1-9), in the order of the numbers on screen
  const selectSessionByIndex = useCallback((index: number) => {
    if (index < jumpSessions.length) {
      setActiveSession(jumpSessions[index]);
    }
  }, [jumpSessions]);

  // Keyboard shortcuts
  const shortcuts = useMemo(() => [
    { key: 'j', handler: () => navigateSession(1) },
    { key: 'ArrowDown', handler: () => navigateSession(1) },
    { key: 'k', handler: () => navigateSession(-1) },
    { key: 'ArrowUp', handler: () => navigateSession(-1) },
    { key: '/', handler: () => {
      const textarea = document.querySelector('.input-bar-textarea') as HTMLElement | null;
      textarea?.focus();
    }},
    { key: '?', handler: () => setShowShortcutHelp(prev => !prev) },
    { key: 'Escape', handler: () => {
      if (showShortcutHelp) setShowShortcutHelp(false);
      else if (showNotifSettings) setShowNotifSettings(false);
    }},
    // Shift variants first: a shortcut without `shift` also matches with Shift held.
    { key: '[', meta: true, alt: true, shift: true, handler: () => navigateSession(-1) },
    { key: ']', meta: true, alt: true, shift: true, handler: () => navigateSession(1) },
    { key: '[', meta: true, alt: true, handler: () => navigateSession(-1) },
    { key: ']', meta: true, alt: true, handler: jumpToNextWaiting },
    { key: ']', handler: jumpToNextWaiting },
    { key: '1', meta: true, alt: true, handler: () => selectSessionByIndex(0) },
    { key: '2', meta: true, alt: true, handler: () => selectSessionByIndex(1) },
    { key: '3', meta: true, alt: true, handler: () => selectSessionByIndex(2) },
    { key: '4', meta: true, alt: true, handler: () => selectSessionByIndex(3) },
    { key: '5', meta: true, alt: true, handler: () => selectSessionByIndex(4) },
    { key: '6', meta: true, alt: true, handler: () => selectSessionByIndex(5) },
    { key: '7', meta: true, alt: true, handler: () => selectSessionByIndex(6) },
    { key: '8', meta: true, alt: true, handler: () => selectSessionByIndex(7) },
    { key: '9', meta: true, alt: true, handler: () => selectSessionByIndex(8) },
  ], [navigateSession, selectSessionByIndex, jumpToNextWaiting, showShortcutHelp, showNotifSettings]);

  useKeyboardShortcuts(shortcuts);

  // Look up tmuxSessionName for the active session
  const activeSessionSummary: SessionSummary | undefined = useMemo(() => {
    if (!activeSession) return undefined;
    const serverSummary = summaries.get(activeSession.serverId);
    if (!serverSummary) return undefined;
    return serverSummary.sessions.find((s) => s.id === activeSession.sessionId);
  }, [activeSession, summaries]);

  // Auto-switch if active session no longer exists in summaries
  // (e.g., stale session replaced by a newer one on the daemon)
  useEffect(() => {
    if (!activeSession) return;
    const serverSummary = summaries.get(activeSession.serverId);
    if (!serverSummary) return;
    const stillExists = serverSummary.sessions.some((s) => s.id === activeSession.sessionId);
    if (!stillExists && flatSessions.length > 0) {
      setActiveSession(flatSessions[0]);
    }
  }, [activeSession, summaries, flatSessions]);

  // Listen for command palette event to open notification settings
  useEffect(() => {
    const handler = () => setShowNotifSettings(true);
    window.addEventListener('open-notification-settings', handler);
    return () => window.removeEventListener('open-notification-settings', handler);
  }, []);

  // Work group action handlers
  const handleViewWorker = useCallback((workerSessionId: string) => {
    if (activeSession) {
      setActiveSession({ serverId: activeSession.serverId, sessionId: workerSessionId });
    }
  }, [activeSession]);

  const handleSendWorkerInput = useCallback(async (workerId: string, text: string) => {
    if (!activeSession || !activeWorkGroup) return;
    await activeWorkGroups.sendWorkerInput(activeSession.serverId, activeWorkGroup.id, workerId, text);
  }, [activeSession, activeWorkGroup, activeWorkGroups]);

  const handleMergeGroup = useCallback(async () => {
    if (!activeSession || !activeWorkGroup) return;
    setMerging(true);
    await activeWorkGroups.mergeGroup(activeSession.serverId, activeWorkGroup.id);
    setMerging(false);
  }, [activeSession, activeWorkGroup, activeWorkGroups]);

  const handleCancelGroup = useCallback(async () => {
    if (!activeSession || !activeWorkGroup) return;
    await activeWorkGroups.cancelGroup(activeSession.serverId, activeWorkGroup.id);
  }, [activeSession, activeWorkGroup, activeWorkGroups]);

  const handleRetryWorker = useCallback(async (workerId: string) => {
    if (!activeSession || !activeWorkGroup) return;
    await activeWorkGroups.retryWorker(activeSession.serverId, activeWorkGroup.id, workerId);
  }, [activeSession, activeWorkGroup, activeWorkGroups]);

  const handleDismissGroup = useCallback(async () => {
    if (!activeSession || !activeWorkGroup) return;
    await activeWorkGroups.dismissGroup(activeSession.serverId, activeWorkGroup.id);
  }, [activeSession, activeWorkGroup, activeWorkGroups]);

  const handleToggleMute = useCallback((_serverId: string, sessionId: string) => {
    sessionMute.toggleMute(sessionId);
  }, [sessionMute]);

  const handleSetBell = useCallback((_serverId: string, sessionId: string, mode: SessionBellMode) => {
    sessionMute.setBell(sessionId, mode);
  }, [sessionMute]);

  const toggleSidebar = useCallback(() => setSidebarOpen(prev => !prev), []);

  const handleMobileBack = useCallback(() => {
    setActiveSession(null);
    if (isMobile && history.state?.session) {
      // There's a session entry on the stack — pop it via history.back().
      // Suppress the popstate handler so we don't double-handle.
      suppressPopstate.current = true;
      history.back();
    }
  }, [isMobile]);

  const handleDragStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      const newWidth = Math.min(Math.max(ev.clientX, 180), 600);
      setSidebarWidth(newWidth);
    };

    const onMouseUp = (ev: MouseEvent) => {
      draggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      const finalWidth = Math.min(Math.max(ev.clientX, 180), 600);
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(finalWidth));
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, []);

  const handleSplitDragStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setSplitDragging(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const container = splitContainerRef.current;
    if (!container) return;

    const onMouseMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const ratio = ((ev.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.min(Math.max(ratio, 20), 80);
      setSplitPreviewRatio(clamped);
    };

    const onMouseUp = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      let ratio = ((ev.clientX - rect.left) / rect.width) * 100;
      ratio = Math.min(Math.max(ratio, 20), 80);

      // Snap to nearest snap point if within threshold
      const snapPoints = [33, 50, 67];
      const threshold = 8;
      for (const snap of snapPoints) {
        if (Math.abs(ratio - snap) < threshold) {
          ratio = snap;
          break;
        }
      }

      setSplitRatio(ratio);
      setSplitPreviewRatio(null);
      setSplitDragging(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      localStorage.setItem(SPLIT_RATIO_KEY, String(ratio));
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, []);

  const handleOpenInSplit = useCallback((serverId: string, sessionId: string) => {
    setSecondarySession({ serverId, sessionId });
  }, []);

  const handleCloseSplit = useCallback(() => {
    setSecondarySession(null);
  }, []);

  // --- Mobile layout: MobileDashboard, with a full-screen SessionView / Agents page on top ---
  // The dashboard stays mounted (hidden) under an open session so its scroll
  // spot and tile state survive the round trip.
  if (isMobile) {
    const covered = !!activeSession || agentsOpen;
    return (
      <SessionActionsProvider
        list={sessionList}
        connectedServerIds={connectedServerIds}
        onOpen={activeSession ? handleSheetPick : handleOpenFromOverview}
        onOpenInSplit={handleOpenInSplit}
        onCloseSplit={handleCloseSplit}
        secondarySession={secondarySession}
      >
        <BackLevelContext.Provider value={BACK_LEVEL.rootDialogs}>
        <MobileDashboard
          hidden={covered}
          onOpenAgents={openAgents}
          summaries={summaries}
          list={sessionList}
          serverNames={serverNames}
          offline={offlineServers}
          onSelectSession={handleSelectSession}
          onOpenFromOverview={handleOpenFromOverview}
          onSessionCreated={handleSessionCreated}
          onSettings={onSettings}
          onRemoteCapabilities={(serverId: string) => setCapabilitiesServerId(serverId)}
        />
        </BackLevelContext.Provider>
        {activeSession ? (
          <BackLevelContext.Provider value={BACK_LEVEL.inSession}>
          <div className="dashboard">
            <main className="dashboard-main" style={{ width: '100%' }}>
              <ComponentErrorBoundary name="SessionView">
                <SessionView
                  serverId={activeSession.serverId}
                  sessionId={activeSession.sessionId}
                  tmuxSessionName={activeSessionSummary?.tmuxSessionName}
                  title={activeSessionSummary && sessionTitle(activeSessionSummary)}
                  agent={activeSessionSummary?.agent}
                  profileLabel={activeSessionSummary?.profileId ? activeSessionSummary.profileLabel || activeSessionSummary.profileId : undefined}
                  auth={activeSessionSummary?.auth}
                  model={activeSessionSummary?.model}
                  permissionMode={activeSessionSummary?.permissionMode}
                  workGroup={isForemanView ? activeWorkGroup : undefined}
                  onViewWorker={handleViewWorker}
                  onSendWorkerInput={handleSendWorkerInput}
                  onMergeGroup={handleMergeGroup}
                  onCancelGroup={handleCancelGroup}
                  onRetryWorker={handleRetryWorker}
                  onDismissGroup={handleDismissGroup}
                  merging={merging}
                  onToggleSidebar={handleMobileBack}
                  headerChip={(
                    <>
                      {needsYouChip}
                      <button
                        className="session-recent-btn"
                        onClick={() => {
                          sessionList.settle();
                          setSwitchSheetOpen(true);
                        }}
                        title="Switch session (or swipe the header)"
                        aria-label="Switch session"
                        aria-haspopup="dialog"
                      >
                        {'\u21c4'}
                      </button>
                    </>
                  )}
                  onHeaderSwipe={handleHeaderSwipe}
                />
              </ComponentErrorBoundary>
            </main>

            {showNotifSettings && (
              <Suspense fallback={null}>
                <NotificationSettingsModal
                  serverId={activeSession.serverId}
                  onClose={() => setShowNotifSettings(false)}
                />
              </Suspense>
            )}
            {switchSheetOpen && (
              <SwitchSheet
                list={sessionList}
                serverNames={serverNames}
                offline={offlineServers}
                currentKey={missionKey(activeSession.serverId, activeSession.sessionId)}
                onOpen={handleSheetPick}
                onClose={() => setSwitchSheetOpen(false)}
              />
            )}
          </div>
          </BackLevelContext.Provider>
        ) : agentsOpen ? (
          <div className="dashboard">
            <main className="dashboard-main" style={{ width: '100%' }}>
              {agentsPage(() => {
                if (history.state?.agents) {
                  suppressPopstate.current = true;
                  history.back();
                }
                setAgentsOpen(false);
              })}
            </main>
          </div>
        ) : null}
        <BackLevelContext.Provider value={BACK_LEVEL.rootDialogs}>
        {!covered && capabilitiesServerId && (
          <Suspense fallback={null}>
            <RemoteCapabilitiesPanel
              serverId={capabilitiesServerId}
              serverName={snapshots.find(s => s.serverId === capabilitiesServerId)?.serverName ?? 'Server'}
              onClose={() => setCapabilitiesServerId(null)}
            />
          </Suspense>
        )}
        </BackLevelContext.Provider>
        {heraldScreen}
        {/* iPad / phone with a hardware keyboard. */}
        <SessionSwitcher items={switcherItems} onSwitch={onSwitcherPick} />
      </SessionActionsProvider>
    );
  }

  // --- Desktop layout: Sidebar + SessionView ---
  return (
    <div className="dashboard">
      <div
        className={`sidebar-backdrop${sidebarOpen ? ' visible' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />
      <ComponentErrorBoundary name="SessionSidebar">
        <SessionSidebar
          summaries={summaries}
          list={sessionList}
          onOrderChange={setSidebarOrder}
          activeSession={activeSession}
          onSelectSession={handleSelectSession}
          onSessionCreated={handleSessionCreated}
          onOpenInSplit={handleOpenInSplit}
          onCloseSplit={handleCloseSplit}
          secondarySession={secondarySession}
          onNotificationSettings={activeSession ? () => setShowNotifSettings(true) : undefined}
          onSettings={onSettings}
          onRemoteCapabilities={(serverId) => setCapabilitiesServerId(serverId)}
          mutedSessions={sessionMute.mutedSessions}
          onToggleMute={handleToggleMute}
          sessionBells={sessionMute.bells}
          onSetBell={handleSetBell}
          workGroups={allWorkGroups}
          mobileOpen={sidebarOpen}
          showJumpNumbers={showJumpNumbers}
          jumpNumberMap={jumpNumberMap}
          style={{ width: sidebarWidth }}
          onOpenAgents={() => (agentsOpen ? setAgentsOpen(false) : openAgents())}
          agentsActive={agentsOpen}
        />
      </ComponentErrorBoundary>
      <div className="sidebar-drag-handle" onMouseDown={handleDragStart} />
      <main
        className={`dashboard-main${secondarySession ? ' split-enabled' : ''}`}
        ref={splitContainerRef as React.RefObject<HTMLElement>}
      >
        {agentsOpen ? agentsPage(() => setAgentsOpen(false)) : (<>
        <ComponentErrorBoundary name="SessionView">
          <SessionView
            serverId={activeSession?.serverId ?? null}
            sessionId={activeSession?.sessionId ?? null}
            tmuxSessionName={activeSessionSummary?.tmuxSessionName}
            agent={activeSessionSummary?.agent}
            profileLabel={activeSessionSummary?.profileId ? activeSessionSummary.profileLabel || activeSessionSummary.profileId : undefined}
            auth={activeSessionSummary?.auth}
            model={activeSessionSummary?.model}
            permissionMode={activeSessionSummary?.permissionMode}
            projectPath={activeSessionSummary?.projectPath}
            workGroup={isForemanView ? activeWorkGroup : undefined}
            onViewWorker={handleViewWorker}
            onSendWorkerInput={handleSendWorkerInput}
            onMergeGroup={handleMergeGroup}
            onCancelGroup={handleCancelGroup}
            onRetryWorker={handleRetryWorker}
            onDismissGroup={handleDismissGroup}
            merging={merging}
            onToggleSidebar={toggleSidebar}
            headerChip={activeSession ? needsYouChip : undefined}
            style={secondarySession ? { flex: `0 0 ${splitPreviewRatio ?? splitRatio}%` } : undefined}
          />
        </ComponentErrorBoundary>
        {secondarySession && (
          <>
            <div
              className={`split-divider-area${splitDragging ? ' dragging' : ''}`}
              onMouseDown={handleSplitDragStart}
            >
              <div className="split-divider-line" />
              <button
                className="split-close-btn"
                onClick={handleCloseSplit}
                title="Close split view"
              >
                &#x2715;
              </button>
            </div>
            {splitDragging && (
              <div className="split-snap-indicators">
                {[33, 50, 67].map(pos => (
                  <div
                    key={pos}
                    className={`split-snap-line${Math.abs((splitPreviewRatio ?? splitRatio) - pos) < 8 ? ' active' : ''}`}
                    style={{ left: `${pos}%` }}
                  />
                ))}
              </div>
            )}
            <ComponentErrorBoundary name="SessionView (split)">
              <SessionView
                serverId={secondarySession.serverId}
                sessionId={secondarySession.sessionId}
                tmuxSessionName={(() => {
                  const ss = summaries.get(secondarySession.serverId);
                  return ss?.sessions.find(s => s.id === secondarySession.sessionId)?.tmuxSessionName;
                })()}
                projectPath={(() => {
                  const ss = summaries.get(secondarySession.serverId);
                  return ss?.sessions.find(s => s.id === secondarySession.sessionId)?.projectPath;
                })()}
                agent={summaries.get(secondarySession.serverId)?.sessions.find(s => s.id === secondarySession.sessionId)?.agent}
                profileLabel={summaries.get(secondarySession.serverId)?.sessions.find(s => s.id === secondarySession.sessionId)?.profileLabel}
                auth={summaries.get(secondarySession.serverId)?.sessions.find(s => s.id === secondarySession.sessionId)?.auth}
                model={summaries.get(secondarySession.serverId)?.sessions.find(s => s.id === secondarySession.sessionId)?.model}
                permissionMode={summaries.get(secondarySession.serverId)?.sessions.find(s => s.id === secondarySession.sessionId)?.permissionMode}
                style={{ flex: `0 0 ${100 - (splitPreviewRatio ?? splitRatio)}%` }}
              />
            </ComponentErrorBoundary>
          </>
        )}
        </>)}
      </main>

      <aside
        className={`herald-dock${herald.panelOpen ? ' herald-dock--open' : ''}`}
        aria-hidden={!herald.panelOpen}
      >
        <div className="herald-dock__inner">
          <ComponentErrorBoundary name="Herald">
            <HeraldPanel variant="docked" onOpenSession={handleHeraldOpenSession} onClose={herald.close} />
          </ComponentErrorBoundary>
        </div>
      </aside>

      {showNotifSettings && activeSession && (
        <Suspense fallback={null}>
          <NotificationSettingsModal
            serverId={activeSession.serverId}
            onClose={() => setShowNotifSettings(false)}
          />
        </Suspense>
      )}

      {capabilitiesServerId && (
        <Suspense fallback={null}>
          <RemoteCapabilitiesPanel
            serverId={capabilitiesServerId}
            serverName={snapshots.find(s => s.serverId === capabilitiesServerId)?.serverName ?? 'Server'}
            onClose={() => setCapabilitiesServerId(null)}
          />
        </Suspense>
      )}

      {showShortcutHelp && (
        <ShortcutHelpOverlay onClose={() => setShowShortcutHelp(false)} />
      )}

      <SessionSwitcher items={switcherItems} onSwitch={onSwitcherPick} />
    </div>
  );
}
