import { useEffect, useRef } from 'react';
import type { ServerSummary, SessionSummary } from '../types';
import { sceneMood } from '../themes/scene';

type Status = SessionSummary['status'];

/** From two moments: does anything work now, and did a session finish its turn in between? A question or an error is no finished turn. */
export function moodOf(before: ReadonlyMap<string, Status>, summaries: ReadonlyMap<string, ServerSummary>) {
  const now = new Map<string, Status>();
  let finished = false;
  for (const [server, summary] of summaries) {
    for (const s of summary.sessions) {
      const key = `${server} ${s.id}`;
      now.set(key, s.status);
      const done = s.status === 'idle' || (s.status === 'waiting' && s.attention === 'done');
      if (done && before.get(key) === 'working') finished = true;
    }
  }
  return { now, working: [...now.values()].includes('working'), finished };
}

/** Tells a living background (themes/scene.ts) that Claude works, and when a turn ends. The state only, never what it is about. */
export function useSceneMood(summaries: ReadonlyMap<string, ServerSummary>): void {
  const before = useRef<ReadonlyMap<string, Status>>(new Map());
  useEffect(() => {
    const { now, working, finished } = moodOf(before.current, summaries);
    before.current = now;
    sceneMood(working, finished);
  }, [summaries]);
}
