/** Session lists for tests: the real placing and menus around a list, as Dashboard wires them. */
import type { ReactNode } from 'react';
import { SessionActionsProvider } from '../components/mission/SessionActions';
import { useActiveSessions, type ActiveSessions } from '../hooks/useActiveSessions';
import { resetActiveStoreCache } from '../services/activeStore';
import { resetLastViewedCache } from '../services/lastViewed';
import { resetMarkedDoneCache } from '../services/markedDone';
import { resetMissionOrderCache } from '../services/missionOrder';
import type { ServerSummary } from '../types';

export function resetMission(): void {
  localStorage.clear();
  resetActiveStoreCache();
  resetLastViewedCache();
  resetMarkedDoneCache();
  resetMissionOrderCache();
}

export function WithSessions({ summaries, onOpen = () => {}, children }: {
  summaries: Map<string, ServerSummary>;
  onOpen?: (serverId: string, sessionId: string, pending: boolean) => void;
  children: (list: ActiveSessions) => ReactNode;
}) {
  const list = useActiveSessions(summaries, null);
  return (
    <SessionActionsProvider list={list} connectedServerIds={[]} onOpen={onOpen}>
      {children(list)}
    </SessionActionsProvider>
  );
}
