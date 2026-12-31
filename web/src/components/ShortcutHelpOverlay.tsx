import { useEffect, useState } from 'react';
import { subscribeKeyCheck, describeKeyCheck, type KeyCheckEntry } from '../utils/keyCheck';
import { useBackLayer } from '../hooks/useBackLayer';

interface ShortcutHelpOverlayProps {
  onClose: () => void;
}

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
// Ctrl and Cmd both work on every platform (remapped keyboards).
const MOD = isMac ? '\u2318/Ctrl' : 'Ctrl';

const SHORTCUT_GROUPS = [
  {
    title: 'Navigation',
    shortcuts: [
      { keys: 'Ctrl+Tab (hold)', description: 'Recent sessions: tap = previous, Tab cycles, release switches' },
      { keys: 'Alt+` (hold)', description: 'Same, when the browser keeps Ctrl+Tab' },
      { keys: `] / ${MOD}+Alt+]`, description: 'Next session that needs you' },
      { keys: `${MOD}+Alt+1-9`, description: 'Switch to a session by its number: Active first' },
      { keys: `${MOD}+Alt (hold)`, description: 'Show jump number badges' },
      { keys: `${MOD}+Alt+[`, description: 'Previous session' },
      { keys: `${MOD}+Alt+Shift+]`, description: 'Next session (all sessions)' },
      { keys: 'j / \u2193', description: 'Next session' },
      { keys: 'k / \u2191', description: 'Previous session' },
      { keys: '/', description: 'Focus input bar' },
    ],
  },
  {
    title: 'Session',
    shortcuts: [
      { keys: `${MOD}+Alt+T`, description: 'Toggle terminal' },
      { keys: `${MOD}+Alt+F`, description: 'Search messages' },
      { keys: `${MOD}+Alt+P`, description: 'Open file finder' },
      { keys: `${MOD}+Alt+G`, description: 'Toggle agent dispatch panel' },
      { keys: `${MOD}+Alt+Shift+A`, description: 'Toggle auto-approve' },
      { keys: `${MOD}+Alt+Shift+M`, description: 'Toggle mute' },
    ],
  },
  {
    title: 'General',
    shortcuts: [
      { keys: 'Escape', description: 'Close panel / modal / search' },
      { keys: '?', description: 'Show this help' },
    ],
  },
];

/** Shows the last keydown as the app sees it, to debug hotkeys on remapped keyboards. */
function KeyCheck() {
  const [entry, setEntry] = useState<KeyCheckEntry | null>(null);
  useEffect(() => subscribeKeyCheck(setEntry), []);
  return (
    <div className="shortcut-keycheck">
      <div>Key check: press a shortcut to see what the app receives.</div>
      {entry ? (
        <>
          <div className="shortcut-keycheck-line">{describeKeyCheck(entry)}</div>
          <div className={`shortcut-keycheck-match${entry.matched ? '' : ' none'}`}>
            {entry.matched ? `Matched: ${entry.matched}` : 'No shortcut matched'}
          </div>
        </>
      ) : (
        <div className="shortcut-keycheck-line">(nothing yet; if a chord shows nothing, the OS took it)</div>
      )}
    </div>
  );
}

export function ShortcutHelpOverlay({ onClose }: ShortcutHelpOverlayProps) {
  useBackLayer(true, onClose);
  return (
    <div className="shortcut-overlay-backdrop" onClick={onClose}>
      <div className="shortcut-overlay" onClick={(e) => e.stopPropagation()}>
        <div className="shortcut-overlay-header">
          <span>Keyboard Shortcuts</span>
          <button className="shortcut-overlay-close" onClick={onClose}>{'\u2715'}</button>
        </div>
        <div className="shortcut-overlay-body">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="shortcut-group">
              <div className="shortcut-group-title">{group.title}</div>
              {group.shortcuts.map((s) => (
                <div key={s.keys} className="shortcut-row">
                  <kbd className="shortcut-keys">{s.keys}</kbd>
                  <span className="shortcut-desc">{s.description}</span>
                </div>
              ))}
            </div>
          ))}
          <KeyCheck />
        </div>
      </div>
    </div>
  );
}
