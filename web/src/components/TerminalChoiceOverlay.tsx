import type { TerminalChoicePrompt } from '../types';
import { NEW_REQUEST_TEXT } from './PromptGuard';

interface TerminalChoiceOverlayProps {
  prompt: TerminalChoicePrompt;
  onPick: (index: number) => void;
  onDismiss: () => void;
}

/**
 * Compact tappable overlay pinned to the bottom of the terminal pane. Renders one
 * numbered button per detected choice option. Tapping one answers that very prompt
 * (handled by the parent). Small and dismissable so it
 * never obscures typing.
 */
export function TerminalChoiceOverlay({ prompt, onPick, onDismiss }: TerminalChoiceOverlayProps) {
  const options = prompt.options.slice(0, 9); // single-digit selectors only

  return (
    <div
      data-decision=""
      style={{
        position: 'absolute',
        left: 8,
        right: 8,
        bottom: 8,
        background: 'var(--panel-card)',
        border: '1px solid var(--panel-border)',
        borderRadius: 'var(--radius-md)',
        padding: '8px 10px',
        boxShadow: '0 4px 16px rgba(var(--shade-rgb), 0.5)',
        zIndex: 10,
        maxHeight: '45%',
        overflowY: 'auto',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 6,
          gap: 8,
        }}
      >
        <span
          style={{
            color: 'var(--panel-text-2)',
            fontSize: 12,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {prompt.question || 'Select an option'}
        </span>
        <button
          onClick={onDismiss}
          title="Hide"
          style={{
            flexShrink: 0,
            background: 'transparent',
            border: 'none',
            color: 'var(--panel-text-2)',
            cursor: 'pointer',
            fontSize: 16,
            lineHeight: 1,
            padding: '0 2px',
          }}
        >
          x
        </button>
      </div>
      {prompt.newRequest && (
        <div className="prompt-guard-new" role="status">{NEW_REQUEST_TEXT}</div>
      )}
      {!!prompt.approval?.hiddenLines && (
        <div className="approval-details-warning" style={{ marginBottom: 6 }}>
          The top of this prompt is hidden: {prompt.approval.hiddenLines} lines do not fit the terminal.
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {options.map((opt, i) => (
          <button
            key={i}
            onClick={() => onPick(i)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              textAlign: 'left',
              background: 'var(--panel-bg)',
              border: '1px solid var(--panel-border)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--panel-text)',
              padding: '7px 9px',
              cursor: 'pointer',
              fontSize: 13,
            }}
            onMouseEnter={e => {
              e.currentTarget.style.borderColor = 'var(--panel-accent)';
              e.currentTarget.style.background = 'var(--panel-accent-wash)';
            }}
            onMouseLeave={e => {
              e.currentTarget.style.borderColor = 'var(--panel-border)';
              e.currentTarget.style.background = 'var(--panel-bg)';
            }}
          >
            <span
              style={{
                flexShrink: 0,
                width: 18,
                height: 18,
                borderRadius: 'var(--radius-xs)',
                background: 'var(--panel-accent)',
                color: 'var(--panel-on-accent)',
                fontSize: 11,
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {i + 1}
            </span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{opt.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
