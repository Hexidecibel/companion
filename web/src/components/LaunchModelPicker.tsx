import { useEffect, useState } from 'react';
import { connectionManager } from '../services/ConnectionManager';
import type { ModelOptionsResponse } from '../types/model';
import type { CodingAgent } from '../types';

export interface LaunchModelChoice {
  model?: string;
  effort?: string;
}

const PREFIX = 'new-session-model:';
const key = (serverId: string, agent: CodingAgent) => `${PREFIX}${serverId}:${agent}`;

/** Last model / effort picked for new sessions of this agent on this server. */
export function readStoredLaunchModel(serverId: string, agent: CodingAgent): LaunchModelChoice {
  try {
    const raw = localStorage.getItem(key(serverId, agent));
    if (!raw) return {};
    const v = JSON.parse(raw) as LaunchModelChoice;
    return {
      ...(typeof v.model === 'string' && v.model ? { model: v.model } : {}),
      ...(typeof v.effort === 'string' && v.effort ? { effort: v.effort } : {}),
    };
  } catch {
    return {};
  }
}

export function writeStoredLaunchModel(serverId: string, agent: CodingAgent, v: LaunchModelChoice) {
  try {
    if (!v.model && !v.effort) localStorage.removeItem(key(serverId, agent));
    else localStorage.setItem(key(serverId, agent), JSON.stringify(v));
  } catch {
    // ignore
  }
}

/** Drop stored values the daemon does not offer (renamed / retired models). */
export function sanitizeLaunchChoice(v: LaunchModelChoice, options: ModelOptionsResponse): LaunchModelChoice {
  const model = v.model && options.models.some((m) => m.id === v.model) ? v.model : undefined;
  const opt = model ? options.models.find((m) => m.id === model) : undefined;
  const efforts = new Set([
    ...(opt ? opt.efforts : options.models.flatMap((m) => m.efforts)),
    ...(options.extraEfforts ?? []),
  ]);
  const effort = v.effort && efforts.has(v.effort) ? v.effort : undefined;
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

interface LaunchModelPickerProps {
  serverId: string;
  agent: CodingAgent;
  profileId?: string;
  value: LaunchModelChoice;
  onChange: (v: LaunchModelChoice) => void;
  disabled?: boolean;
}

/** Model + effort for a new session ("Default" = the account's own default). Hidden on older daemons. */
export function LaunchModelPicker({ serverId, agent, profileId, value, onChange, disabled }: LaunchModelPickerProps) {
  const [options, setOptions] = useState<ModelOptionsResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    setOptions(null);
    const conn = connectionManager.getConnection(serverId);
    if (!conn || !conn.isConnected()) return;
    conn
      .sendRequest('get_model_options', { agent, ...(profileId ? { profileId } : {}) })
      .then((r) => {
        if (cancelled || !r.success || !r.payload) return;
        setOptions(r.payload as ModelOptionsResponse);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [serverId, agent, profileId]);

  // A stored choice the daemon no longer offers is dropped once the options are known.
  useEffect(() => {
    if (!options) return;
    const clean = sanitizeLaunchChoice(value, options);
    if (clean.model !== value.model || clean.effort !== value.effort) onChange(clean);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options]);

  if (!options || options.models.length === 0) return null;
  const opt = value.model ? options.models.find((m) => m.id === value.model) : undefined;
  const efforts = [
    ...(opt ? opt.efforts : [...new Set(options.models.flatMap((m) => m.efforts))]),
    ...(options.extraEfforts ?? []),
  ].filter((e, i, a) => a.indexOf(e) === i);

  return (
    <div className="new-session-agent-row new-session-model-row">
      <span className="new-session-agent-label">Model</span>
      <select
        className="new-session-model-select"
        aria-label="Model for the new session"
        value={value.model ?? ''}
        disabled={disabled}
        onChange={(e) => {
          const model = e.target.value || undefined;
          const next = sanitizeLaunchChoice({ model, effort: value.effort }, options);
          onChange({ ...(model ? { model } : {}), ...(next.effort ? { effort: next.effort } : {}) });
        }}
      >
        <option value="">Default</option>
        {options.models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>
      {efforts.length > 0 && (
        <select
          className="new-session-model-select"
          aria-label="Effort for the new session"
          value={value.effort ?? ''}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, effort: e.target.value || undefined })}
        >
          <option value="">Default effort</option>
          {efforts.map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
