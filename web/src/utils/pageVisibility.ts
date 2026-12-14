/**
 * Page visibility for pollers: background polling is skipped while the page /
 * app is hidden and caught up in one go when it is shown again.
 */
export function isPageVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

/** Calls `cb` every time the page becomes visible. Returns the unsubscribe. */
export function onPageVisible(cb: () => void): () => void {
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return () => {};
  const h = () => {
    if (isPageVisible()) cb();
  };
  document.addEventListener('visibilitychange', h);
  return () => document.removeEventListener('visibilitychange', h);
}
