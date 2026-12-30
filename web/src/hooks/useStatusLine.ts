import { useEffect, useRef, useState } from 'react';
import type { ConversationHighlight, SessionStatus, TurnStats } from '../types';
import { buildStatusLine, throttleLine, type StatusLine, type ThrottledLine } from '../utils/sessionStatusLine';

export interface StatusLineSource {
  status: SessionStatus | null;
  serverId?: string | null;
  sessionId?: string | null;
  /** Loaded messages + totals behind the line; without them it only shows the state. */
  highlights?: ConversationHighlight[];
  turn?: TurnStats | null;
  runningAgents?: number;
  projectPath?: string;
}

/** The status line of a session, ticking once a second while it works. Renders its caller on the tick. */
export function useStatusLine({ status, serverId, sessionId, highlights, turn, runningAgents, projectPath }: StatusLineSource): StatusLine | null {
  const [, setTick] = useState(0);
  const now = Date.now();
  const next = buildStatusLine({ status, highlights, turn, runningAgents, projectPath, now });
  const shown = useRef<ThrottledLine | null>(null);
  shown.current = throttleLine(shown.current, `${serverId}:${sessionId}`, next, now);
  const ticking = next?.phase === 'working' || next?.phase === 'background';

  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  return shown.current.line;
}
