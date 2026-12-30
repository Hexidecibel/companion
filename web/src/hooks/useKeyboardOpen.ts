import { useSyncExternalStore } from 'react';
import { isKeyboardOpen, subscribeKeyboard } from '../utils/keyboardOpen';

/** True while the on-screen keyboard takes room from the page. */
export function useKeyboardOpen(): boolean {
  return useSyncExternalStore(subscribeKeyboard, isKeyboardOpen, () => false);
}
