import { eventBus } from '../utils/eventBus';
import { useDraggable } from '../hooks/useDraggable';
import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { PendingAttachment, WorkGroup } from '../types';
import type { CodingAgent } from '../types';
import type { SessionAuth } from '../types/profiles';
import { useConversation, describeSendError, type SendOutcome } from '../hooks/useConversation';
import { useTasks } from '../hooks/useTasks';
import { useSubAgents } from '../hooks/useSubAgents';
import { useBypassPermissions } from '../hooks/useBypassPermissions';
import { useOpenFiles } from '../hooks/useOpenFiles';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { connectionManager } from '../services/ConnectionManager';
import type { ChoiceData } from '../services/sendChoice';
import { useAnswerChoice } from '../hooks/useAnswerChoice';
import { RunAnywayBanner } from './RunAnywayBanner';
import { isMobileViewport, isTouchDevice, mayGrabFocus } from '../utils/platform';
import { tapCopyTarget } from './CopyArea';
import { focusTrapActive } from '../utils/focusTrap';
import { horizontalSwipe, type SwipePoint } from '../utils/headerSwipe';
import { useSessionBell, isBellArmed } from '../hooks/useSessionBell';
import { useSkills } from '../hooks/useSkills';
import { useBackLayer } from '../hooks/useBackLayer';
import { WaitingIndicator } from './WaitingIndicator';
import { TaskList } from './TaskList';
import { withoutInvalidQuestions } from '../utils/auqAnswers';
import { MessageList } from './MessageList';
import { InputBar, InputBarHandle, type TerminalSendResult } from './InputBar';
import { DispatchPanel } from './DispatchPanel';
import { DispatchOpener } from './DispatchOpener';
import { ArtifactViewerModal } from './ArtifactViewerModal';
import { FileTabBar } from './FileTabBar';
import { extractPlanFilePath, extractInlinePlan } from './MessageBubble';
import { SearchBar } from './SearchBar';
import { ConversationSearch } from './ConversationSearch';
import { TerminalPanel } from './TerminalPanel';
import { WorkGroupBar } from './WorkGroupBar';
import { WorkGroupPanel } from './WorkGroupPanel';
import { FileFinder } from './FileFinder';
import { SkillBrowser } from './SkillBrowser';
import { useBookmarks } from '../hooks/useBookmarks';
import { BookmarkList } from './BookmarkList';
import { FetchErrorBanner } from './FetchErrorBanner';
import { BabysitBar } from './babysit/BabysitBar';
import { BabysitBriefDialog } from './babysit/BabysitBriefDialog';
import { BabysitHeaderButton } from './babysit/BabysitHeaderButton';
import { useBabysit } from '../hooks/useBabysit';
import { ComponentErrorBoundary } from './ComponentErrorBoundary';
import { ScrollDebugPanel } from './ScrollDebugPanel';
import { SettingsModal } from './SettingsModal';
import { HeaderOverflowMenu, OverflowMenuItem } from './HeaderOverflowMenu';
import { hideToolsKey } from '../services/storageKeys';
import { ReviewProvider, type ReviewApi } from './review/ReviewContext';
import { ChangeStrip } from './review/ChangeStrip';
import { ReviewShell } from './review/ReviewShell';
import { ReviewHeaderButton } from './review/ReviewHeaderButton';
import { useReviewSummary } from '../hooks/useReviewSummary';
import { ApiKeyBadge, ProfileBadge } from './ProfilePicker';
import { ModelChip } from './ModelChip';
import { PermissionModeChip } from './PermissionModeChip';
import type { SessionModelState } from '../types/model';
import type { PermissionModeState } from '../types/permissionMode';

const FileViewerModal = lazy(() => import('./FileViewerModal').then(m => ({ default: m.FileViewerModal })));

interface SessionViewProps {
  serverId: string | null;
  sessionId: string | null;
  tmuxSessionName?: string;
  workGroup?: WorkGroup;
  onViewWorker?: (sessionId: string) => void;
  onSendWorkerInput?: (workerId: string, text: string) => void;
  onMergeGroup?: () => void;
  onCancelGroup?: () => void;
  onRetryWorker?: (workerId: string) => void;
  onDismissGroup?: () => void;
  merging?: boolean;
  projectPath?: string;
  /** The session's coding agent from the summary (absent = Claude Code). */
  agent?: CodingAgent;
  /** Account profile label when not the default login (from the summary). */
  profileLabel?: string;
  /** What the session signs in with (from the summary; absent = unknown). */
  auth?: SessionAuth;
  /** Model + effort from the summary (newer daemons): header chip. */
  model?: SessionModelState;
  /** Live permission mode from the summary (newer daemons): header chip. */
  permissionMode?: PermissionModeState;
  onToggleSidebar?: () => void;
  /** Extra header control next to Back (Mission Control "N need you" chip). */
  headerChip?: React.ReactNode;
  /** Mobile: a horizontal swipe on the header (Dashboard: previous MRU session). */
  onHeaderSwipe?: () => void;
  style?: React.CSSProperties;
}

export function SessionView({
  serverId,
  sessionId,
  tmuxSessionName,
  workGroup,
  onViewWorker,
  onSendWorkerInput,
  onMergeGroup,
  onCancelGroup,
  onRetryWorker,
  onDismissGroup,
  merging,
  projectPath,
  agent,
  profileLabel,
  auth,
  model,
  permissionMode,
  onToggleSidebar,
  headerChip,
  onHeaderSwipe,
  style,
}: SessionViewProps) {
  const {
    highlights,
    turn,
    status,
    loading,
    loadingMore,
    hasMore,
    error,
    sendInput,
    sendInputDetailed,
    connected,
    refresh,
    runAnyway,
    sendError,
    clearSendError,
    cancelMessage,
    addOptimisticMessage,
    loadMore,
  } = useConversation(serverId, sessionId, tmuxSessionName);
  const swipeStartRef = useRef<SwipePoint | null>(null);

  const { tasks, loading: tasksLoading, error: tasksError, refresh: refreshTasks } = useTasks(serverId, sessionId);
  const reviewSummary = useReviewSummary(serverId, sessionId);
  const reviewApi = useRef<ReviewApi | null>(null);
  const { agents, runningCount, totalAgents, error: agentsError } = useSubAgents(serverId, sessionId);
  const bypass = useBypassPermissions(serverId, sessionId);
  const sessionMute = useSessionBell(serverId);
  const { skills } = useSkills(serverId, sessionId || undefined);
  // Image send error state (auto-clears after 5s)
  const [imageSendError, setImageSendError] = useState<string | null>(null);
  useEffect(() => {
    if (!sendError) return;
    const t = setTimeout(clearSendError, 8000);
    return () => clearTimeout(t);
  }, [sendError, clearSendError]);
  useEffect(() => {
    if (!imageSendError) return;
    const t = setTimeout(() => setImageSendError(null), 5000);
    return () => clearTimeout(t);
  }, [imageSendError]);

  // Dispatch panel state
  const DISPATCH_HEIGHT_KEY = 'dispatch-panel-height';
  const [dispatchCollapsed, setDispatchCollapsed] = useState(true);
  // Mobile "N agents done" bar: closed per session; reappears when the agent count grows.
  const [doneBarDismissedAt, setDoneBarDismissedAt] = useState<Record<string, number>>({});
  const doneBarKey = `${serverId ?? ''}:${sessionId ?? ''}`;
  const doneBarDismissed = (doneBarDismissedAt[doneBarKey] ?? -1) >= totalAgents;
  const dispatchDrag = useDraggable({
    direction: 'vertical',
    initialValue: 280,
    min: 100,
    max: 2000,
    storageKey: DISPATCH_HEIGHT_KEY,
    transform: (ev, startEvent) => {
      const container = (startEvent.target as HTMLElement).closest('.session-view');
      if (!container) return 280;
      const rect = container.getBoundingClientRect();
      return Math.min(
        Math.max(rect.bottom - ev.clientY, 100),
        rect.height - 100,
      );
    },
  });

  // File viewer state
  const [viewingFile, setViewingFile] = useState<string | null>(null);
  const { openFiles, openFile, closeFile: closeOpenFile, closeAllFiles } = useOpenFiles(serverId, sessionId);

  // Conversation search state
  const [showConversationSearch, setShowConversationSearch] = useState(false);

  // Artifact viewer state
  const [artifactContent, setArtifactContent] = useState<{ content: string; title?: string } | null>(null);

  // Terminal view state
  const [showTerminal, setShowTerminal] = useState(false);
  // A chat message refused before the switch has its text in the chat: not the terminal's news.
  useEffect(() => clearSendError(), [showTerminal, clearSendError]);

  // Work group panel state
  const [showWorkGroupPanel, setShowWorkGroupPanel] = useState(false);

  // Search state
  const [searchTerm, setSearchTerm] = useState<string | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);

  // File finder state
  const [showFileFinder, setShowFileFinder] = useState(false);

  // Code review drawer state (owned by ReviewProvider; mirrored for overlay/back handling)
  const [showCodeReviewModal, setShowCodeReviewModalState] = useState(false);
  const setShowCodeReviewModal = useCallback((open: boolean) => {
    if (open) reviewApi.current?.openDrawer();
    else reviewApi.current?.closeDrawer();
  }, []);

  // Skill browser state
  const [showSkillBrowser, setShowSkillBrowser] = useState(false);

  // Settings modal state (gear icon in header)
  const [showSettings, setShowSettings] = useState(false);

  // Scroll debug panel state (Cmd+Alt+Shift+D)
  const [showScrollDebugPanel, setShowScrollDebugPanel] = useState(false);

  // Bookmarks
  const { addBookmark, removeBookmark, isBookmarked, sessionBookmarks } = useBookmarks(serverId);
  const [showBookmarks, setShowBookmarks] = useState(false);
  const currentBookmarks = sessionId ? sessionBookmarks(sessionId) : [];

  // Tool card visibility (persisted per session in localStorage).
  //
  // We use the "derived state with sync update during render" pattern
  // (see https://react.dev/reference/react/useState#storing-information-from-previous-renders)
  // so that on a session change, the very first render sees the correct
  // `hideTools` value rather than the stale value from the prior session.
  // A useEffect-based resync would leave a one-frame window where the
  // MessageList rendered against the wrong filter state — historically that
  // window was visible as a "blank chat until you toggle the filter" bug,
  // because the inline per-message filter ran against a mismatched snapshot.
  const toolsKey = sessionId ? hideToolsKey(sessionId) : null;
  const readHideTools = (key: string | null) =>
    key ? localStorage.getItem(key) !== '0' : true;
  const [hideToolsState, setHideToolsState] = useState<{ key: string | null; value: boolean }>(
    () => ({ key: toolsKey, value: readHideTools(toolsKey) }),
  );
  if (hideToolsState.key !== toolsKey) {
    // Sync recompute during render — no extra commit, no stale first paint.
    setHideToolsState({ key: toolsKey, value: readHideTools(toolsKey) });
  }
  const hideTools = hideToolsState.key === toolsKey
    ? hideToolsState.value
    : readHideTools(toolsKey);
  const setHideTools = useCallback((hide: boolean) => {
    setHideToolsState({ key: toolsKey, value: hide });
    if (toolsKey) localStorage.setItem(toolsKey, hide ? '1' : '0');
  }, [toolsKey]);

  const searchMatches = useMemo(() => {
    if (!searchTerm) return [];
    const lower = searchTerm.toLowerCase();
    const shown = withoutInvalidQuestions(highlights);
    return shown
      .map((h, i) => ({ id: h.id, index: i }))
      .filter(({ index }) => shown[index].content?.toLowerCase().includes(lower));
  }, [highlights, searchTerm]);

  // Detect plan file from conversation (Claude-generated plans)
  const latestPlanFile = useMemo(() => {
    for (let i = highlights.length - 1; i >= 0; i--) {
      const planPath = extractPlanFilePath(highlights[i]);
      if (planPath) return planPath;
    }
    return null;
  }, [highlights]);

  // Detect inline plan content (ExitPlanMode with input.plan)
  const latestInlinePlan = useMemo(() => {
    if (latestPlanFile) return null; // file path takes priority
    for (let i = highlights.length - 1; i >= 0; i--) {
      const plan = extractInlinePlan(highlights[i]);
      if (plan) return plan;
    }
    return null;
  }, [highlights, latestPlanFile]);

  const showDispatchPanel = !dispatchCollapsed && totalAgents > 0;



  // Session babysitter (Herald answers this session's simple questions). The
  // view is reused across sessions: the brief dialog never carries over.
  const babysit = useBabysit(serverId, sessionId);
  const [showBabysitDialog, setShowBabysitDialog] = useState(false);
  useEffect(() => { setShowBabysitDialog(false); }, [serverId, sessionId]);
  const openBabysitDialog = useCallback(() => setShowBabysitDialog(true), []);
  const closeBabysitDialog = useCallback(() => setShowBabysitDialog(false), []);

  // Track whether dispatch overlay is open on mobile (for back gesture)
  const dispatchOverlayOpen = isMobileViewport() && !dispatchCollapsed && totalAgents > 0;
  useBackLayer(showTerminal && !!tmuxSessionName && !!serverId, () => setShowTerminal(false));

  // Signal to Dashboard that an overlay is open (for back gesture coordination)
  useEffect(() => {
    const isOverlay = showBabysitDialog || showTerminal || showWorkGroupPanel || showConversationSearch || showFileFinder || showCodeReviewModal || dispatchOverlayOpen || !!viewingFile || !!artifactContent || showBookmarks || showSkillBrowser || showSettings;
    document.body.dataset.overlay = isOverlay ? 'true' : '';
    return () => { document.body.dataset.overlay = ''; };
  }, [showTerminal, showWorkGroupPanel, showConversationSearch, showFileFinder, showCodeReviewModal, dispatchOverlayOpen, viewingFile, artifactContent, showBookmarks, showSkillBrowser, showSettings, showBabysitDialog]);

  // Listen for close-overlay event from Dashboard's back gesture handler
  useEffect(() => {
    const handler = () => {
      // Close innermost/topmost overlay first
      if (showBabysitDialog) setShowBabysitDialog(false);
      else if (showSettings) setShowSettings(false);
      else if (showSkillBrowser) setShowSkillBrowser(false);
      else if (artifactContent) setArtifactContent(null);
      else if (viewingFile) setViewingFile(null);
      else if (dispatchOverlayOpen) setDispatchCollapsed(true);
      else if (showCodeReviewModal) setShowCodeReviewModal(false);
      else if (showConversationSearch) setShowConversationSearch(false);
      else if (showFileFinder) setShowFileFinder(false);
      else if (showBookmarks) setShowBookmarks(false);
      else if (showTerminal) setShowTerminal(false);
      else if (showWorkGroupPanel) setShowWorkGroupPanel(false);
    };
    return eventBus.on('close-overlay', handler);
  }, [showTerminal, showWorkGroupPanel, showConversationSearch, showFileFinder, showCodeReviewModal, dispatchOverlayOpen, viewingFile, artifactContent, showBookmarks, showSkillBrowser, showSettings, showBabysitDialog]);

  // Reset views when session changes, auto-focus on desktop only
  useEffect(() => {
    setShowTerminal(false);
    setShowWorkGroupPanel(false);
    setShowSkillBrowser(false);
    setViewingFile(null);
    if (serverId && sessionId && mayGrabFocus()) {
      requestAnimationFrame(() => {
        if (focusTrapActive()) return;
        const textarea = document.querySelector('.input-bar-textarea') as HTMLElement | null;
        textarea?.focus();
      });
    }
  }, [serverId, sessionId]);

  // Always keep textarea focused on desktop — re-focus whenever focus leaves
  useEffect(() => {
    if (isMobileViewport() || !serverId || !sessionId) return;
    // Track mouse-down state to avoid stealing focus during click-drag selection
    let mouseDown = false;
    const onMouseDown = () => { mouseDown = true; };
    const onMouseUp = (e: MouseEvent) => {
      mouseDown = false;
      // A tap on inline code copies it: no keyboard for that on a tablet. With a
      // mouse the box keeps the focus it had, ready for the paste.
      if (isTouchDevice() && e.target instanceof Element && tapCopyTarget(e.target)) return;
      // After mouseup, refocus if no text was selected and focus isn't on an interactive element
      requestAnimationFrame(() => {
        // The review drawer owns the keyboard while open.
        if (focusTrapActive()) return;
        const active = document.activeElement;
        if (active && active.closest('input, textarea:not(.input-bar-textarea), [contenteditable], select, a, button, [role="button"], .context-menu')) return;
        const selection = window.getSelection();
        if (selection && selection.toString().length > 0) return;
        const textarea = document.querySelector('.input-bar-textarea') as HTMLElement | null;
        textarea?.focus();
      });
    };

    const refocus = () => {
      requestAnimationFrame(() => {
        if (mouseDown) return;
        if (focusTrapActive()) return;
        const active = document.activeElement;
        // Don't steal focus from other interactive elements
        if (active && active.closest('input, textarea:not(.input-bar-textarea), [contenteditable], select, a, button, [role="button"], .context-menu')) return;
        // Don't steal focus if user is selecting text
        const selection = window.getSelection();
        if (selection && selection.toString().length > 0) return;
        const textarea = document.querySelector('.input-bar-textarea') as HTMLElement | null;
        textarea?.focus();
      });
    };
    // Focus on any view change (terminal toggle, etc.)
    const grab = mayGrabFocus();
    if (grab) refocus();
    // When user starts typing and focus isn't on an interactive element, redirect to textarea
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.length !== 1) return; // Ignore non-printable keys (arrows, function keys, etc.)
      if (e.ctrlKey || e.altKey || e.metaKey) return; // Ignore keyboard shortcuts
      if (focusTrapActive()) return; // drawer shortcuts (j/k/...) are not typing
      const active = document.activeElement;
      if (active && active !== document.body) return;
      const textarea = document.querySelector('.input-bar-textarea') as HTMLElement | null;
      textarea?.focus();
    };

    // Re-focus when clicks happen outside interactive elements
    if (grab) {
      document.addEventListener('focusout', refocus);
      document.addEventListener('mousedown', onMouseDown);
      document.addEventListener('mouseup', onMouseUp);
    }
    // Typing on a real keyboard still lands in the message box, on an iPad too.
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('focusout', refocus);
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showTerminal, serverId, sessionId]);

  // Click on conversation area focuses textarea (desktop only)
  const handleConversationClick = useCallback((e: React.MouseEvent) => {
    if (!mayGrabFocus() || focusTrapActive()) return;
    const target = e.target as HTMLElement;
    // Don't steal focus from interactive elements
    if (target.closest('button, a, input, textarea, [role="button"], .msg-option-btn, .tool-card, .question-block, .dispatch-panel, .dispatch-mobile-overlay')) return;
    // Don't steal focus if user is selecting text
    const selection = window.getSelection();
    if (selection && selection.toString().length > 0) return;
    const textarea = document.querySelector('.input-bar-textarea') as HTMLElement | null;
    textarea?.focus();
  }, []);

  const handleSend = useCallback(
    async (text: string): Promise<SendOutcome> => {
      return sendInputDetailed(text);
    },
    [sendInputDetailed],
  );

  const handleReviewComment = useCallback((text: string) => { void sendInput(text); }, [sendInput]);

  const handleSendWithAttachments = useCallback(
    async (text: string, attachments: PendingAttachment[]): Promise<boolean> => {
      if (!serverId) return false;
      const conn = connectionManager.getConnection(serverId);
      if (!conn) return false;

      // Client-side size cap (mirrors the daemon's MAX_ATTACHMENT_FILE_SIZE_BYTES).
      const MAX_ATTACHMENT_FILE_SIZE_BYTES = 50 * 1024 * 1024;

      try {
        // Upload each attachment, collecting the on-disk paths the daemon wrote.
        // The request/field names stay 'upload_image' / 'imagePaths' to minimize
        // churn — the daemon handles non-image files behind the same names.
        const imagePaths: string[] = [];
        for (const att of attachments) {
          if (att.size > MAX_ATTACHMENT_FILE_SIZE_BYTES) {
            setImageSendError(`"${att.name}" is too large (max 50 MB)`);
            return false;
          }

          const reader = new FileReader();
          const base64 = await new Promise<string>((resolve, reject) => {
            reader.onload = () => {
              const result = reader.result as string;
              // Strip data:<mime>;base64, prefix
              const b64 = result.includes(',') ? result.split(',')[1] : result;
              resolve(b64);
            };
            reader.onerror = reject;
            reader.readAsDataURL(att.file);
          });

          const response = await conn.sendRequest('upload_image', {
            base64,
            mimeType: att.mimeType,
            filename: att.name,
          });

          if (!response.success) {
            console.error('Attachment upload failed:', response.error);
            setImageSendError(response.error || 'Attachment upload failed');
            return false;
          }

          const payload = response.payload as { filepath?: string };
          if (payload?.filepath) {
            imagePaths.push(payload.filepath);
          }
        }

        // Send message with attachment paths
        const response = await conn.sendRequest('send_with_images', {
          message: text,
          imagePaths,
          tmuxSessionName,
          sessionId,
        });

        if (!response.success) {
          const errMsg = response.error === 'tmux_session_not_found'
            ? 'tmux session not found'
            : (describeSendError(response.error, response.payload) || response.error || 'Failed to send attachments');
          setImageSendError(errMsg);
        }

        return response.success;
      } catch (err) {
        console.error('Failed to send attachments:', err);
        setImageSendError('Failed to send attachments');
        return false;
      }
    },
    [serverId, sessionId, tmuxSessionName],
  );

  const handleViewFile = useCallback((path: string) => {
    setViewingFile(path);
    openFile(path);
  }, [openFile]);

  const handleCloseFileTab = useCallback((path: string) => {
    closeOpenFile(path);
    setViewingFile(prev => prev === path ? null : prev);
  }, [closeOpenFile]);

  const handleCloseAllFileTabs = useCallback(() => {
    closeAllFiles();
    setViewingFile(null);
  }, [closeAllFiles]);

  const handleViewArtifact = useCallback((content: string, title?: string) => {
    setArtifactContent({ content, title });
  }, []);

  const handleToggleBookmark = useCallback((messageId: string, content: string) => {
    if (!sessionId) return;
    if (isBookmarked(messageId)) {
      removeBookmark(messageId);
    } else {
      addBookmark(messageId, sessionId, content);
    }
  }, [sessionId, isBookmarked, removeBookmark, addBookmark]);

  const handleCloseSearch = useCallback(() => {
    setShowSearch(false);
    setSearchTerm(null);
    setCurrentMatchIndex(0);
  }, []);

  const handleSearchNext = useCallback(() => {
    if (searchMatches.length === 0) return;
    setCurrentMatchIndex(prev => (prev + 1) % searchMatches.length);
  }, [searchMatches.length]);

  const handleSearchPrev = useCallback(() => {
    if (searchMatches.length === 0) return;
    setCurrentMatchIndex(prev => (prev - 1 + searchMatches.length) % searchMatches.length);
  }, [searchMatches.length]);

  // Session-specific keyboard shortcuts
  useKeyboardShortcuts(useMemo(() => [
    { key: 'f', meta: true, alt: true, handler: () => setShowSearch(true) },
    { key: 'p', meta: true, alt: true, handler: () => setShowFileFinder(true) },
    { key: 't', meta: true, alt: true, handler: () => { if (tmuxSessionName) setShowTerminal(prev => !prev); } },
    { key: 'g', meta: true, alt: true, handler: () => { if (totalAgents > 0) setDispatchCollapsed(prev => !prev); } },
    { key: 'a', meta: true, alt: true, shift: true, handler: () => bypass.toggle() },
    { key: 'm', meta: true, alt: true, shift: true, handler: () => { if (sessionId) sessionMute.toggleMute(sessionId); } },
    { key: 'd', meta: true, alt: true, shift: true, handler: () => setShowScrollDebugPanel(prev => !prev) },
    { key: 'Escape', handler: () => {
      if (showCodeReviewModal) setShowCodeReviewModal(false);
      else if (showFileFinder) setShowFileFinder(false);
      else if (showSearch) handleCloseSearch();
      else if (artifactContent) setArtifactContent(null);
      else if (viewingFile) setViewingFile(null);
      else if (showConversationSearch) setShowConversationSearch(false);
    }},
  ], [tmuxSessionName, totalAgents, showSearch, showFileFinder, showCodeReviewModal, viewingFile, showConversationSearch, artifactContent, sessionId, bypass, sessionMute, handleCloseSearch]));

  const sendTerminalText = useCallback(async (text: string): Promise<TerminalSendResult> => {
    if (!serverId || !tmuxSessionName) return { reason: 'Not sent: this session has no terminal.' };
    const conn = connectionManager.getConnection(serverId);
    if (!conn?.isConnected()) return { reason: 'Not sent: the server is not connected.' };
    try {
      const response = await conn.sendRequest('send_terminal_text', {
        sessionName: tmuxSessionName,
        text,
      });
      if (!response.success) {
        const message = (response.payload as { message?: unknown } | undefined)?.message;
        return { reason: typeof message === 'string' ? message : 'Not sent: the terminal did not take it.' };
      }
      // Enter and the number of a row are no messages.
      if (text && !/^\d$/.test(text)) addOptimisticMessage(text);
      return true;
    } catch {
      return false;
    }
  }, [serverId, tmuxSessionName, addOptimisticMessage]);

  const sendTerminalKey = useCallback((key: string) => {
    if (!serverId || !tmuxSessionName) return;
    const conn = connectionManager.getConnection(serverId);
    if (!conn?.isConnected()) return;
    conn.sendRequest('send_terminal_keys', {
      sessionName: tmuxSessionName,
      keys: [key],
    });
  }, [serverId, tmuxSessionName]);

  const handleCancel = useCallback(() => {
    sendTerminalKey('C-c');
  }, [sendTerminalKey]);

  // Reference to InputBar for pre-filling text on cancel
  const inputBarRef = useRef<InputBarHandle>(null);

  const handleCancelMessage = useCallback(async (clientMessageId: string) => {
    const originalText = await cancelMessage(clientMessageId);
    if (originalText && inputBarRef.current) {
      inputBarRef.current.prefill(originalText);
    }
  }, [cancelMessage]);

  const handleSelectOption = useCallback((label: string) => {
    return sendInput(label, { skipOptimistic: true });
  }, [sendInput]);

  // "No" on a start-up prompt: its card leaves with the agent, this says why the chat is empty.
  const [declinedPrompt, setDeclinedPrompt] = useState<string | null>(null);

  const { answer: answerChoice, notice: choiceNotice, clearNotice: clearChoiceNotice } =
    useAnswerChoice(serverId, sessionId, tmuxSessionName, refresh);
  const handleSelectChoice = useCallback(async (choice: ChoiceData): Promise<boolean> => {
    const ok = await answerChoice(choice);
    if (ok && choice.promptKind === 'trust' && choice.selectedIndices[0] === 1) {
      setDeclinedPrompt(sessionId);
    }
    return ok;
  }, [answerChoice, sessionId]);

  if (!serverId || !sessionId) {
    return (
      <div className="session-view-empty" style={style}>
        <p>Select a session from the sidebar</p>
      </div>
    );
  }

  // A cached conversation stays readable when a refresh fails / offline.
  if (error && highlights.length === 0) {
    return (
      <div className="session-view-empty" style={style}>
        <p className="session-view-error">{error}</p>
      </div>
    );
  }

  const mobile = isMobileViewport();

  // View/action buttons — shown in header on mobile, in header bar on desktop
  const viewButtons = (
    <>
      <button
        className="session-header-btn"
        onClick={() => setShowFileFinder(true)}
        title="Search files (Cmd+P)"
      >
        Files
      </button>
      {latestPlanFile ? (
        <button
          className="session-header-btn plan-btn"
          onClick={() => handleViewFile(latestPlanFile)}
          title={`View plan: ${latestPlanFile}`}
        >
          Plan
        </button>
      ) : latestInlinePlan ? (
        <button
          className="session-header-btn plan-btn"
          onClick={() => setArtifactContent({ content: latestInlinePlan, title: 'Plan' })}
          title="View plan"
        >
          Plan
        </button>
      ) : null}
      <button
        className="session-header-btn"
        onClick={() => setShowConversationSearch(true)}
        title="Search past conversations"
      >
        Search
      </button>
      {currentBookmarks.length > 0 && (
        <button
          className="session-header-btn"
          onClick={() => setShowBookmarks(!showBookmarks)}
          title="View bookmarks"
        >
          Bookmarks ({currentBookmarks.length})
        </button>
      )}
      <ReviewHeaderButton />
      <BabysitHeaderButton serverId={serverId} sessionId={sessionId} onClick={openBabysitDialog} />
      <button
        className="session-header-btn"
        onClick={() => setShowSkillBrowser(true)}
        title="Browse and manage skills"
      >
        Skills
      </button>
    </>
  );

  // Transient / view-mode buttons — stay in header (not settings).
  // Terminal: only when tmux is attached.
  const transientButtons = (
    <>
      {tmuxSessionName && (
        <button
          className={`session-header-btn ${showTerminal ? 'terminal-active' : ''}`}
          onClick={() => setShowTerminal(!showTerminal)}
          title={showTerminal ? 'Show conversation' : 'Show terminal output'}
        >
          Terminal
        </button>
      )}
    </>
  );

  // Gear icon — opens SettingsModal
  const gearButton = (
    <button
      className="session-header-gear"
      onClick={() => setShowSettings(true)}
      title="Session settings"
      aria-label="Open session settings"
    >
      {/* Unicode gear glyph */}
      {'⚙'}
    </button>
  );

  // Combined for desktop header
  const actionButtons = (
    <div className="session-header-actions">
      {transientButtons}
      {viewButtons}
      {serverId && (
        <DispatchOpener
          runningCount={runningCount}
          totalAgents={totalAgents}
          open={!dispatchCollapsed}
          onToggle={() => setDispatchCollapsed(prev => !prev)}
        />
      )}
      {gearButton}
    </div>
  );

  // Mobile: a compact top-header row holds, in order:
  //   Back · needs-you · Codex · profile · Terminal · Plan · Bookmarks · ⚙(Settings)
  // and the status row below it ends with [model chip] [mode chip] [Tools ▾].
  // Terminal/Plan/Bookmarks render
  // only under their existing conditions. The "Tools" control reuses the
  // HeaderOverflowMenu as a labeled dropdown holding the lower-frequency
  // navigation actions (Files, Search, Skills, Review) so the row never
  // overflows and the gear always stays visible. Each item invokes the exact
  // same handler/state setter as its original header button.
  const mobilePlanButton = latestPlanFile ? (
    <button
      className="session-header-btn plan-btn"
      onClick={() => handleViewFile(latestPlanFile)}
      title={`View plan: ${latestPlanFile}`}
    >
      Plan
    </button>
  ) : latestInlinePlan ? (
    <button
      className="session-header-btn plan-btn"
      onClick={() => setArtifactContent({ content: latestInlinePlan, title: 'Plan' })}
      title="View plan"
    >
      Plan
    </button>
  ) : null;

  const mobileBookmarksButton = currentBookmarks.length > 0 ? (
    <button
      className={`session-header-btn ${showBookmarks ? 'terminal-active' : ''}`}
      onClick={() => setShowBookmarks(!showBookmarks)}
      title="View bookmarks"
    >
      Bookmarks ({currentBookmarks.length})
    </button>
  ) : null;

  // "Tools" dropdown items (mobile only). Review preserves its badge count.
  const mobileToolsItems: OverflowMenuItem[] = [
    { label: 'Files', onClick: () => setShowFileFinder(true) },
    { label: 'Search', onClick: () => setShowConversationSearch(true) },
    { label: 'Skills', onClick: () => setShowSkillBrowser(true) },
    ...(reviewSummary && reviewSummary.totalFiles > 0
      ? [{ label: 'Review', badge: reviewSummary.unreviewedFiles || undefined, onClick: () => setShowCodeReviewModal(true) }]
      : []),
    // Only for sessions on the Herald hub (and a hub new enough to babysit).
    ...(babysit.available
      ? [{
          label: babysit.active ? 'Babysitting' : 'Babysit',
          badge: babysit.active && babysit.babysit?.answersUsed ? babysit.babysit.answersUsed : undefined,
          active: babysit.active,
          onClick: openBabysitDialog,
        }]
      : []),
  ];

  // Mobile top-row action cluster (right of Back). Single compact row that must
  // never overflow off-screen; the gear stays pinned visible at the end. The
  // Tools dropdown and the model / mode chips live in the status row below
  // (.session-subbar-mobile) so every control here keeps a full touch target.
  const mobileActionButtons = (
    <div className="session-header-actions">
      {transientButtons}
      {mobilePlanButton}
      {mobileBookmarksButton}
      {gearButton}
    </div>
  );

  const modelChip = (
    <ModelChip serverId={serverId} sessionId={tmuxSessionName || sessionId} model={model} auth={auth} />
  );
  const modeChip = (
    <PermissionModeChip serverId={serverId} sessionId={tmuxSessionName || sessionId} mode={permissionMode} compact={mobile} />
  );

  // Activity row: WaitingIndicator + WorkGroupBar (null when neither shows).
  const statusBars = (() => {
    // Background agents only: the dispatch bar / header chip already says "N running"
    // (and opens the panel), so don't repeat it in the status bar.
    const agentsOnlyBackground = !!status?.backgroundWork &&
      status.backgroundWork.agents > 0 && status.backgroundWork.shells === 0 &&
      !status.isWaitingForInput && !status.feedbackPrompt && totalAgents > 0;
    const hasWaiting = !!status && !agentsOnlyBackground && (
      !!status.feedbackPrompt ||
      status.isWaitingForInput ||
      !!status.currentActivity
    );
    const hasWorkGroup = !!workGroup && (
      workGroup.status === 'active' ||
      workGroup.status === 'merging' ||
      workGroup.status === 'completed' ||
      workGroup.status === 'failed'
    );

    const waitingCell = hasWaiting ? (
      <div className="session-bars-cell">
        <WaitingIndicator
          status={status}
          serverId={serverId}
          sessionId={sessionId}
          tmuxSessionName={tmuxSessionName}
          highlights={highlights}
          turn={turn}
          runningAgents={runningCount}
          projectPath={projectPath}
          canCancel={!!(status?.isRunning && !status?.isWaitingForInput && tmuxSessionName)}
          onCancel={handleCancel}
        />
      </div>
    ) : null;

    const workGroupCell = (hasWorkGroup && workGroup) ? (
      <div className="session-bars-cell">
        <WorkGroupBar
          group={workGroup}
          onClick={() => setShowWorkGroupPanel(true)}
        />
      </div>
    ) : null;

    // Activity row: only when there's an active status or work group to show.
    // Desktop renders it above the messages; mobile inside .session-subbar-mobile,
    // next to the model / mode chips and the Tools dropdown.
    if (!hasWaiting && !hasWorkGroup) return null;
    return (
      <div className="session-bars-row">
        {waitingCell}
        {workGroupCell}
      </div>
    );
  })();

  return (
    <ReviewProvider
      serverId={serverId}
      sessionId={sessionId}
      sessionName={tmuxSessionName ?? null}
      sendToSession={handleReviewComment}
      onViewFile={handleViewFile}
      apiRef={reviewApi}
      onDrawerChange={setShowCodeReviewModalState}
    >
    <div className="session-view" style={style}>
      {/* Top header: back arrow on mobile, full header on desktop */}
      <div
        className={`session-header ${mobile ? 'session-header-mobile' : ''}`}
        onTouchStart={mobile && onHeaderSwipe ? (e) => {
          const t = e.touches[0];
          // The action cluster scrolls sideways when it overflows: leave that drag to it.
          const actions = (e.target as Element).closest?.('.session-header-actions');
          const scrollsSideways = !!actions && actions.scrollWidth > actions.clientWidth;
          swipeStartRef.current = e.touches.length === 1 && t && !scrollsSideways
            ? { x: t.clientX, y: t.clientY, t: Date.now() }
            : null;
        } : undefined}
        onTouchEnd={mobile && onHeaderSwipe ? (e) => {
          const start = swipeStartRef.current;
          swipeStartRef.current = null;
          const t = e.changedTouches[0];
          if (!start || !t) return;
          if (horizontalSwipe(start, { x: t.clientX, y: t.clientY, t: Date.now() })) onHeaderSwipe();
        } : undefined}
      >
        {onToggleSidebar && (
          mobile ? (
            <button
              className="mobile-back-btn"
              onClick={onToggleSidebar}
              title="Back"
              aria-label="Back"
            >
              <span className="back-arrow" aria-hidden="true">{'\u2190'}</span>
              <span className="mobile-back-label">Back</span>
            </button>
          ) : (
            <button
              className="mobile-menu-btn"
              onClick={onToggleSidebar}
              title="Toggle sidebar"
              aria-label="Toggle sidebar"
            >
              {'\u2630'}
            </button>
          )
        )}
        {headerChip}
        {/* Both desktop and mobile render the full action cluster inline in
            this single top header row. Mobile uses a compact variant where the
            lower-frequency actions collapse into the "Tools" dropdown. */}
        {agent === 'codex' && (
          <span className="session-agent-label session-header-agent" title="OpenAI Codex CLI session">
            Codex
          </span>
        )}
        <ProfileBadge label={profileLabel} className="session-header-agent" />
        <ApiKeyBadge auth={auth} className="session-header-agent" />
        {!mobile && modelChip}
        {!mobile && modeChip}
        {mobile ? mobileActionButtons : actionButtons}
      </div>

      <ChangeStrip />

      {/* Mobile: the status line shares its row with the model / mode chips and the
          Tools dropdown, which no longer fit in the top row on a phone. */}
      {mobile && (
        <div className="session-subbar-mobile">
          <div className="session-subbar-status">
            {!showTerminal && !showWorkGroupPanel && statusBars}
          </div>
          <div className="session-subbar-controls">
            {modelChip}
            {modeChip}
            <HeaderOverflowMenu items={mobileToolsItems} label="Tools" />
          </div>
        </div>
      )}

      {showTerminal && tmuxSessionName && serverId && (
        <TerminalPanel
          serverId={serverId}
          tmuxSessionName={tmuxSessionName}
          fastPoll
          onClose={() => setShowTerminal(false)}
        />
      )}

      {showWorkGroupPanel && workGroup && onViewWorker && onSendWorkerInput && onMergeGroup && onCancelGroup && onRetryWorker && (
        <WorkGroupPanel
          group={workGroup}
          onBack={() => setShowWorkGroupPanel(false)}
          onViewWorker={(workerSessionId) => {
            setShowWorkGroupPanel(false);
            onViewWorker(workerSessionId);
          }}
          onSendWorkerInput={onSendWorkerInput}
          onMerge={onMergeGroup}
          onCancel={onCancelGroup}
          onRetryWorker={onRetryWorker}
          onDismiss={onDismissGroup}
          merging={merging}
        />
      )}

      <div className="session-conversation" onClick={handleConversationClick} style={{ display: showTerminal || showWorkGroupPanel ? 'none' : undefined }}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
            {!mobile && statusBars}

            {serverId && sessionId && <BabysitBar serverId={serverId} sessionId={sessionId} onEdit={openBabysitDialog} />}

            <TaskList tasks={tasks} loading={tasksLoading} />


            {tasksError && (
              <FetchErrorBanner message={`Tasks: ${tasksError}`} onRetry={refreshTasks} />
            )}
            {agentsError && (
              <FetchErrorBanner message={`Agents: ${agentsError}`} />
            )}
            {sendError && (
              <FetchErrorBanner message={sendError} onDismiss={clearSendError} />
            )}
            {choiceNotice && (
              <FetchErrorBanner message={choiceNotice} onDismiss={clearChoiceNotice} />
            )}
            {imageSendError && (
              <FetchErrorBanner message={imageSendError} onDismiss={() => setImageSendError(null)} />
            )}

            {showSearch && (
              <SearchBar
                onSearch={(term) => { setSearchTerm(term || null); setCurrentMatchIndex(0); }}
                matchCount={searchMatches.length}
                currentMatch={currentMatchIndex}
                onNext={handleSearchNext}
                onPrev={handleSearchPrev}
                onClose={handleCloseSearch}
              />
            )}

            {showBookmarks && (
              <BookmarkList
                bookmarks={currentBookmarks}
                onNavigate={(messageId) => {
                  const el = document.querySelector(`[data-highlight-id="${messageId}"]`);
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}
                onRemove={removeBookmark}
                onClose={() => setShowBookmarks(false)}
              />
            )}

            {declinedPrompt === sessionId && highlights.length === 0 && (
              <div className="trust-card trust-card-declined" role="status">
                <div className="trust-card-result">
                  You answered No, so the agent exited without opening this folder. Nothing was saved.
                  Close this session, or start the agent again to be asked again.
                </div>
              </div>
            )}

            <ComponentErrorBoundary name="MessageList">
              <MessageList
                key={sessionId}
                highlights={highlights}
                loading={loading}
                loadingMore={loadingMore}
                hasMore={hasMore}
                onLoadMore={loadMore}
                onSelectOption={handleSelectOption}
                onSelectChoice={handleSelectChoice}
                onCancelMessage={handleCancelMessage}
                onViewFile={handleViewFile}
                onViewArtifact={handleViewArtifact}
                searchTerm={searchTerm}
                currentMatchId={searchMatches.length > 0 ? searchMatches[currentMatchIndex]?.id : null}
                scrollToBottom={!showTerminal}
                planFilePath={latestPlanFile}
                hideTools={hideTools}
                isBookmarked={isBookmarked}
                onToggleBookmark={handleToggleBookmark}
                serverId={serverId}
                sessionId={sessionId}
              />
            </ComponentErrorBoundary>

            <FileTabBar
              files={openFiles.map(f => f.path)}
              activeFile={viewingFile}
              onSelectFile={setViewingFile}
              onCloseFile={handleCloseFileTab}
              onCloseAll={handleCloseAllFileTabs}
            />
          </div>

      </div>

      {showDispatchPanel && !mobile && (
        <div className="dispatch-divider" onMouseDown={dispatchDrag.onMouseDown} />
      )}

      {serverId && totalAgents > 0 && (
        <ComponentErrorBoundary name="DispatchPanel">
          <DispatchPanel
            serverId={serverId}
            agents={agents}
            runningCount={runningCount}
            totalAgents={totalAgents}
            height={dispatchDrag.value}
            collapsed={dispatchCollapsed}
            onCollapse={() => setDispatchCollapsed(prev => !prev)}
            doneBarDismissed={doneBarDismissed}
            onDismissDoneBar={() => setDoneBarDismissedAt(prev => ({ ...prev, [doneBarKey]: totalAgents }))}
          />
        </ComponentErrorBoundary>
      )}

      {runAnyway && !showTerminal && <RunAnywayBanner notice={runAnyway} />}

      {/* The conversation, with this banner in it, is hidden behind the terminal. */}
      {showTerminal && sendError && <FetchErrorBanner message={sendError} onDismiss={clearSendError} />}

      <InputBar
        ref={inputBarRef}
        onSend={handleSend}
        onSendWithImages={handleSendWithAttachments}
        disabled={false}
        offline={!connected}
        skills={skills}
        terminalMode={showTerminal}
        onTerminalSend={sendTerminalText}
        onTerminalKey={sendTerminalKey}
      />

      {/* Modals */}
      {viewingFile && serverId && (
        <Suspense fallback={null}>
          <FileViewerModal
            serverId={serverId}
            filePath={viewingFile}
            onClose={() => setViewingFile(null)}
          />
        </Suspense>
      )}

      {artifactContent && (
        <ArtifactViewerModal
          content={artifactContent.content}
          title={artifactContent.title}
          onClose={() => setArtifactContent(null)}
          onFileClick={handleViewFile}
        />
      )}

      <ReviewShell />

      {showConversationSearch && serverId && (
        <ConversationSearch serverId={serverId} onClose={() => setShowConversationSearch(false)} />
      )}

      {showFileFinder && serverId && (
        <FileFinder
          serverId={serverId}
          sessionId={sessionId || undefined}
          onSelectFile={handleViewFile}
          onClose={() => setShowFileFinder(false)}
        />
      )}

      {showSkillBrowser && serverId && (
        <SkillBrowser
          serverId={serverId}
          sessionId={sessionId || undefined}
          projectPath={projectPath}
          onClose={() => setShowSkillBrowser(false)}
        />
      )}

      {showScrollDebugPanel && (
        <ScrollDebugPanel
          sessionId={sessionId}
          onClose={() => setShowScrollDebugPanel(false)}
        />
      )}

      {showBabysitDialog && serverId && sessionId && (
        <BabysitBriefDialog
          key={`${serverId}:${sessionId}`}
          serverId={serverId}
          sessionId={sessionId}
          sessionName={tmuxSessionName}
          onClose={closeBabysitDialog}
        />
      )}

      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        notifyEnabled={sessionId ? !sessionMute.isMuted(sessionId) : false}
        onToggleNotify={() => { if (sessionId) sessionMute.toggleMute(sessionId); }}
        bellMode={sessionId ? sessionMute.bellFor(sessionId).mode : undefined}
        bellArmed={sessionId ? isBellArmed(sessionMute.bellFor(sessionId)) : false}
        onSetBell={sessionId ? (mode) => { void sessionMute.setBell(sessionId, mode); } : undefined}
        bypassEnabled={bypass.enabled}
        bypassLoading={bypass.loading}
        onToggleBypass={bypass.toggle}
        bypassReadOnly={bypass.readOnly}
        bypassNote={bypass.note}
        hideTools={hideTools}
        onToggleHideTools={() => setHideTools(!hideTools)}
      />
    </div>
    </ReviewProvider>
  );
}
