import { useCallback, useEffect, useState } from 'react';
import { describeChoiceFailure, sendChoice, type ChoiceData } from '../services/sendChoice';

const NOTICE_MS = 12000;

/**
 * Answer the session's prompt. When the answer is refused, `notice` says why
 * (the card itself may change or go away) and the chat is refreshed, so the
 * card shows what is on screen now.
 */
export function useAnswerChoice(
  serverId: string | null,
  sessionId: string | null,
  tmuxSessionName: string | undefined,
  refresh: () => void,
) {
  const [notice, setNotice] = useState<string | null>(null);
  const clearNotice = useCallback(() => setNotice(null), []);

  useEffect(() => setNotice(null), [serverId, sessionId]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  const answer = useCallback(
    async (choice: ChoiceData): Promise<boolean> => {
      if (!serverId || !sessionId) return false;
      setNotice(null);
      const result = await sendChoice(choice, { serverId, sessionId, tmuxSessionName });
      if (!result.ok) {
        setNotice(describeChoiceFailure(result));
        refresh();
      }
      return result.ok;
    },
    [serverId, sessionId, tmuxSessionName, refresh],
  );

  return { answer, notice, clearNotice };
}
