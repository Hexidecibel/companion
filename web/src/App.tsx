import { useState, useEffect, useCallback, useMemo, lazy, Suspense } from 'react';
import { ConnectionProvider } from './context/ConnectionContext';
import { ThemeProvider } from './context/ThemeContext';
import { HeraldProvider } from './context/HeraldContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StatusPage } from './components/StatusPage';
import { Dashboard } from './components/Dashboard';
import { UpdateBanner } from './components/UpdateBanner';
import { AndroidUpdateBanner } from './components/AndroidUpdateBanner';
import { IosTestflightBanner } from './components/IosTestflightBanner';
import { CommandPalette, CommandAction } from './components/CommandPalette';
import { PairingHost } from './components/PairingHost';
import { SetupHost } from './components/setup/SetupHost';
import { ThemeStudioHost } from './components/themes/ThemeStudioHost';
import { BackExitHint } from './components/BackExitHint';
import { useBackLayer } from './hooks/useBackLayer';
import { BACK_LEVEL, isNativeBackActive } from './services/backStack';
import { eventBus } from './utils/eventBus';
import { primaryModifier } from './utils/shortcutMatch';

const SettingsScreen = lazy(() => import('./components/SettingsScreen').then(m => ({ default: m.SettingsScreen })));
const ConciergeView = lazy(() => import('./components/ConciergeView').then(m => ({ default: m.ConciergeView })));

type Screen =
  | { name: 'dashboard' }
  | { name: 'status' }
  | { name: 'settings' }
  | { name: 'concierge'; serverId: string; sessionId: string };

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'dashboard' });
  const [showCommandPalette, setShowCommandPalette] = useState(false);

  const isDashboard = screen.name === 'dashboard';
  // Android app back button (backStack.ts); everywhere else the popstate handler below.
  useBackLayer(!isDashboard, () => setScreen({ name: 'dashboard' }), BACK_LEVEL.screen);

  // Prevent browser default file-drop behavior (navigating to the file)
  // so that only the InputBar drop zone handles file drops
  useEffect(() => {
    const preventDrop = (e: DragEvent) => { e.preventDefault(); };
    document.addEventListener('dragover', preventDrop);
    document.addEventListener('drop', preventDrop);
    return () => {
      document.removeEventListener('dragover', preventDrop);
      document.removeEventListener('drop', preventDrop);
    };
  }, []);

  // Cmd+Alt+K / Ctrl+Alt+K to open command palette
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Ctrl or Cmd on every platform; match the physical key (Option changes e.key on a Mac).
      if (primaryModifier(e) && e.altKey && (e.code === 'KeyK' || e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Ensure there's always a base history entry so back gesture doesn't exit the app.
  // Include both 'screen' and 'base' keys so both App and Dashboard popstate handlers
  // recognize this as the floor entry.
  useEffect(() => {
    if (!history.state?.screen) {
      history.replaceState({ screen: 'dashboard', base: true }, '');
    }
  }, []);

  // Navigate with history.pushState for Android back gesture support
  const navigateTo = useCallback((name: Screen['name']) => {
    if (name !== 'dashboard') {
      history.pushState({ screen: name }, '');
    }
    setScreen({ name } as Screen);
  }, []);

  // Handle browser back (Android back gesture triggers popstate via WebView goBack)
  useEffect(() => {
    const handler = (_e: PopStateEvent) => {
      if (isNativeBackActive()) return;
      // Dashboard has its own popstate handler — don't double-handle
      if (screen.name === 'dashboard') return;

      // If an overlay/modal is open in the current screen, close it first
      if (document.body.dataset.overlay === 'true') {
        eventBus.emit('close-overlay');
        // Re-push the current screen's history entry so next back still works
        history.pushState({ screen: screen.name }, '');
        return;
      }
      // No overlay — go back to dashboard
      setScreen({ name: 'dashboard' });
    };
    window.addEventListener('popstate', handler);
    return () => window.removeEventListener('popstate', handler);
  }, [screen.name]);

  // Listen for open-concierge events (emitted after concierge_open resolves)
  useEffect(() => {
    return eventBus.on('open-concierge', ({ serverId, sessionId }) => {
      history.pushState({ screen: 'concierge' }, '');
      setScreen({ name: 'concierge', serverId, sessionId });
    });
  }, []);

  useEffect(() => eventBus.on('go-dashboard', () => setScreen({ name: 'dashboard' })), []);

  const focusInput = useCallback(() => {
    const textarea = document.querySelector('.input-bar-textarea') as HTMLTextAreaElement | null;
    textarea?.focus();
  }, []);

  const actions: CommandAction[] = useMemo(() => [
    {
      id: 'go-dashboard',
      label: 'Go to Dashboard',
      icon: '\u2302',
      execute: () => navigateTo('dashboard'),
    },
    {
      id: 'add-server',
      label: 'Add Server',
      icon: '+',
      execute: () => {
        navigateTo('dashboard');
        eventBus.emit('open-add-server');
      },
    },
    {
      id: 'go-settings',
      label: 'Go to Settings',
      icon: '\u2731',
      execute: () => navigateTo('settings'),
    },
    {
      id: 'themes',
      label: 'Themes',
      icon: '\u25D0',
      execute: () => eventBus.emit('open-themes', {}),
    },
    {
      id: 'notifications',
      label: 'Notification Settings',
      icon: '\u{1F514}',
      execute: () => {
        navigateTo('dashboard');
        eventBus.emit('open-notification-settings');
      },
    },
    {
      id: 'new-project',
      label: 'New Project',
      icon: 'P',
      execute: () => {
        navigateTo('dashboard');
        eventBus.emit('open-new-project');
      },
    },
    {
      id: 'toggle-herald',
      label: 'Toggle Herald',
      icon: 'H',
      shortcut: 'Ctrl+J',
      execute: () => {
        navigateTo('dashboard');
        eventBus.emit('toggle-herald');
      },
    },
    {
      id: 'focus-input',
      label: 'Focus Input',
      icon: '/',
      shortcut: '/',
      execute: focusInput,
    },
  ], [navigateTo, focusInput]);

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ConnectionProvider>
          <HeraldProvider>
          <div id="app" className={isDashboard ? 'app-dashboard' : ''}>
            {screen.name === 'dashboard' && (
              <Dashboard
                onSettings={() => navigateTo('settings')}
              />
            )}
            {screen.name === 'status' && (
              <StatusPage />
            )}
            {screen.name === 'settings' && (
              <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', color: 'var(--panel-text-2)' }}>Loading...</div>}>
                <SettingsScreen
                  onBack={() => setScreen({ name: 'dashboard' })}
                />
              </Suspense>
            )}
            {screen.name === 'concierge' && (
              <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', color: 'var(--panel-text-2)' }}>Loading...</div>}>
                <ConciergeView
                  serverId={screen.serverId}
                  sessionId={screen.sessionId}
                  onBack={() => setScreen({ name: 'dashboard' })}
                />
              </Suspense>
            )}

            <UpdateBanner />
            <AndroidUpdateBanner />
            <IosTestflightBanner />
            <PairingHost />
            <SetupHost />
            <ThemeStudioHost />
            <BackExitHint />

            {showCommandPalette && (
              <CommandPalette
                actions={actions}
                onClose={() => setShowCommandPalette(false)}
              />
            )}
          </div>
          </HeraldProvider>
        </ConnectionProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
