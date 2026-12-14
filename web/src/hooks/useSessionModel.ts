import { useCallback, useEffect, useState } from 'react';
import { connectionManager } from '../services/ConnectionManager';
import {
  SESSION_MODEL_EVENT,
  type ModelOptionsResponse,
  type SessionModelEvent,
  type SessionModelState,
  type SetSessionModelRequest,
  type SetSessionModelResponse,
} from '../types/model';

interface UseSessionModelReturn {
  /** Current model / effort (null: unknown yet). Live via `session_model`. */
  state: SessionModelState | null;
  /** False when the daemon does not know the model protocol. */
  supported: boolean;
  options: ModelOptionsResponse | null;
  loadOptions: () => Promise<ModelOptionsResponse | null>;
  setModel: (req: Omit<SetSessionModelRequest, 'sessionId'>) => Promise<SetSessionModelResponse | { error: string }>;
}

/** Model + effort of one session (daemon model/service.ts). */
export function useSessionModel(
  serverId: string | null | undefined,
  sessionId: string | null | undefined,
  /** From the session summary: shown until the event / options say otherwise. */
  initial?: SessionModelState | null
): UseSessionModelReturn {
  const [state, setState] = useState<SessionModelState | null>(initial ?? null);
  const [options, setOptions] = useState<ModelOptionsResponse | null>(null);
  const [supported, setSupported] = useState(true);

  // A new summary value (session switch, list refresh) wins over a stale local one.
  const initialKey = JSON.stringify(initial ?? null);
  useEffect(() => {
    setState(initial ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey, sessionId]);

  useEffect(() => {
    setOptions(null);
    if (!serverId || !sessionId) return;
    const conn = connectionManager.getConnection(serverId);
    if (!conn) return;
    return conn.onMessage((msg) => {
      if (msg.type !== SESSION_MODEL_EVENT) return;
      const e = msg.payload as SessionModelEvent | undefined;
      if (e && e.sessionId === sessionId) setState(e.state ?? null);
    });
  }, [serverId, sessionId]);

  const loadOptions = useCallback(async (): Promise<ModelOptionsResponse | null> => {
    const conn = serverId ? connectionManager.getConnection(serverId) : null;
    if (!conn || !conn.isConnected() || !sessionId) return null;
    try {
      const r = await conn.sendRequest('get_model_options', { sessionId });
      if (r.success && r.payload) {
        const o = r.payload as ModelOptionsResponse;
        setOptions(o);
        setState(o.current ?? null);
        setSupported(true);
        return o;
      }
      if (/unknown message type/i.test(r.error ?? '')) setSupported(false);
    } catch {
      /* keep what we have */
    }
    return null;
  }, [serverId, sessionId]);

  const setModel = useCallback(
    async (req: Omit<SetSessionModelRequest, 'sessionId'>): Promise<SetSessionModelResponse | { error: string }> => {
      const conn = serverId ? connectionManager.getConnection(serverId) : null;
      if (!conn || !conn.isConnected() || !sessionId) return { error: 'Not connected' };
      try {
        // Verification waits for the CLI (up to ~6 s per command + a confirm box).
        const r = await conn.sendRequest('set_session_model', { sessionId, ...req }, 30000);
        if (r.success && r.payload) {
          const out = r.payload as SetSessionModelResponse;
          if (out.state !== undefined) setState(out.state ?? null);
          return out;
        }
        return { error: r.error ?? 'Failed' };
      } catch (e) {
        return { error: String(e) };
      }
    },
    [serverId, sessionId]
  );

  return { state, supported, options, loadOptions, setModel };
}
