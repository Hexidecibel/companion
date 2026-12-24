import { useCallback } from 'react';
import { useConversation } from '../hooks/useConversation';
import { useAnswerChoice } from '../hooks/useAnswerChoice';
import { WaitingIndicator } from './WaitingIndicator';
import { MessageList } from './MessageList';
import { InputBar } from './InputBar';
import { ComponentErrorBoundary } from './ComponentErrorBoundary';

interface ConciergeViewProps {
  serverId: string;
  sessionId: string;
  onBack: () => void;
}

/**
 * Renders the concierge session's conversation. It is a NORMAL session — no
 * special transport — so it reuses the same `useConversation` hook (get_highlights /
 * get_status / send_input) and the same MessageList / InputBar / WaitingIndicator
 * primitives that SessionView uses. Session-bound hooks (useTasks / useCodeReview)
 * are intentionally omitted.
 */
export function ConciergeView({ serverId, sessionId, onBack }: ConciergeViewProps) {
  const {
    highlights,
    status,
    loading,
    loadingMore,
    hasMore,
    error,
    sendInput,
    sendError,
    cancelMessage,
    loadMore,
    refresh,
  } = useConversation(serverId, sessionId);

  const handleSend = useCallback(
    (text: string) => sendInput(text),
    [sendInput],
  );

  const handleSelectOption = useCallback(
    (label: string) => sendInput(label, { skipOptimistic: true }),
    [sendInput],
  );

  // Mirror SessionView: choices go through the dedicated send_choice request.
  const { answer: handleSelectChoice, notice: choiceNotice } = useAnswerChoice(
    serverId,
    sessionId,
    undefined,
    refresh,
  );

  const handleCancelMessage = useCallback(
    (clientMessageId: string) => {
      void cancelMessage(clientMessageId);
    },
    [cancelMessage],
  );

  return (
    <div className="session-view" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div
        className="session-header"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 12px',
          borderBottom: '1px solid var(--panel-border)',
          background: 'var(--panel-card)',
        }}
      >
        <button
          className="session-header-btn"
          onClick={onBack}
          title="Back to dashboard"
          style={{
            background: 'transparent',
            border: 'none',
            color: 'var(--panel-text)',
            cursor: 'pointer',
            fontSize: 18,
            padding: '2px 8px',
          }}
        >
          &#x2190;
        </button>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span style={{ color: 'var(--panel-text)', fontWeight: 600 }}>Concierge</span>
          <span style={{ color: 'var(--panel-text-2)', fontSize: 12 }}>
            Fans out across your servers
          </span>
        </div>
      </div>

      {(error || choiceNotice || sendError) && (
        <div role="alert" style={{ color: 'var(--status-error)', padding: '8px 12px', fontSize: 13 }}>
          {error || choiceNotice || sendError}
        </div>
      )}

      <div
        className="session-conversation"
        style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
      >
        <WaitingIndicator status={status} serverId={serverId} sessionId={sessionId} />

        <ComponentErrorBoundary name="MessageList">
          <MessageList
            key={sessionId}
            highlights={highlights}
            loading={loading}
            loadingMore={loadingMore}
            hasMore={hasMore}
            onLoadMore={loadMore}
            onSelectOption={handleSelectOption}
            onSelectChoice={handleSelectChoice}
            onCancelMessage={handleCancelMessage}
            scrollToBottom
            serverId={serverId}
            sessionId={sessionId}
          />
        </ComponentErrorBoundary>
      </div>

      <InputBar onSend={handleSend} disabled={false} />
    </div>
  );
}
