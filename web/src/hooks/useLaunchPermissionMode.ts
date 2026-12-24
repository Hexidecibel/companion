import { useCallback, useEffect, useState } from 'react';
import { connectionManager } from '../services/ConnectionManager';
import {
  fetchLaunchModes,
  readStoredLaunchMode,
  writeStoredLaunchMode,
  type LaunchModes,
} from '../services/permissionModes';
import type { PermissionMode, PermissionModeOption } from '../types/permissionMode';

interface UseLaunchPermissionModeReturn {
  status: LaunchModes['status'] | 'loading';
  options: PermissionModeOption[];
  mode: PermissionMode;
  setMode: (mode: PermissionMode) => void;
}

/** Permission mode for new Claude sessions on a server (last choice remembered). */
export function useLaunchPermissionMode(serverId: string): UseLaunchPermissionModeReturn {
  const [modes, setModes] = useState<LaunchModes | null>(null);
  const [picked, setPicked] = useState<{ serverId: string; mode: PermissionMode } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setModes(null);
    const conn = connectionManager.getConnection(serverId);
    if (!conn || !conn.isConnected()) {
      setModes({ status: 'failed' });
      return;
    }
    void fetchLaunchModes(conn).then((m) => {
      if (!cancelled) setModes(m);
    });
    return () => {
      cancelled = true;
    };
  }, [serverId]);

  const setMode = useCallback(
    (mode: PermissionMode) => {
      setPicked({ serverId, mode });
      writeStoredLaunchMode(serverId, mode);
    },
    [serverId]
  );

  return {
    status: modes?.status ?? 'loading',
    options: modes?.status === 'supported' ? modes.options : [],
    mode: picked?.serverId === serverId ? picked.mode : readStoredLaunchMode(serverId),
    setMode,
  };
}
