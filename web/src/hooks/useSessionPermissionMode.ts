import { useCallback, useEffect, useRef, useState } from 'react';
import { connectionManager } from '../services/ConnectionManager';
import { isUnknownRequest } from '../services/permissionModes';
import {
  PERMISSION_MODE_EVENT,
  type PermissionMode,
  type PermissionModeEvent,
  type PermissionModeResponse,
  type PermissionModeState,
  type SetPermissionModeResponse,
} from '../types/permissionMode';

interface UseSessionPermissionModeReturn {
  /** The mode the daemon last reported (null: unknown). Never optimistic. */
  state: PermissionModeState | null;
  /** False when the daemon does not know the permission mode protocol. */
  supported: boolean;
  options: PermissionModeResponse | null;
  /** Resolves to an error text, or null when the options were loaded. */
  loadOptions: () => Promise<string | null>;
  setMode: (mode: PermissionMode) => Promise<SetPermissionModeResponse | { error: string }>;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Permission mode of one running session (daemon permission-mode/service.ts).
 * Holds the state of a single session: remount it (key) for another one.
 */
export function useSessionPermissionMode(
  serverId: string | null,
  sessionId: string | null,
  /** From the session summary: shown until an event / response says otherwise. */
  initial?: PermissionModeState | null
): UseSessionPermissionModeReturn {
  const [state, setState] = useState<PermissionModeState | null>(initial ?? null);
  const [options, setOptions] = useState<PermissionModeResponse | null>(null);
  const [supported, setSupported] = useState(true);
  /** Counts reported states, so a slow options answer cannot undo a newer one. */
  const reports = useRef(0);

  const report = useCallback((next: PermissionModeState | null) => {
    reports.current++;
    setState(next);
  }, []);

  const initialKey = JSON.stringify(initial ?? null);
  useEffect(() => {
    report(initial ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey, report]);

  useEffect(() => {
    if (!serverId || !sessionId) return;
    return connectionManager.getConnection(serverId)?.onMessage((msg) => {
      if (msg.type !== PERMISSION_MODE_EVENT) return;
      const e = msg.payload as PermissionModeEvent | undefined;
      if (e && e.sessionId === sessionId) report(e.state ?? null);
    });
  }, [serverId, sessionId, report]);

  const loadOptions = useCallback(async (): Promise<string | null> => {
    const conn = serverId ? connectionManager.getConnection(serverId) : null;
    if (!conn || !conn.isConnected() || !sessionId) return 'Not connected';
    const before = reports.current;
    try {
      const r = await conn.sendRequest('get_permission_mode', { sessionId });
      if (r.success && r.payload) {
        const o = r.payload as PermissionModeResponse;
        setOptions(o);
        if (reports.current === before) report(o.current ?? null);
        return null;
      }
      if (isUnknownRequest(r.error)) setSupported(false);
      return r.error ?? 'Could not load the permission modes';
    } catch (e) {
      return errorText(e);
    }
  }, [serverId, sessionId, report]);

  const setMode = useCallback(
    async (mode: PermissionMode): Promise<SetPermissionModeResponse | { error: string }> => {
      const conn = serverId ? connectionManager.getConnection(serverId) : null;
      if (!conn || !conn.isConnected() || !sessionId) return { error: 'Not connected' };
      let error: string;
      try {
        // The daemon steps through the modes and reads the screen after each step.
        const r = await conn.sendRequest('set_session_permission_mode', { sessionId, mode }, 30000);
        const out = r.payload as SetPermissionModeResponse | undefined;
        if (out?.state !== undefined) report(out.state);
        if (out?.outcome) return out;
        error = r.error ?? 'Failed';
      } catch (e) {
        error = errorText(e);
      }
      // Unknown result: ask which mode the session is really in.
      await loadOptions();
      return { error };
    },
    [serverId, sessionId, report, loadOptions]
  );

  return { state, supported, options, loadOptions, setMode };
}
