import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTheme, type ThemeId } from '../../context/ThemeContext';
import { DAILY_THEME_KEY } from '../../services/storageKeys';
import { eventBus } from '../../utils/eventBus';
import type { KeptNote } from './ThemeStudio';

const ThemeStudio = lazy(() => import('./ThemeStudio').then((m) => ({ default: m.ThemeStudio })));
const ThemeNote = lazy(() => import('./ThemeNote').then((m) => ({ default: m.ThemeNote })));
const loadDailyCode = () => Promise.all([import('../../themes/daily'), import('../../themes/kept')]);

type Note = { kind: 'kept' | 'daily'; name: string; text: string; undo: () => void; keep?: () => void };

/** Without loading anything: is "New look every day" on? */
function dailyOn(): boolean {
  try {
    return (localStorage.getItem(DAILY_THEME_KEY) ?? '').includes('"on":true');
  } catch {
    return false;
  }
}

/**
 * Always mounted, does nothing until the gallery is opened ('open-themes') or
 * "New look every day" has work: at the first opening of a day, never while
 * the app is in use (themes/daily.ts decides).
 */
export function ThemeStudioHost() {
  const { theme, custom, setTheme, setCustomTheme } = useTheme();
  const [open, setOpen] = useState<{ shuffle: boolean; make: boolean } | null>(null);
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => eventBus.on('open-themes', ({ shuffle, make }) => {
    setNote(null);
    setOpen({ shuffle: !!shuffle, make: !!make });
  }), []);

  const latest = useRef({ theme, custom, setTheme, setCustomTheme, open });
  latest.current = { theme, custom, setTheme, setCustomTheme, open };

  /** Called when the app is opened: started, or shown again after having been hidden. */
  const opened = useCallback(async () => {
    if (!dailyOn()) return;
    const [daily, kept] = await loadDailyCode();
    const { theme: id, custom: spec, open: busy } = latest.current;
    const state = daily.loadDaily();
    const visit = daily.isNewVisit();
    daily.markSeen();
    if (!state.on || !visit || busy) return;
    const today = daily.localDay();
    const due = daily.dailyDue(state.day, today);
    if (due === 'wait') return;
    // Written first: whatever goes wrong after this, the day has had its change.
    daily.saveDaily({ ...state, day: today });
    if (due === 'reset') return;
    const next = daily.dailyTheme(state, today, kept.loadKept(), id);
    if (!(await latest.current.setCustomTheme(next))) return;
    setNote({
      kind: 'daily', name: `Today: ${next.name}`, text: next.description,
      undo: () => { void (spec ? latest.current.setCustomTheme(spec) : latest.current.setTheme(id as ThemeId)); },
      keep: next.seed === undefined || !next.id.startsWith('e-') ? undefined : () => {
        const { spec: mine } = kept.keepTheme(next);
        void latest.current.setCustomTheme(mine);
      },
    });
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void opened();
    }
    const seen = () => { if (dailyOn()) void loadDailyCode().then(([d]) => d.markSeen()); };
    const onVisible = () => { if (document.visibilityState === 'visible') void opened(); else seen(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', seen);
    // A phone may end the app without a word: never more than five minutes off.
    const timer = setInterval(() => { if (document.visibilityState === 'visible') seen(); }, 5 * 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', seen);
      clearInterval(timer);
    };
  }, [opened]);

  const close = useCallback(() => setOpen(null), []);
  const onKept = useCallback((n: KeptNote) => setNote({ kind: 'kept', ...n }), []);
  return (
    <Suspense fallback={null}>
      {open && <ThemeStudio shuffle={open.shuffle} make={open.make} onClose={close} onKept={onKept} />}
      {note && !open && <ThemeNote key={note.name} {...note} onDone={() => setNote(null)} />}
    </Suspense>
  );
}
