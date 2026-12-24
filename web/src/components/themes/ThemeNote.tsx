import '../../styles/theme-gallery.css';
import { useEffect } from 'react';
import { ThemeBar } from './ThemeBar';

interface ThemeNoteProps {
  kind: 'kept' | 'daily';
  name: string;
  text: string;
  undo: () => void;
  keep?: () => void;
  onDone: () => void;
}

/** After Keep (goes away by itself), or the one offer of the day: keep today's look or take it back. */
export function ThemeNote({ kind, name, text, undo, keep, onDone }: ThemeNoteProps) {
  useEffect(() => {
    if (kind !== 'kept') return;
    const t = setTimeout(onDone, 8000);
    return () => clearTimeout(t);
  }, [kind]);
  return (
    <ThemeBar label="Theme" name={kind === 'kept' ? `Kept ${name}` : name} text={text} say={kind === 'kept' ? `Kept ${name}. ${text}` : `New look. ${name}. ${text}`}>
      <button type="button" className="tg-action" onClick={() => { undo(); onDone(); }}>Undo</button>
      <button type="button" className="tg-action tg-action--main" onClick={() => { keep?.(); onDone(); }}>{kind === 'daily' ? 'Keep' : 'OK'}</button>
    </ThemeBar>
  );
}
