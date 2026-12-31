import { useEffect, useRef } from 'react';
import { useBackLayer } from '../../hooks/useBackLayer';
import { FOCUS_TRAP_ATTR, focusables } from '../../utils/focusTrap';
import { ActiveList, OthersSection, type SessionListsProps } from './SessionLists';
import { walkRows } from './useTileMenu';

interface SwitchSheetProps extends Omit<SessionListsProps, 'compact' | 'highlight'> {
  onClose: () => void;
}

/** Phone: the same Active and Others lists over the chat. One tap switches. */
export function SwitchSheet({ onClose, onOpen, ...lists }: SwitchSheetProps) {
  useBackLayer(true, onClose);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const current = sheet.current?.querySelector<HTMLElement>('[aria-current]');
    (current ?? sheet.current)?.focus({ preventScroll: true });
    current?.scrollIntoView?.({ block: 'nearest' });
    return () => {
      // Not back into the message box: that would open the keyboard.
      if (before?.isConnected && before.tagName === 'BUTTON') before.focus({ preventScroll: true });
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Keys from a menu or dialog opened here arrive through React, not through the page.
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (e.key === 'Escape') {
      if (document.querySelector('.context-menu')) return;
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Tab') {
      const all = focusables(e.currentTarget);
      const end = e.shiftKey ? all[0] : all[all.length - 1];
      if (document.activeElement !== end && document.activeElement !== e.currentTarget) return;
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
    } else walkRows(e);
  };

  return (
    <div className="session-switcher-sheet-backdrop" onClick={onClose}>
      <div
        ref={sheet}
        className="session-switcher-sheet mission-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Switch session"
        tabIndex={-1}
        {...{ [FOCUS_TRAP_ATTR]: '' }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="session-switcher-sheet-handle" />
        <ActiveList
          {...lists}
          compact
          onOpen={onOpen}
        />
        <OthersSection {...lists} onOpen={onOpen} />
      </div>
    </div>
  );
}
