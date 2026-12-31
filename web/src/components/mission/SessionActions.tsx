/**
 * The menu of a session on the phone (overview and switch sheet), its dialogs,
 * and the bells of all servers. One host for all rows, so a row that moves or
 * goes while the menu is open takes nothing down with it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ActiveSession } from '../../types';
import { useSessionBell, type SessionBell } from '../../hooks/useSessionBell';
import type { ActiveSessions, SessionEntry } from '../../hooks/useActiveSessions';
import { doneWith, setPinned } from '../../services/activeStore';
import { connectionManager } from '../../services/ConnectionManager';
import { unmarkDone } from '../../services/markedDone';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { RemoveSessionDialog } from '../RemoveSessionDialog';
import { RenameSessionDialog } from '../RenameSessionDialog';
import { bellMenuItems } from '../SessionBellIcon';
import type { MenuAt } from './useTileMenu';

interface SessionActions {
  openMenu: (entry: SessionEntry, at: MenuAt) => void;
  bellOf: (serverId: string, sessionId: string) => SessionBell | undefined;
}

const Context = createContext<SessionActions>({ openMenu: () => {}, bellOf: () => undefined });
export const useSessionActions = () => useContext(Context);

/** Pin, done, move: the same entries on the phone and in the desktop sidebar. */
export function activeMenuItems(list: ActiveSessions, entry: SessionEntry, visible = list.active.map((e) => e.key)): ContextMenuEntry[] {
  const { key, serverId, session } = entry;
  const at = visible.indexOf(key);
  const active = list.active.some((e) => e.key === key);
  return [
    entry.pinned
      ? { label: 'Unpin', onClick: () => setPinned(serverId, session.id, false) }
      : { label: 'Pin to Active', onClick: () => setPinned(serverId, session.id, true) },
    ...(active ? [
      // While it works it would come right back.
      { label: 'Done with this', onClick: () => doneWith(serverId, session), disabled: session.status === 'working' },
      { label: 'Move up', onClick: () => list.move(key, -1), disabled: at <= 0 },
      { label: 'Move down', onClick: () => list.move(key, 1), disabled: at < 0 || at === visible.length - 1 },
    ] : []),
    ...(entry.putAway ? [{ label: 'Back to Active', onClick: () => unmarkDone(serverId, session.id) }] : []),
  ];
}

type Bells = ReturnType<typeof useSessionBell>;

/** One per connected server: the bell hook works for one server at a time. */
function BellSource({ serverId, onBells }: { serverId: string; onBells: (serverId: string, bells: Bells | null) => void }) {
  const bells = useSessionBell(serverId);
  useEffect(() => { onBells(serverId, bells); }, [serverId, bells.bells, bells.setBell, onBells]);
  useEffect(() => () => onBells(serverId, null), [serverId, onBells]);
  return null;
}

interface ProviderProps {
  list: ActiveSessions;
  connectedServerIds: readonly string[];
  onOpen: (serverId: string, sessionId: string, pending: boolean) => void;
  onOpenInSplit?: (serverId: string, sessionId: string) => void;
  onCloseSplit?: () => void;
  secondarySession?: ActiveSession | null;
  children: ReactNode;
}

export function SessionActionsProvider({
  list, connectedServerIds, onOpen, onOpenInSplit, onCloseSplit, secondarySession, children,
}: ProviderProps) {
  const [menu, setMenu] = useState<{ key: string; at: MenuAt } | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'rename' | 'remove'; entry: SessionEntry } | null>(null);
  const [bells, setBells] = useState<ReadonlyMap<string, Bells>>(new Map());
  const onBells = useCallback((serverId: string, value: Bells | null) => {
    setBells((prev) => {
      const next = new Map(prev);
      if (value) next.set(serverId, value);
      else next.delete(serverId);
      return next;
    });
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);
  const actions = useMemo<SessionActions>(() => ({
    openMenu: (entry, at) => setMenu({ key: entry.key, at }),
    bellOf: (serverId, sessionId) => bells.get(serverId)?.bellFor(sessionId),
  }), [bells]);

  const target = menu && [...list.active, ...list.others].find((e) => e.key === menu.key);

  const items = (entry: SessionEntry): ContextMenuEntry[] => {
    const { serverId, session } = entry;
    const inSplit = secondarySession?.serverId === serverId && secondarySession.sessionId === session.id;
    const bell = bells.get(serverId);
    return [
      { label: 'Open', onClick: () => onOpen(serverId, session.id, entry.state === 'needs_you') },
      ...activeMenuItems(list, entry),
      null,
      ...(inSplit && onCloseSplit ? [{ label: 'Close Split', onClick: onCloseSplit }] : []),
      ...(!inSplit && onOpenInSplit ? [{ label: 'Open in Split', onClick: () => onOpenInSplit(serverId, session.id) }] : []),
      { label: 'Rename', onClick: () => setDialog({ kind: 'rename', entry }) },
      ...(bell ? bellMenuItems(bell.bellFor(session.id), (mode) => { void bell.setBell(session.id, mode); }) : []),
      null,
      ...(session.tmuxSessionName && !session.inactive ? [{
        label: 'Kill Session',
        danger: true,
        onClick: () => {
          connectionManager.getConnection(serverId)
            ?.sendRequest('kill_tmux_session', { sessionName: session.tmuxSessionName })
            .catch((err: unknown) => console.warn('[sessions] kill failed', err));
        },
      }] : []),
      { label: 'Remove Session', danger: true, onClick: () => setDialog({ kind: 'remove', entry }) },
    ];
  };

  return (
    <Context.Provider value={actions}>
      {children}
      {connectedServerIds.map((id) => <BellSource key={id} serverId={id} onBells={onBells} />)}
      {menu && target && (
        <ContextMenu items={items(target)} position={menu.at} focusFirst={menu.at.keyboard} onClose={closeMenu} />
      )}
      {dialog?.kind === 'remove' && (
        <RemoveSessionDialog serverId={dialog.entry.serverId} sessionId={dialog.entry.session.id} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'rename' && (
        <RenameSessionDialog
          serverId={dialog.entry.serverId}
          sessionId={dialog.entry.session.id}
          currentName={dialog.entry.session.friendlyName || ''}
          onClose={() => setDialog(null)}
        />
      )}
    </Context.Provider>
  );
}
