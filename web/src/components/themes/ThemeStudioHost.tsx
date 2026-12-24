import { useCallback, useEffect, useRef, useState } from 'react';
import { useTheme, type ThemeId } from '../../context/ThemeContext';
import { DAILY_THEME_KEY } from '../../services/storageKeys';
import { loadCompiler } from '../../themes/apply';
import { resumeScenes } from '../../themes/scene';
import { checkLastStart, told, untold } from '../../themes/sceneGuard';
import { eventBus } from '../../utils/eventBus';
import { loadPart } from '../../utils/loadPart';
import { decisionOpen, watchTouch, whenCalm } from '../../utils/moment';
import { ConfirmDialog } from '../ConfirmDialog';
import { ThemeBoundary } from './ThemeBoundary';
import type { Note } from './ThemeNote';

// The bar comes along with the gallery: when Keep is pressed it has to be there already.
const loadBar = () => loadPart(() => import('./ThemeNote'));
const loadStudio = () => Promise.all([loadPart(() => import('./ThemeStudio')), loadBar()]);
const loadDailyCode = () => Promise.all([loadPart(() => import('../../themes/daily')), loadPart(() => import('../../themes/kept'))]);
type Bar = Awaited<ReturnType<typeof loadBar>>;
type Studio = Awaited<ReturnType<typeof loadStudio>>[0];

/** "New look every day" happens this soon after the app was opened, or not this time: later somebody may be reaching for a button. */
export const DAILY_WITHIN_MS = 500;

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
 * the app is in use (themes/daily.ts decides). Its parts are files of their own;
 * one that cannot be loaded costs a sentence, never the app.
 */
export function ThemeStudioHost() {
  const { theme, custom, setTheme, setCustomTheme, previewTheme } = useTheme();
  const [open, setOpen] = useState<{ shuffle: boolean; make: boolean } | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [parts, setParts] = useState<{ studio?: Studio; bar?: Bar }>({});
  const [trouble, setTrouble] = useState(false);

  useEffect(() => eventBus.on('open-themes', ({ shuffle, make }) => {
    loadStudio().then(([studio, bar]) => {
      setParts({ studio, bar });
      setNote(null);
      setOpen({ shuffle: !!shuffle, make: !!make });
    }, (err) => {
      console.log('Themes could not be loaded:', err);
      setTrouble(true);
    });
  }), []);

  const latest = useRef({ theme, custom, setTheme, setCustomTheme, open });
  latest.current = { theme, custom, setTheme, setCustomTheme, open };

  /** Called when the app is opened: started, or shown again after having been hidden. */
  const opened = useCallback(async () => {
    if (!dailyOn()) return;
    const since = performance.now();
    const watch = watchTouch();
    /** Asked again right before the change: loading takes time, and the app is in use by then. */
    const still = () => !watch.touched() && performance.now() - since < DAILY_WITHIN_MS && !decisionOpen() && !latest.current.open && document.visibilityState !== 'hidden';
    try {
      const [daily, kept] = await loadDailyCode();
      const state = daily.loadDaily();
      const visit = daily.isNewVisit();
      daily.markSeen();
      if (!state.on || !visit) return;
      const today = daily.localDay();
      const due = daily.dailyDue(state.day, today);
      if (due === 'wait') return;
      if (due === 'reset') return daily.saveDaily({ ...state, day: today });
      const [bar] = await Promise.all([loadBar(), loadCompiler()]);
      // Not now means: at the next opening. The day has not had its change yet.
      if (!still()) return;
      const { theme: id, custom: spec } = latest.current;
      const next = daily.dailyTheme(state, today, kept.loadKept(), id);
      if (!(await latest.current.setCustomTheme(next))) return;
      daily.saveDaily({ ...state, day: today });
      setParts((p) => ({ ...p, bar }));
      setNote({
        name: `Today: ${next.name}`, text: next.description, say: `New look. Today: ${next.name}. ${next.description}`,
        other: { label: 'Undo', act: () => { void (spec ? latest.current.setCustomTheme(spec) : latest.current.setTheme(id as ThemeId)); } },
        main: { label: 'Keep', act: next.seed === undefined || !next.id.startsWith('e-') ? undefined : () => {
          const { result, spec: mine } = kept.keepTheme(next);
          void latest.current.setCustomTheme(mine);
          if (result === 'kept' || result === 'already') return;
          const text = result === 'full' ? `Yours is full (${kept.MAX_KEPT}). It stays your theme until the next change.` : 'It could not be saved: there is no room left on this device.';
          return { name: `Not kept: ${next.name}`, text, say: text, other: { label: 'Themes', act: () => eventBus.emit('open-themes', {}) }, main: { label: 'OK' } };
        } },
      });
    } catch (err) {
      console.log('No new look today:', err);
    } finally {
      watch.stop();
    }
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void opened();
    }
    const seen = () => { if (dailyOn()) void loadDailyCode().then(([d]) => d.markSeen(), () => undefined); };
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

  // The last start ended while a living background was starting: say so once, in a quiet moment.
  useEffect(() => {
    let stop = () => {};
    let gone = false;
    void checkLastStart().then(async () => {
      if (!untold()) return;
      const bar = await loadBar();
      if (gone) return;
      const show = () => {
        if (latest.current.open) { stop = whenCalm(show, 2000); return; }
        told();
        setParts((p) => ({ ...p, bar }));
        setNote({
          name: 'Living background stopped', text: 'The app ended while it was starting. It stands still now.',
          say: 'The living background was stopped, because the app ended while it was starting.',
          other: { label: 'Turn on again', act: resumeScenes }, main: { label: 'OK' },
        });
      };
      stop = whenCalm(show, 2000);
    }).catch((err) => console.log('Themes:', err));
    return () => { gone = true; stop(); };
  }, []);

  const close = useCallback(() => setOpen(null), []);
  const onKept = useCallback((n: { name: string; text: string; undo: () => void }) => setNote({
    name: `Kept ${n.name}`, text: n.text, say: `Kept ${n.name}. ${n.text}`,
    other: { label: 'Undo', act: n.undo }, main: { label: 'OK' }, leaves: 8000,
  }), []);
  const onTrouble = useCallback(() => setTrouble(true), []);
  const broken = () => {
    setOpen(null);
    setNote(null);
    setTrouble(true);
    void previewTheme(null);
  };
  const { studio, bar } = parts;
  return (
    <>
      {open && studio && (
        <ThemeBoundary onError={broken}>
          <studio.ThemeStudio shuffle={open.shuffle} make={open.make} onClose={close} onKept={onKept} onTrouble={onTrouble} />
        </ThemeBoundary>
      )}
      {note && bar && !open && (
        <ThemeBoundary onError={() => setNote(null)}>
          <bar.ThemeNote key={note.name} {...note} onDone={(next) => setNote(next ?? null)} />
        </ThemeBoundary>
      )}
      {trouble && (
        <ConfirmDialog title="Themes could not be loaded" confirmLabel="Reload" onClose={() => setTrouble(false)} onConfirm={() => location.reload()}
          message="Your theme stays as it is. If the app was updated while this page was open, a reload helps. If you are offline, try again later." />
      )}
    </>
  );
}
