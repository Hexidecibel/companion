import type { ContextMenuEntry } from './ContextMenu';
import { bellIndicator, isBellArmed, type SessionBell, type SessionBellMode } from '../hooks/useSessionBell';

const TITLES = {
  on: 'Bell on: pushes whenever this session needs you',
  armed: 'Bell auto (armed): pushes while you are active in this session',
  off: 'Bell off: no notifications for this session',
} as const;

/** Small row icon for a session bell; renders nothing for an idle auto bell. */
export function SessionBellIcon({ bell, now }: { bell: SessionBell; now?: number }) {
  const kind = bellIndicator(bell, now);
  if (!kind) return null;
  return (
    <span className={`session-bell-icon session-bell-${kind}`} title={TITLES[kind]} aria-label={TITLES[kind]}>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" fill={kind === 'on' ? 'currentColor' : 'none'} />
        <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        {kind === 'off' && <line x1="3" y1="3" x2="21" y2="21" />}
      </svg>
    </span>
  );
}

const MODE_LABELS: Record<SessionBellMode, string> = {
  auto: 'Bell: Auto',
  on: 'Bell: On',
  off: 'Bell: Off',
};

/** Context-menu entries to pick a session's bell (the current mode is shown disabled). */
export function bellMenuItems(bell: SessionBell, onSet: (mode: SessionBellMode) => void): ContextMenuEntry[] {
  return (['auto', 'on', 'off'] as const).map((mode) => {
    const current = bell.mode === mode;
    const suffix = current ? (mode === 'auto' && isBellArmed(bell) ? ' (current, armed)' : ' (current)') : '';
    return { label: MODE_LABELS[mode] + suffix, disabled: current, onClick: () => onSet(mode) };
  });
}
