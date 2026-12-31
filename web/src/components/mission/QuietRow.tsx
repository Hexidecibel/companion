import { useCallback } from 'react';
import type { SessionEntry } from '../../hooks/useActiveSessions';
import type { SessionBell } from '../../hooks/useSessionBell';
import { sessionTitle } from '../../utils/threadTree';
import { RowMarks } from './RowMarks';
import { formatAgo, STATE_LABEL, TONE } from './SessionTile';
import { useTileMenu, type MenuAt } from './useTileMenu';

export interface QuietRowProps {
  entry: SessionEntry;
  meta?: string;
  bell?: SessionBell;
  now: number;
  /** The session on screen (switch sheet). */
  current?: boolean;
  onOpen: (serverId: string, sessionId: string, pending: boolean) => void;
  onMenu: (entry: SessionEntry, at: MenuAt) => void;
}

/** One compact line for a session in "Others". */
export function QuietRow({ entry, meta, bell, now, current, onOpen, onMenu }: QuietRowProps) {
  const { serverId, session, state, unseen, pinned } = entry;
  const open = useCallback(() => onOpen(serverId, session.id, state === 'needs_you'), [onOpen, serverId, session.id, state]);
  const showMenu = useCallback((at: MenuAt) => onMenu(entry, at), [onMenu, entry]);
  const handlers = useTileMenu(open, showMenu);
  const name = sessionTitle(session);
  const label = session.inactive ? 'closed' : STATE_LABEL[state];
  return (
    <div
      className={`mission-quiet${session.inactive ? ' mission-quiet--inactive' : ''}${current ? ' mission-quiet--current' : ''}`}
      data-testid="mission-quiet"
      data-session-key={`${serverId}:${session.id}`}
      role="button"
      tabIndex={0}
      aria-label={`${name}, ${label}${unseen ? ', new activity' : ''}`}
      aria-current={current || undefined}
      {...handlers}
    >
      <span className={`mission-tile__dot mission-tile__dot--${TONE[state]}`} aria-hidden="true" />
      <span className="mission-quiet__name">{name}</span>
      {meta && <span className="mission-quiet__meta">{meta}</span>}
      <RowMarks
        name={name} pinned={pinned} bell={bell} current={current} unseen={unseen}
        time={session.lastActivity > 0 ? formatAgo(Math.max(0, now - session.lastActivity)) : ''} onMenu={showMenu}
      />
    </div>
  );
}
