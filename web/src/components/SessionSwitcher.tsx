import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionSummary } from '../types';
import { STATUS_DOT_CLASS } from './SessionSidebar';
import { focusTrapActive } from '../utils/focusTrap';
import { markKeyMatched } from '../utils/keyCheck';
import {
  reduceSwitcher,
  SWITCHER_IDLE,
  SWITCHER_REVEAL_MS,
  type SwitcherEvent,
  type SwitcherState,
} from '../utils/switcherKeys';
import { useBackLayer } from '../hooks/useBackLayer';

/** One row of the MRU switcher (current session first). */
export interface SwitcherItem {
  serverId: string;
  sessionId: string;
  name: string;
  serverName: string;
  status: SessionSummary['status'];
  connected: boolean;
}

interface ListProps {
  items: SwitcherItem[];
  /** Highlighted row (keyboard), or -1. */
  index: number;
  onPick: (index: number) => void;
}

function SwitcherList({ items, index, onPick }: ListProps) {
  return (
    <ul className="session-switcher-list" role="listbox">
      {items.map((item, i) => (
        <li
          key={`${item.serverId}:${item.sessionId}`}
          role="option"
          aria-selected={i === index}
          className={`session-switcher-row${i === index ? ' selected' : ''}${i === 0 ? ' current' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(i)}
        >
          <span className={`status-dot ${item.connected ? STATUS_DOT_CLASS[item.status] : 'status-dot-gray'}`} />
          <span className="session-switcher-name">{item.name}</span>
          <span className="session-switcher-server">{i === 0 ? 'current' : item.serverName}</span>
        </li>
      ))}
    </ul>
  );
}

interface SessionSwitcherProps {
  items: SwitcherItem[];
  onSwitch: (item: SwitcherItem) => void;
}

/**
 * Keyboard MRU switcher: Ctrl/Cmd+Tab or Alt+` (hold and cycle, release to
 * switch, quick tap toggles to the previous session). Key logic lives in
 * utils/switcherKeys.ts; this wires it to window events and draws the list.
 * Capture phase, so it works while the input bar has focus.
 */
export function SessionSwitcher({ items, onSwitch }: SessionSwitcherProps) {
  const [state, setState] = useState<SwitcherState>(SWITCHER_IDLE);
  const stateRef = useRef<SwitcherState>(SWITCHER_IDLE);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // The list is frozen while the switcher is active (summaries may reorder it).
  const [snapshot, setSnapshot] = useState<SwitcherItem[]>([]);
  const snapshotRef = useRef<SwitcherItem[]>([]);
  const onSwitchRef = useRef(onSwitch);
  onSwitchRef.current = onSwitch;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dispatch = useCallback((event: SwitcherEvent, e?: KeyboardEvent): void => {
    const prev = stateRef.current;
    if (prev.phase === 'idle' && event.type === 'keydown' && focusTrapActive()) return;
    if (prev.phase === 'idle' && event.type === 'keydown') {
      snapshotRef.current = itemsRef.current;
    }
    const r = reduceSwitcher(prev, event, snapshotRef.current.length);
    if (r.handled && e) {
      e.preventDefault();
      e.stopPropagation();
      markKeyMatched(e, 'Session switcher');
    }
    if (r.startTimer) {
      setSnapshot(snapshotRef.current);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        dispatch({ type: 'timer' });
      }, SWITCHER_REVEAL_MS);
    }
    if (r.state.phase === 'idle' && timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    stateRef.current = r.state;
    if (r.state !== prev) setState(r.state);
    if (r.commit !== null) {
      const item = snapshotRef.current[r.commit];
      if (item) onSwitchRef.current(item);
    }
  }, []);

  useEffect(() => {
    const down = (e: KeyboardEvent) => dispatch({ type: 'keydown', e }, e);
    const up = (e: KeyboardEvent) => dispatch({ type: 'keyup', e }, e);
    const blur = () => dispatch({ type: 'blur' });
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', blur);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [dispatch]);

  useBackLayer(state.phase === 'open', () => dispatch({ type: 'blur' }));

  if (state.phase !== 'open') return null;
  return (
    <div className="session-switcher-backdrop" onClick={() => dispatch({ type: 'blur' })}>
      <div className="session-switcher" onClick={(e) => e.stopPropagation()}>
        <div className="session-switcher-title">Recent sessions</div>
        <SwitcherList items={snapshot} index={state.index} onPick={(i) => dispatch({ type: 'pick', index: i })} />
        <div className="session-switcher-hint">Tab / Shift+Tab to move, release to switch, Esc to cancel</div>
      </div>
    </div>
  );
}

interface RecentSessionsSheetProps {
  items: SwitcherItem[];
  onPick: (item: SwitcherItem) => void;
  onClose: () => void;
}

/** Mobile: the same MRU list as a bottom sheet. */
export function RecentSessionsSheet({ items, onPick, onClose }: RecentSessionsSheetProps) {
  useBackLayer(true, onClose);
  return (
    <div className="session-switcher-sheet-backdrop" onClick={onClose}>
      <div className="session-switcher-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="session-switcher-sheet-handle" />
        <div className="session-switcher-title">Recent sessions</div>
        {items.length <= 1 ? (
          <div className="session-switcher-empty">No other sessions yet</div>
        ) : (
          <SwitcherList
            items={items}
            index={-1}
            onPick={(i) => {
              if (i === 0) onClose();
              else onPick(items[i]);
            }}
          />
        )}
      </div>
    </div>
  );
}
