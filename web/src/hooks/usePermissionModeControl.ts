import { useState } from 'react';
import { useSessionPermissionMode } from './useSessionPermissionMode';
import { permissionModeLabel } from '../services/permissionModes';
import type { PermissionMode, PermissionModeState } from '../types/permissionMode';
import { permissionModeMessage } from '../components/PermissionModeSheet';

/**
 * The permission mode of one session with the state of its sheet: behind the header
 * chip, and behind the entry in the phone's Tools menu. Remount (key) for another session.
 */
export function usePermissionModeControl(serverId: string | null, sessionId: string | null, mode?: PermissionModeState) {
  const m = useSessionPermissionMode(serverId, sessionId, mode);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<PermissionMode | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const open = async () => {
    setSheetOpen(true);
    setMessage(null);
    const error = await m.loadOptions();
    if (error) setMessage(error);
  };

  const pick = async (next: PermissionMode) => {
    setSwitchingTo(next);
    setMessage(null);
    const text = permissionModeMessage(await m.setMode(next));
    setSwitchingTo(null);
    setMessage(text);
    // Also when the sheet was closed meanwhile: the switch asked for did not happen.
    setSheetOpen(!!text);
  };

  const label = m.state ? permissionModeLabel(m.state.mode) : null;
  return {
    // Older daemons never report a mode: stay hidden.
    available: m.supported && !!sessionId && (!!m.state || !!mode || sheetOpen),
    /** null: not known yet. */
    label,
    switching: !!switchingTo,
    title: switchingTo
      ? `Permission mode: ${label ?? 'unknown'}. Switching to ${permissionModeLabel(switchingTo)}.`
      : `Permission mode: ${label ?? 'unknown'} (this chat). Tap to change.`,
    open: () => void open(),
    /** Props of the sheet while it is open. */
    sheet: sheetOpen
      ? { state: m.state, options: m.options, switchingTo, message, onPick: (next: PermissionMode) => void pick(next), onClose: () => setSheetOpen(false) }
      : null,
  };
}
