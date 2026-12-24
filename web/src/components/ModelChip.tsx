import { useState } from 'react';
import { useSessionModel } from '../hooks/useSessionModel';
import type { SessionModelState } from '../types/model';
import type { SessionAuth } from '../types/profiles';
import { ModelSheet } from './ModelSheet';

/** "Opus 5.5 · high" (effort left out when unknown). */
export function modelChipText(state: SessionModelState | null | undefined): string {
  if (!state) return 'Model';
  return state.effort ? `${state.label} · ${state.effort}` : state.label;
}

interface ModelChipProps {
  serverId: string | null;
  sessionId: string | null;
  /** From the session summary (newer daemons). */
  model?: SessionModelState;
  /** What the session signs in with; shown in the sheet. */
  auth?: SessionAuth;
  className?: string;
}

/** Header chip: the session's model + effort; tap for the per-chat chooser. */
export function ModelChip({ serverId, sessionId, model, auth, className }: ModelChipProps) {
  const m = useSessionModel(serverId, sessionId, model);
  const [open, setOpen] = useState(false);
  if (!m.supported || !sessionId) return null;
  // Older daemons send no model field and the options call fails: stay hidden.
  if (!m.state && !model) return null;
  const pending = m.state?.pending;
  const title = pending
    ? `Model: ${modelChipText(m.state)}. Switching to ${[pending.label ?? pending.model, pending.effort].filter(Boolean).join(' · ')} when idle.`
    : `Model: ${modelChipText(m.state)} (this chat only). Tap to change.`;
  return (
    <>
      <button
        type="button"
        className={`session-model-chip${pending ? ' pending' : ''}${className ? ` ${className}` : ''}`}
        title={title}
        aria-label={title}
        onClick={() => {
          setOpen(true);
          void m.loadOptions();
        }}
      >
        <span className="session-model-chip-text">
          {m.state?.effort ? (
            <>
              <span className="session-model-chip-part">{m.state.label}</span>
              <span className="session-model-chip-sep"> · </span>
              <span className="session-model-chip-part">{m.state.effort}</span>
            </>
          ) : (
            modelChipText(m.state)
          )}
        </span>
        {pending && <span className="session-model-chip-dot" aria-hidden="true" />}
      </button>
      {open && (
        <ModelSheet
          state={m.state}
          auth={auth}
          options={m.options}
          onApply={(req) => m.setModel({ ...req, whenIdle: true })}
          onCancelPending={() => m.setModel({ cancel: true })}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
