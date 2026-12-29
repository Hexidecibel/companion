/**
 * Copy text to clipboard with fallback for non-HTTPS origins
 * and environments where navigator.clipboard is unavailable.
 */
function fallbackCopy(text: string): boolean {
  const focused = document.activeElement as HTMLElement | null;
  const selection = window.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i)) : [];

  const ta = document.createElement('textarea');
  ta.value = text;
  // Read-only: no on-screen keyboard. Fixed and 16px: iOS neither scrolls to it nor zooms in.
  ta.readOnly = true;
  Object.assign(ta.style, { position: 'fixed', top: '0', left: '0', width: '1px', height: '1px', opacity: '0', fontSize: '16px' });
  document.body.appendChild(ta);
  let ok = false;
  try {
    ta.focus({ preventScroll: true });
    ta.select();
    // iOS does not select read-only text with select() alone.
    ta.setSelectionRange(0, text.length);
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);

  if (focused && focused !== document.body && focused.isConnected) focused.focus({ preventScroll: true });
  if (selection && ranges.length > 0) {
    selection.removeAllRanges();
    ranges.forEach((r) => selection.addRange(r));
  }
  return ok;
}

/** Resolves to whether the text really is on the clipboard; never rejects. */
export function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}
