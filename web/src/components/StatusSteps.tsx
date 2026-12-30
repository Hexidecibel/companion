import { formatDuration, type StatusStep } from '../utils/sessionStatusLine';

/** The last tool calls of this turn, behind the status line. */
export function StatusSteps({ steps }: { steps: StatusStep[] }) {
  return (
    <ol className="status-line-steps">
      {steps.map((step) => (
        <li key={step.id} className={`status-line-step status-line-step-${step.status}`}>
          <span className="status-line-step-dot" />
          <span className="status-line-step-label">{step.label}</span>
          {step.status === 'error' ? (
            <span className="status-line-step-time">failed</span>
          ) : step.durationMs !== undefined ? (
            <span className="status-line-step-time">{formatDuration(step.durationMs)}</span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
