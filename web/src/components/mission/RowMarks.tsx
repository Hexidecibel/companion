import type { SessionBell } from '../../hooks/useSessionBell';
import { SessionBellIcon } from '../SessionBellIcon';
import { menuAtButton, type MenuAt } from './useTileMenu';

interface RowMarksProps {
  name: string;
  pinned?: boolean;
  bell?: SessionBell;
  current?: boolean;
  unseen?: boolean;
  time: string;
  waiting?: boolean;
  onMenu?: (at: MenuAt) => void;
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

export function PinIcon() {
  return (
    <svg className="mission-pin" width="12" height="12" viewBox="0 0 24 24" role="img" aria-label="Pinned">
      <path fill="currentColor" d="M8 2h8v2l-1 1v6l3 3v2h-5v6l-1 1-1-1v-6H6v-2l3-3V5L8 4z" />
    </svg>
  );
}

/** The right end of a session row: pin, bell, new activity, time, and the menu button. */
export function RowMarks({ name, pinned, bell, current, unseen, time, waiting, onMenu }: RowMarksProps) {
  return (
    <>
      {bell && <SessionBellIcon bell={bell} />}
      {pinned && <PinIcon />}
      {unseen && <span className="mission-tile__unseen" title="New activity" />}
      {current
        ? <span className="mission-current">Current</span>
        : time && <span className={`mission-tile__time${waiting ? ' mission-tile__time--waiting' : ''}`}>{time}</span>}
      {onMenu && (
        <button
          type="button"
          className="mission-more"
          aria-label={`Menu for ${name}`}
          aria-haspopup="menu"
          onTouchStart={stop}
          onClick={(e) => { stop(e); onMenu(menuAtButton(e)); }}
        >
          {'\u22ee'}
        </button>
      )}
    </>
  );
}
