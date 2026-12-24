import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { focusables } from '../../utils/focusTrap';

interface ThemeSheetProps {
  title: string;
  onClose: () => void;
  /** Something else is on top (a trial, another sheet): hidden, but it keeps its state. */
  away?: boolean;
  /** Next to the title. */
  action?: ReactNode;
  children: ReactNode;
}

/** A full page over the gallery: keeps the keyboard inside, Escape closes, focus goes back where it came from. */
export function ThemeSheet({ title, onClose, away = false, action, children }: ThemeSheetProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const last = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => { if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    if (away) return;
    const at = last.current?.isConnected ? last.current : dialog.current?.querySelector<HTMLElement>('.tg-close');
    at?.focus({ preventScroll: true });
  }, [away]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || !dialog.current) return;
    const items = focusables(dialog.current).filter((el) => el.tabIndex >= 0);
    const edge = e.shiftKey ? items[0] : items[items.length - 1];
    if (document.activeElement !== edge) return;
    e.preventDefault();
    (e.shiftKey ? items[items.length - 1] : items[0]).focus();
  };

  return (
    <div className={`tg${away ? ' tg--away' : ''}`} ref={dialog} role="dialog" aria-modal="true" aria-label={title} data-focus-trap={away ? undefined : ''}
      onKeyDown={onKeyDown} onFocus={(e) => { last.current = e.target as HTMLElement; }}>
      <div className="tg-top">
        <button type="button" className="tg-close" onClick={onClose} aria-label="Back">&larr;</button>
        <h2>{title}</h2>
        {action}
      </div>
      <div className="tg-scroll"><div className="tg-page">{children}</div></div>
    </div>
  );
}
