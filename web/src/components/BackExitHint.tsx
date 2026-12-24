import { useSyncExternalStore } from 'react';
import { isExitHintVisible, onExitHintChange } from '../services/backStack';

/** Android app, back pressed at the root list: a second press leaves the app. */
export function BackExitHint() {
  const visible = useSyncExternalStore(onExitHintChange, isExitHintVisible);
  if (!visible) return null;
  return <div className="back-exit-hint" role="status">Press back again to exit</div>;
}
