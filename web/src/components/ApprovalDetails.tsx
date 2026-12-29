import type { ApprovalBox } from '../types';

/** What a permission box in the terminal is about, word for word: the user approves this, not a guess. */
export function ApprovalDetails({ approval, title = true }: { approval: ApprovalBox; title?: boolean }) {
  const { hiddenLines, fromCall, terminalOnly } = approval;
  return (
    <div className="approval-details" data-testid="approval-details">
      {title && approval.title && <div className="approval-details-title">{approval.title}</div>}
      {approval.detail && <div className="approval-details-text">{approval.detail}</div>}
      {approval.command && <pre className="auto-confirm-command" data-copy-label="Copy command">{approval.command}</pre>}
      {approval.clipped && (
        <div className="approval-details-text">Not all of it is shown. Open the terminal to read the rest.</div>
      )}
      {approval.note && <div className="approval-details-text">{approval.note}</div>}
      {!!terminalOnly?.length && (
        <div className="approval-details-text">Only in the terminal: {terminalOnly.join(', ')}</div>
      )}
      {/* Last, right above the buttons. */}
      {!!hiddenLines && (
        <div className="approval-details-warning">
          {fromCall
            ? `The terminal shows only the end of this prompt (${hiddenLines} lines above it are hidden). Shown here is the whole request.`
            : `The top of this prompt is hidden: ${hiddenLines} lines do not fit the terminal. Shown here is only its end.`}
        </div>
      )}
    </div>
  );
}
