import { useState, useEffect } from 'react';
import { ConversationHighlight, SessionStatus, TurnStats } from '../types';
import { useStatusLine } from '../hooks/useStatusLine';
import { recentSteps } from '../utils/sessionStatusLine';
import { FeedbackPrompt } from './FeedbackPrompt';
import { StatusSteps } from './StatusSteps';

interface WaitingIndicatorProps {
  status: SessionStatus | null;
  serverId?: string | null;
  sessionId?: string | null;
  tmuxSessionName?: string;
  /** Loaded messages + totals behind the line; without them it only shows the state. */
  highlights?: ConversationHighlight[];
  turn?: TurnStats | null;
  runningAgents?: number;
  projectPath?: string;
  canCancel?: boolean;
  onCancel?: () => void;
}

export function WaitingIndicator({ status, serverId, sessionId, tmuxSessionName, highlights, turn, runningAgents, projectPath, canCancel, onCancel }: WaitingIndicatorProps) {
  const [expanded, setExpanded] = useState(false);

  // Only this component re-renders on the tick, not the chat.
  const line = useStatusLine({ status, serverId, sessionId, highlights, turn, runningAgents, projectPath });

  useEffect(() => {
    setExpanded(false);
  }, [serverId, sessionId]);

  if (!status) return null;

  // Feedback prompt takes priority over other indicators
  if (status.feedbackPrompt) {
    return <FeedbackPrompt prompt={status.feedbackPrompt} serverId={serverId} sessionId={sessionId} tmuxSessionName={tmuxSessionName} />;
  }

  if (!line) return null;
  const live = line.phase === 'working' || line.phase === 'background';
  const steps = recentSteps(highlights ?? [], projectPath ?? status.projectPath);
  const canExpand = steps.length > 0;
  const summary = (
    <>
      {live ? <div className="spinner small" /> : <span className={`waiting-dot ${line.phase === 'done' ? 'status-line-dot-done' : 'blue'}`} />}
      <span className="status-line-activity">{line.activity}</span>
      {line.meta.length > 0 && <span className="status-line-meta">{line.meta.join(' \u00b7 ')}</span>}
    </>
  );

  return (
    <div className={`status-line status-line-${line.phase}`}>
      <div className={`waiting-banner ${line.phase === 'done' ? '' : 'waiting-banner-blue'} ${line.phase === 'background' ? 'background-work' : ''}`}>
        {canExpand ? (
          <button
            type="button"
            className="status-line-main"
            aria-expanded={expanded}
            title={expanded ? 'Hide recent steps' : 'Show recent steps'}
            onClick={() => setExpanded((v) => !v)}
          >
            {summary}
          </button>
        ) : (
          <div className="status-line-main">{summary}</div>
        )}
        {line.phase === 'working' && canCancel && onCancel && (
          <button className="cancel-btn" onClick={onCancel} title="Send Ctrl+C to cancel" aria-label="Cancel">
            Cancel
          </button>
        )}
      </div>
      {expanded && canExpand && <StatusSteps steps={steps} />}
    </div>
  );
}
