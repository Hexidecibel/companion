import type { ConnectionState } from '../types';

/**
 * The status the UI should show. While a quiet window is open (a connection
 * that was live just dropped, or the app just resumed) a connecting /
 * reconnecting state reads as 'connected', so a reconnect that finishes within
 * QUIET_RECONNECT_MS never flashes "Reconnecting". Logic (polling, sends) keeps
 * using state.status.
 */
export function shownStatus(state: ConnectionState, now: number = Date.now()): ConnectionState['status'] {
  if (
    (state.status === 'connecting' || state.status === 'reconnecting') &&
    state.quietUntil !== undefined &&
    now < state.quietUntil
  ) {
    return 'connected';
  }
  return state.status;
}
