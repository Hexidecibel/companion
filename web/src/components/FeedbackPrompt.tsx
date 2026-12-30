import { useCallback, useEffect, useState } from 'react';
import type { FeedbackOption, SessionStatus } from '../types';
import { connectionManager } from '../services/ConnectionManager';

interface FeedbackPromptProps {
  prompt: NonNullable<SessionStatus['feedbackPrompt']>;
  serverId?: string | null;
  sessionId?: string | null;
  tmuxSessionName?: string;
}

/** The CLI asks how it did: its options as buttons, then "Sent". */
export function FeedbackPrompt({ prompt, serverId, sessionId, tmuxSessionName }: FeedbackPromptProps) {
  const [sent, setSent] = useState(false);

  // A new question can be answered again.
  useEffect(() => { setSent(false); }, [prompt.question]);

  const answer = useCallback(async (option: FeedbackOption) => {
    if (!serverId || !sessionId) return;
    const conn = connectionManager.getConnection(serverId);
    if (!conn?.isConnected()) return;

    setSent(true);

    try {
      await conn.sendRequest('send_feedback', {
        key: option.key,
        sessionId,
        tmuxSessionName: tmuxSessionName || sessionId,
      });
    } catch {
      // Still keep the "sent" state to avoid confusing double-sends
    }
  }, [serverId, sessionId, tmuxSessionName]);

  if (sent) {
    return (
      <div className="feedback-prompt feedback-prompt-sent">
        <span className="feedback-prompt-question">Sent</span>
      </div>
    );
  }
  return (
    <div className="feedback-prompt">
      <span className="feedback-prompt-question">{prompt.question}</span>
      <div className="feedback-prompt-buttons">
        {prompt.options.map((option) => (
          <button
            key={option.key}
            className={`feedback-prompt-btn${option.key === '0' ? ' dismiss' : ''}`}
            onClick={() => answer(option)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
