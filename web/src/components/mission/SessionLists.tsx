/** Active and Others as they appear on the phone overview and in the switch sheet. */
import { useMemo, useState } from 'react';
import type { ActiveSessions, SessionEntry } from '../../hooks/useActiveSessions';
import { syncToStore } from '../../services/persistentStorage';
import { OTHERS_OPEN_KEY } from '../../services/storageKeys';
import { groupByProject } from '../../utils/projectGroups';
import { sessionTitle } from '../../utils/threadTree';
import { QuietRow } from './QuietRow';
import { useSessionActions } from './SessionActions';
import { SessionTile } from './SessionTile';

export interface SessionListsProps {
  list: ActiveSessions;
  /** serverId -> display name (labels show only when the sessions are on 2+ servers). */
  serverNames: ReadonlyMap<string, string>;
  /** Servers we cannot reach: what we show of them is old. */
  offline?: ReadonlySet<string>;
  /** missionKey of the session on screen (switch sheet). */
  currentKey?: string | null;
  compact?: boolean;
  highlight?: string | null;
  onOpen: (serverId: string, sessionId: string, pending: boolean) => void;
}

function useMeta({ list, serverNames, offline }: SessionListsProps) {
  const titles = useMemo(
    () => new Map([...list.active, ...list.others].map((e) => [`${e.serverId}:${e.session.id}`, sessionTitle(e.session)])),
    [list],
  );
  const manyServers = useMemo(() => new Set([...list.active, ...list.others].map((e) => e.serverId)).size > 1, [list]);
  return ({ serverId, session }: SessionEntry): string | undefined => {
    const parent = session.thread?.parentId && titles.get(`${serverId}:${session.thread.parentId}`);
    const agents = session.subagentRunning ?? 0;
    return [
      manyServers && serverNames.get(serverId),
      offline?.has(serverId) && 'offline',
      parent && `from ${parent}`,
      session.thread?.pending && 'starting',
      agents > 0 && !session.backgroundWork && `${agents} agent${agents === 1 ? '' : 's'}`,
    ].filter(Boolean).join(' \u00b7 ') || undefined;
  };
}

export function ActiveList(props: SessionListsProps) {
  const { list, currentKey, compact, highlight, onOpen } = props;
  const { openMenu, bellOf } = useSessionActions();
  const metaOf = useMeta(props);
  if (list.active.length === 0) {
    return <div className="mission-empty">Nothing active right now. Sessions you use show up here.</div>;
  }
  return (
    <div className="mission-tiles" role="group" aria-label="Active sessions">
      {list.active.map((e) => (
        <SessionTile
          key={e.key}
          serverId={e.serverId}
          session={e.session}
          meta={metaOf(e)}
          unseen={e.unseen}
          state={e.state}
          pinned={e.pinned}
          bell={bellOf(e.serverId, e.session.id)}
          now={list.now}
          highlighted={highlight === e.key}
          current={currentKey === e.key}
          compact={compact}
          onOpen={onOpen}
          onMenu={(at) => openMenu(e, at)}
        />
      ))}
    </div>
  );
}

function loadOpen(): boolean {
  try {
    return localStorage.getItem(OTHERS_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function saveOpen(open: boolean): void {
  const value = open ? '1' : '0';
  try {
    localStorage.setItem(OTHERS_OPEN_KEY, value);
    syncToStore(OTHERS_OPEN_KEY, value);
  } catch {
    // blocked storage: the choice holds until the list is opened again
  }
}

export function OthersSection(props: SessionListsProps) {
  const { list, serverNames, currentKey, onOpen } = props;
  const { openMenu, bellOf } = useSessionActions();
  const metaOf = useMeta(props);
  const [open, setOpen] = useState(loadOpen);
  const [query, setQuery] = useState('');
  const words = open ? query.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
  const matches = (e: SessionEntry) => {
    const text = [sessionTitle(e.session), e.session.friendlyName, e.session.name, e.session.projectPath, serverNames.get(e.serverId)]
      .join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  };
  const groups = useMemo(
    () => groupByProject(list.others.map((e) => ({ entry: e, serverId: e.serverId, projectPath: e.session.projectPath || e.session.name }))),
    [list.others],
  );
  if (list.others.length === 0) return null;

  const row = (e: SessionEntry) => (
    <QuietRow
      key={e.key}
      entry={e}
      meta={metaOf(e)}
      bell={bellOf(e.serverId, e.session.id)}
      now={list.now}
      current={currentKey === e.key}
      onOpen={onOpen}
      onMenu={openMenu}
    />
  );
  const shown = groups
    .map((g) => ({ name: g.name, items: g.items.map((i) => i.entry).filter(matches) }))
    .filter((g) => g.items.length > 0);
  const inActive = words.length > 0 ? list.active.filter(matches) : [];
  const fresh = list.others.filter((e) => e.unseen).length;
  // The session on screen is never hidden in the fold.
  const current = list.others.find((e) => e.key === currentKey);

  return (
    <section className="mission-others" aria-label="Other sessions">
      <button
        type="button"
        className="mission-fold"
        aria-expanded={open}
        onClick={() => {
          saveOpen(!open);
          setOpen(!open);
          setQuery('');
        }}
      >
        <span className={`mission-fold__arrow${open ? ' mission-fold__arrow--open' : ''}`} aria-hidden="true" />
        <span className="mission-fold__label">Others ({list.others.length})</span>
        {fresh > 0 && <span className="mission-fold__note">{fresh} new</span>}
      </button>
      {!open && current && row(current)}
      {open && (
        <>
          <div className="mission-search">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape' || !query) return;
                e.stopPropagation();
                setQuery('');
              }}
              placeholder="Search"
              aria-label="Search other sessions"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="search"
            />
          </div>
          {shown.map((g, i) => (
            <div key={g.name === null ? '' : `${g.name}:${i}`} role="group" aria-label={g.name ?? 'Single sessions'}>
              {g.name !== null && (
                <div className="mission-group">
                  <span className="mission-group__name">{g.name}</span>
                  <span>{g.items.length}</span>
                </div>
              )}
              {g.items.map(row)}
            </div>
          ))}
          <div className="mission-search-note" role="status">
            {words.length > 0 && shown.length === 0 && 'No match in Others. '}
            {inActive.length > 0 && `In Active: ${inActive.map((e) => sessionTitle(e.session)).join(', ')}`}
          </div>
        </>
      )}
    </section>
  );
}
