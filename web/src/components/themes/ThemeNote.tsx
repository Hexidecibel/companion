import '../../styles/theme-gallery.css';
import { useEffect, useRef } from 'react';
import { whenCalm } from '../../utils/moment';
import { ThemeBar } from './ThemeBar';

export interface Note {
  name: string;
  text: string;
  /** Read out. */
  say: string;
  /** Left and right button. Either one closes the bar. */
  other: { label: string; act: () => void };
  main: { label: string; /** May answer with what to say next. */ act?: () => Note | void };
  /** Goes away by itself after this many ms, when nobody is touching the app. */
  leaves?: number;
}

/** Longer without a touch than between two taps in a row. */
const QUIET_MS = 1200;

/** After Keep, the one offer of the day (keep today's look or take it back), or a word about a background that was stopped. */
export function ThemeNote({ name, text, say, other, main, leaves, onDone }: Note & { onDone: (next?: Note) => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!leaves) return;
    // The app gets its space back then: never under a finger, or while something waits for an answer.
    let stop = () => {};
    const t = setTimeout(() => { stop = whenCalm(() => done.current(), QUIET_MS); }, leaves);
    return () => { clearTimeout(t); stop(); };
  }, [leaves]);
  return (
    <ThemeBar label="Theme" name={name} text={text} say={say}>
      <button type="button" className="tg-action" onClick={() => { other.act(); onDone(); }}>{other.label}</button>
      <button type="button" className="tg-action tg-action--main" onClick={() => { onDone(main.act?.() ?? undefined); }}>{main.label}</button>
    </ThemeBar>
  );
}
