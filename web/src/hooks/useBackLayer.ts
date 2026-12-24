import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { BACK_LEVEL, openBackLayer } from '../services/backStack';

/** Level for the layers inside a page (a page above it wins, whatever opened last). */
export const BackLevelContext = createContext<number>(BACK_LEVEL.top);

/**
 * While `isOpen`, the Android back button closes this layer before anything
 * below it. `close` may also step back inside the layer (wizards): it is called
 * again on the next press for as long as the layer stays open.
 */
export function useBackLayer(isOpen: boolean, close: () => void, level?: number): void {
  const inherited = useContext(BackLevelContext);
  const at = level ?? inherited;
  const closeRef = useRef(close);
  useLayoutEffect(() => { closeRef.current = close; });
  useLayoutEffect(() => {
    if (!isOpen) return;
    return openBackLayer(() => closeRef.current(), at);
  }, [isOpen, at]);
}
