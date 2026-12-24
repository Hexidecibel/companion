import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface ThemeBarProps {
  label: string;
  name: string;
  text: string;
  /** The text says that something went wrong: shown in full. */
  alert?: boolean;
  /** Read out when it changes. */
  say: string;
  children: ReactNode;
  before?: ReactNode;
  onKeyDown?: (e: KeyboardEvent) => void;
  /** Take the focus when it appears (it was on the card or button that opened it). */
  focus?: boolean;
}

/**
 * A row under the app. It takes its own space (styles/theme-gallery.css,
 * data-theme-bar), so it cannot cover the message field, an approval or a menu.
 */
export function ThemeBar({ label, name, text, say, children, before, onKeyDown, focus, alert }: ThemeBarProps) {
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    document.documentElement.dataset.themeBar = '';
    return () => { delete document.documentElement.dataset.themeBar; };
  }, []);
  useEffect(() => {
    if (focus) bar.current?.querySelector<HTMLElement>('[data-first]')?.focus();
  }, [focus]);
  return createPortal(
    <div className="tb" role="region" aria-label={label} ref={bar} onKeyDown={onKeyDown}>
      <div className="tb-info">
        {before}
        <div className={`tb-words${alert ? ' tb-words--alert' : ''}`}><span className="tb-name">{name}</span><span className="tb-desc">{text}</span></div>
      </div>
      <div className="tb-buttons">{children}</div>
      <span className="sr-status" role="status">{say}</span>
    </div>,
    document.getElementById('root') ?? document.body,
  );
}
