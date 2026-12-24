import { useEffect, useMemo, useState } from 'react';
import type {
  ModelOption,
  ModelOptionsResponse,
  SessionModelState,
  SetSessionModelResponse,
} from '../types/model';
import type { SessionAuth } from '../types/profiles';
import { API_KEY_OVERRIDE_TEXT } from './ProfilePicker';
import { useBackLayer } from '../hooks/useBackLayer';

interface ModelSheetProps {
  state: SessionModelState | null;
  /** What the session signs in with (absent = unknown, nothing shown). */
  auth?: SessionAuth;
  /** null while loading. */
  options: ModelOptionsResponse | null;
  onApply: (req: { model?: string; effort?: string }) => Promise<SetSessionModelResponse | { error: string }>;
  onCancelPending: () => Promise<SetSessionModelResponse | { error: string }>;
  onClose: () => void;
}

/** Human text for an outcome that did not switch (null: nothing to say). */
export function outcomeMessage(r: SetSessionModelResponse | { error: string }): string | null {
  if ('error' in r) return r.error;
  switch (r.outcome) {
    case 'applied':
    case 'unchanged':
    case 'cancelled':
      return null;
    case 'queued':
      return 'The session is working. It switches when this turn ends.';
    default:
      if (r.reason === 'draft') return 'There is unsent text in the session. Send or clear it first.';
      if (r.reason === 'typing') return 'Someone is typing in the session. Try again in a moment.';
      if (r.reason === 'prompt') return r.message || 'A question is open in the session. Answer it first.';
      return r.message || 'The switch did not go through.';
  }
}

function effortsFor(opt: ModelOption | undefined, options: ModelOptionsResponse): string[] {
  const base = opt ? opt.efforts : [];
  return [...base, ...(options.extraEfforts ?? []).filter((e) => !base.includes(e))];
}

/**
 * Per-chat model / effort chooser for Claude and Codex: switches this session
 * only (the daemon keeps the account default unchanged). Read-only when the
 * daemon says it cannot switch (canSwitch false).
 */
export function ModelSheet({ state, auth, options, onApply, onCancelPending, onClose }: ModelSheetProps) {
  const [model, setModel] = useState<string | undefined>(state?.id);
  const [effort, setEffort] = useState<string | undefined>(state?.effort);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  useBackLayer(true, onClose);

  // Options arrive after the sheet opens: start from the current state.
  useEffect(() => {
    if (!options) return;
    setModel(options.current?.id);
    setEffort(options.current?.effort);
  }, [options]);

  const selected = useMemo(() => options?.models.find((m) => m.id === model), [options, model]);
  const main = options?.models.filter((m) => m.section !== 'overflow') ?? [];
  const more = options?.models.filter((m) => m.section === 'overflow') ?? [];
  const efforts = options ? effortsFor(selected, options) : [];
  const canSwitch = !!options?.canSwitch;
  const pending = state?.pending;

  const modelChanged = !!model && model !== (options?.current?.id ?? state?.id);
  const effortChanged = !!effort && effort !== (options?.current?.effort ?? state?.effort);
  // An effort the newly picked model does not offer is dropped.
  const effortToSend = effortChanged && (!selected || efforts.includes(effort!)) ? effort : undefined;
  const dirty = modelChanged || !!effortToSend;

  const apply = async () => {
    if (!dirty || busy) return;
    setBusy(true);
    setMessage(null);
    const r = await onApply({ ...(modelChanged ? { model } : {}), ...(effortToSend ? { effort: effortToSend } : {}) });
    setBusy(false);
    const msg = outcomeMessage(r);
    if (!msg) onClose();
    else setMessage(msg);
  };

  const cancelPending = async () => {
    setBusy(true);
    const r = await onCancelPending();
    setBusy(false);
    setMessage(outcomeMessage(r));
  };

  const modelRow = (m: ModelOption) => (
    <button
      key={m.id}
      type="button"
      className={`model-sheet-option${m.id === model ? ' selected' : ''}`}
      disabled={!canSwitch || busy}
      aria-pressed={m.id === model}
      onClick={() => setModel(m.id)}
    >
      <span>{m.label}</span>
      {m.id === (options?.current?.id ?? state?.id) && <span className="model-sheet-current">current</span>}
    </button>
  );

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Model for this chat" onClick={onClose}>
      <div className="modal-content model-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Model for this chat</h3>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            &times;
          </button>
        </div>
        <div className="model-sheet-body">
          <div className="model-sheet-now">
            Now: <strong>{state ? state.label : 'unknown'}</strong>
            {state?.effort ? ` · ${state.effort}` : ''}
          </div>
          {auth && (
            <div className="model-sheet-now">
              Signed in with: <strong>{auth.source === 'api_key' ? 'API key' : 'claude.ai login'}</strong>
            </div>
          )}
          {auth?.overridesLogin && <div className="model-sheet-message">{API_KEY_OVERRIDE_TEXT}</div>}
          {pending && (
            <div className="model-sheet-pending">
              <span>
                Switching to {[pending.label ?? pending.model, pending.effort].filter(Boolean).join(' · ')} when
                this turn ends.
              </span>
              <button type="button" className="model-sheet-link" onClick={cancelPending} disabled={busy}>
                Cancel
              </button>
            </div>
          )}
          {!options ? (
            <div className="model-sheet-note">Loading models...</div>
          ) : (
            <>
              <div className="model-sheet-label">Model</div>
              <div className="model-sheet-options">{main.map(modelRow)}</div>
              {more.length > 0 && (
                <>
                  <button type="button" className="model-sheet-link" onClick={() => setShowMore((v) => !v)}>
                    {showMore ? 'Fewer models' : `More models (${more.length})`}
                  </button>
                  {showMore && <div className="model-sheet-options">{more.map(modelRow)}</div>}
                </>
              )}
              {efforts.length > 0 && (
                <>
                  <div className="model-sheet-label">Effort</div>
                  <div className="model-sheet-efforts">
                    {efforts.map((e) => (
                      <button
                        key={e}
                        type="button"
                        className={`model-sheet-effort${e === effort ? ' selected' : ''}`}
                        disabled={!canSwitch || busy}
                        aria-pressed={e === effort}
                        onClick={() => setEffort(e)}
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {options.note && <div className="model-sheet-note">{options.note}</div>}
              {message && (
                <div className="model-sheet-message" role="status">
                  {message}
                </div>
              )}
              {canSwitch && (
                <div className="model-sheet-actions">
                  <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
                    Close
                  </button>
                  <button type="button" className="btn-primary" onClick={apply} disabled={!dirty || busy}>
                    {busy ? 'Switching...' : 'Apply to this chat'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
