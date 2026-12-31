import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ServerSummary } from '../../types';
import type { ActiveSessions } from '../../hooks/useActiveSessions';
import { waitingSessions } from '../../services/nextWaiting';
import { missionKey } from '../../services/missionOrder';
import { ActiveList, OthersSection } from './SessionLists';
import { walkRows } from './useTileMenu';

interface MissionControlProps {
  summaries: Map<string, ServerSummary>;
  list: ActiveSessions;
  serverNames: ReadonlyMap<string, string>;
  offline?: ReadonlySet<string>;
  onOpenSession: (serverId: string, sessionId: string, pending: boolean) => void;
}

const HIGHLIGHT_MS = 1600;

/**
 * Phone overview: the Active sessions of every server as tiles (amber: needs
 * you, answer from the tile when the daemon reads the prompt; blue: working;
 * green: finished since last viewed), the rest folded into "Others". Which is
 * which: services/activeSessions.ts. Tiles keep their place; the "Needs you"
 * strip steps through the ones that need the user without reordering anything.
 */
export function MissionControl({ summaries, list, serverNames, offline, onOpenSession }: MissionControlProps) {
  const [highlight, setHighlight] = useState<string | null>(null);
  const stepRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!highlight) return;
    const t = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(t);
  }, [highlight]);

  // list: recount when a session is put away (waitingSessions reads that store).
  const waiting = useMemo(() => waitingSessions(summaries), [summaries, list]);

  const stepToWaiting = useCallback(() => {
    if (waiting.length === 0) return;
    const w = waiting[stepRef.current % waiting.length];
    stepRef.current = (stepRef.current + 1) % waiting.length;
    setHighlight(missionKey(w.serverId, w.sessionId));
    const el = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-session-key]') ?? [])]
      .find((r) => r.dataset.sessionKey === `${w.serverId}:${w.sessionId}`);
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [waiting]);

  return (
    <div className="mission-control" ref={listRef} onKeyDown={walkRows}>
      {waiting.length > 0 && (
        <button
          type="button"
          className="mission-needs-you"
          onClick={stepToWaiting}
          aria-label={`${waiting.length} need you: show the next one`}
        >
          <span className="mission-needs-you__count">{waiting.length}</span>
          <span className="mission-needs-you__label">need{waiting.length === 1 ? 's' : ''} you</span>
          <span className="mission-needs-you__names">{waiting.map((w) => w.name).join(', ')}</span>
        </button>
      )}
      <ActiveList list={list} serverNames={serverNames} offline={offline} highlight={highlight} onOpen={onOpenSession} />
      <OthersSection list={list} serverNames={serverNames} offline={offline} onOpen={onOpenSession} />
    </div>
  );
}
