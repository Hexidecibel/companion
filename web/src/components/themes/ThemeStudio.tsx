import '../../styles/theme-gallery.css';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { THEME_PRESETS, useTheme, type ThemeId } from '../../context/ThemeContext';
import { useBackLayer } from '../../hooks/useBackLayer';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { BACK_LEVEL } from '../../services/backStack';
import { EndlessFeed, FILTERS, themeLike, type Filter } from '../../themes/endless';
import { themeCode } from '../../themes/code';
import { keepTheme, keptId, loadKept, MAX_KEPT, removeKept, renameKept, replaceKept, restoreKept } from '../../themes/kept';
import { LIGHT, PRESETS, SHOWPIECES, STYLED } from '../../themes/presets';
import { MAX_NAME, type ThemeSpec } from '../../themes/spec';
import { coverScene } from '../../themes/scene';
import { scenesPaused } from '../../themes/sceneGuard';
import { copyToClipboard } from '../../utils/clipboard';
import { eventBus } from '../../utils/eventBus';
import { PromptDialog } from '../PromptDialog';
import { ThemeAdjust } from './ThemeAdjust';
import { ThemeBar } from './ThemeBar';
import { ThemeGallery, type GallerySection } from './ThemeGallery';
import { ThemeMaker } from './ThemeMaker';
import { canMove, classicLook, specLook, tagsOfLook, type Look } from './look';

/** What is on the whole app now, unsaved. */
interface Trying {
  look: Look;
  /** Place in the gallery: all sections, then the endless row. "Next" goes on from here. */
  index: number;
  /** "More like this": the theme the row of neighbours started from, and how many were shown. */
  like?: { base: ThemeSpec; n: number };
  /** From "Make a theme": the few to flip through instead of the gallery. */
  set?: { specs: ThemeSpec[]; at: number };
}

interface ThemeStudioProps {
  /** Straight into flipping through themes instead of the gallery. */
  shuffle: boolean;
  /** Straight into "Make a theme". */
  make: boolean;
  onClose: () => void;
  /** Something was kept: say so and offer to undo it. */
  onKept: (note: { name: string; text: string; undo: () => void }) => void;
  /** A theme could not be loaded; what is on screen stays. */
  onTrouble: () => void;
}

const START = () => Math.floor(Math.random() * 0xffffffff);

/**
 * Gallery and try-on. Trying only shows a theme (previewTheme): nothing is
 * saved before Keep, so closing, a reload or a crash brings the old one back.
 */
export function ThemeStudio({ shuffle, make, onClose, onKept, onTrouble }: ThemeStudioProps) {
  const { theme, custom, setTheme, setCustomTheme, previewTheme, flair } = useTheme();
  const reduced = useReducedMotion();
  const [start] = useState(START);
  const [filters, setFilters] = useState<Filter[]>([]);
  const feed = useMemo(() => new EndlessFeed(start, filters), [start, filters]);
  const [kept, setKept] = useState(loadKept);
  const [trying, setTrying] = useState<Trying | null>(null);
  const [past, setPast] = useState<Trying[]>([]);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [renaming, setRenaming] = useState<Look | null>(null);
  const [making, setMaking] = useState(make);
  const [adjusting, setAdjusting] = useState<{ spec: ThemeSpec; done: (spec: ThemeSpec) => void } | null>(null);
  const [tried, setTried] = useState<number | null>(null);
  /** Why Keep did not work, on the bar. */
  const [problem, setProblem] = useState<string | null>(null);

  const sections = useMemo<GallerySection[]>(() => {
    const fits = (l: Look) => filters.every((f) => tagsOfLook(l).includes(f));
    const remove = (look: Look) => {
      const gone = removeKept(look.id);
      setKept(loadKept());
      if (gone) {
        setToast({ text: `Removed ${look.name}`, undo: () => { restoreKept(gone); setKept(loadKept()); setToast(null); } });
      }
    };
    const copy = async (spec: ThemeSpec) => {
      await copyToClipboard(themeCode(spec));
      setToast({ text: `Code for ${spec.name} copied. Paste it under Make one, on any device.` });
    };
    const inUse = (id: string) => id === theme;
    const adjust = (old: ThemeSpec) => { setFocusIndex(null); setAdjusting({ spec: old, done: (next) => {
      const spec = replaceKept(old.id, next);
      if (!spec) { setToast({ text: 'The change could not be saved.' }); return; }
      if (inUse(old.id)) void setCustomTheme(spec);
      setKept(loadKept());
      setToast({ text: `Changed ${spec.name}`, undo: () => {
        // Back in its own place; entries that look the same are none of its business.
        const back = replaceKept(spec.id, old);
        if (back && inUse(old.id)) void setCustomTheme(back);
        setKept(loadKept());
        setToast(back ? null : { text: 'That could not be undone.' });
      } });
    } }); };
    const list: GallerySection[] = [
      {
        id: 'yours', title: 'Yours', text: `Kept on this device, ${kept.length} of ${MAX_KEPT}.`, looks: kept.map(specLook),
        tools: (look, tab) => (
          <>
            <button type="button" tabIndex={tab} aria-label={`Adjust ${look.name}`} onClick={() => { if (look.kind === 'spec') adjust(look.spec); }}>Adjust</button>
            <button type="button" tabIndex={tab} aria-label={`Copy the code of ${look.name}`} onClick={() => { if (look.kind === 'spec') void copy(look.spec); }}>Copy code</button>
            <button type="button" tabIndex={tab} aria-label={`Rename ${look.name}`} onClick={() => setRenaming(look)}>Rename</button>
            <button type="button" tabIndex={tab} aria-label={`Remove ${look.name}`} onClick={() => remove(look)}>Remove</button>
          </>
        ),
      },
      { id: 'show', title: 'Showpieces', text: scenesPaused() ? 'Living backgrounds, standing still since one stopped the app. Settings turns them on again.' : 'Living backgrounds.', looks: SHOWPIECES.map(specLook) },
      { id: 'styled', title: 'Styled', text: 'Fonts, corners and textures change too.', looks: STYLED.map(specLook) },
      { id: 'light', title: 'Light', text: 'For bright rooms and daytime.', looks: LIGHT.map(specLook) },
      { id: 'classic', title: 'Classic', text: 'The six you know.', looks: THEME_PRESETS.map(classicLook) },
    ];
    return list.map((s) => ({ ...s, looks: s.looks.filter(fits) }));
  }, [kept, filters, theme, setCustomTheme]);
  const hand = useMemo(() => sections.flatMap((s) => s.looks), [sections]);
  const lookAt = useCallback((i: number): Look => (i < hand.length ? hand[i] : specLook(feed.get(i - hand.length).spec)), [hand, feed]);

  // The last wish wins when somebody flips fast.
  const turn = useRef(0);
  const shown = useRef<Trying | null>(null);
  const show = useCallback(async (next: Trying, back = false) => {
    const mine = ++turn.current;
    const ok = await previewTheme(next.look.kind === 'classic' ? next.look.id : next.look.spec);
    if (mine !== turn.current) return;
    if (!ok) {
      onTrouble();
      if (shuffle && !shown.current) onClose();
      return;
    }
    setProblem(null);
    const now = shown.current;
    if (now && !back) setPast((p) => [...p.slice(-30), now]);
    shown.current = next;
    setTrying(next);
  }, [previewTheme, shuffle, onTrouble, onClose]);

  const tryAt = useCallback((index: number) => {
    if (!trying) {
      setPast([]);
      eventBus.emit('go-dashboard');
    }
    void show({ look: lookAt(index), index });
  }, [trying, show, lookAt]);

  const trySet = (specs: ThemeSpec[], at: number) => {
    if (!trying) {
      setPast([]);
      eventBus.emit('go-dashboard');
    }
    void show({ look: specLook(specs[at]), index: -1, set: { specs, at } });
  };
  const next = () => {
    if (!trying) return;
    const { set } = trying;
    if (set) trySet(set.specs, (set.at + 1) % set.specs.length);
    else tryAt(trying.index + 1);
  };

  const moreLikeThis = () => {
    if (!trying) return;
    const { look } = trying;
    // A classic theme is no spec: start from one with its colours.
    const base = trying.like?.base ?? (look.kind === 'spec' ? look.spec : classicSpec(look.id));
    const n = trying.like ? trying.like.n + 1 : 0;
    void show({ look: specLook(themeLike(base, n)), index: trying.index, like: { base, n }, set: trying.set });
  };

  const previous = () => {
    const last = past[past.length - 1];
    if (!last) return;
    setPast((p) => p.slice(0, -1));
    void show(last, true);
  };

  const backToMine = useCallback(() => {
    turn.current++;
    void previewTheme(null);
    if (trying?.set) setTried(trying.set.at);
    else setFocusIndex(trying?.index ?? null);
    shown.current = null;
    setTrying(null);
    if (shuffle) onClose();
  }, [previewTheme, trying, shuffle, onClose]);

  const keptRef = useRef(false);
  const keep = async (look: Look) => {
    const before = custom ?? theme;
    const undoTheme = () => { void (typeof before === 'string' ? setTheme(before as ThemeId) : setCustomTheme(before)); };
    turn.current++;
    // The theme first, then the list: what cannot be saved must not be announced.
    const own = look.kind === 'spec' && !PRESETS.some((p) => p.id === look.id);
    const chosen = look.kind === 'classic' ? null : own ? { ...look.spec, id: loadKept().find((s) => keptId(s) === keptId(look.spec))?.id ?? keptId(look.spec) } : look.spec;
    const ok = chosen ? await setCustomTheme(chosen) : setTheme(look.id as ThemeId);
    if (!ok) {
      const text = 'Not saved: there is no room left on this device. Your old theme stays.';
      setProblem(text);
      return;
    }
    keptRef.current = true;
    if (!own) {
      onKept({ name: look.name, text: 'Your theme now', undo: undoTheme });
    } else {
      const { result, spec } = keepTheme(look.spec);
      const text = result === 'full' ? `Your theme now. Yours is full (${MAX_KEPT}), so it is not in the list.`
        : result === 'failed' ? 'Your theme now, but the list could not be saved.' : 'Your theme now. You find it again under Yours.';
      onKept({ name: spec.name, text, undo: () => { if (result === 'kept') removeKept(spec.id); undoTheme(); } });
    }
    onClose();
  };

  // Gone without Keep, for whatever reason: the saved theme comes back.
  const restore = useRef(previewTheme);
  restore.current = previewTheme;
  useEffect(() => () => {
    if (shown.current && !keptRef.current) void restore.current(null);
  }, []);

  const shuffled = useRef(false);
  useEffect(() => {
    if (!shuffle || shuffled.current) return;
    shuffled.current = true;
    tryAt(hand.length);
  }, [shuffle, tryAt, hand.length]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  // Android back. While a theme is tried the app itself comes first (close a chat, a menu), then the bar.
  const inGallery = !trying && !shuffle;
  const closeMaker = make ? onClose : () => setMaking(false);
  const closeTop = adjusting ? () => setAdjusting(null) : making ? closeMaker : onClose;
  useBackLayer(inGallery, closeTop);
  // The gallery covers the whole app: a living background rests meanwhile.
  useEffect(() => {
    if (!inGallery) return;
    coverScene(true);
    return () => coverScene(false);
  }, [inGallery]);
  useBackLayer(!!trying, backToMine, BACK_LEVEL.screen);
  const closeTopRef = useRef(closeTop);
  closeTopRef.current = closeTop;
  // Browser back closes the gallery through the same signal as the other full-screen panels.
  useEffect(() => {
    if (!inGallery) return;
    document.body.dataset.overlay = 'true';
    const off = eventBus.on('close-overlay', () => closeTopRef.current());
    return () => { off(); document.body.dataset.overlay = ''; };
  }, [inGallery]);

  const barKeys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !trying) return;
    const go = { ArrowRight: next, ArrowLeft: previous, Escape: backToMine }[e.key];
    if (!go) return;
    e.preventDefault();
    e.stopPropagation();
    go();
  };

  const offer = canMove(flair, reduced) ? FILTERS : FILTERS.filter((f) => f !== 'moving');
  return (
    <>
      {!shuffle && !make && (
        <ThemeGallery sections={sections} feed={feed} filters={filters} offer={offer} onFilters={setFilters} current={theme} onTry={tryAt}
          onShuffle={() => tryAt(hand.length + Math.floor(feed.length / 2))} onMake={() => { setFocusIndex(null); setMaking(true); }} onClose={onClose} away={!!trying || making || !!adjusting} focusIndex={focusIndex}>
          {toast && (
            <div className="tg-toast" role="status">
              <span>{toast.text}</span>
              {toast.undo && <button type="button" className="tg-action" onClick={toast.undo}>Undo</button>}
            </div>
          )}
        </ThemeGallery>
      )}
      {making && (
        <ThemeMaker away={!!trying || !!adjusting} onTry={trySet} tried={tried} problem={trying ? null : problem} onKeep={(spec) => { void keep(specLook(spec)); }}
          onAdjust={(spec, done) => setAdjusting({ spec, done })} onClose={closeMaker} />
      )}
      {adjusting && !trying && (
        <ThemeAdjust spec={adjusting.spec} onClose={() => setAdjusting(null)} onDone={(spec) => { setAdjusting(null); adjusting.done(spec); }} />
      )}
      {renaming && (
        <PromptDialog title="Rename theme" label={`Name (at most ${MAX_NAME} characters)`} initialValue={renaming.name} submitLabel="Rename"
          onSubmit={(name) => {
            renameKept(renaming.id, name);
            const list = loadKept();
            setKept(list);
            // In use as well: Settings and the bar show the name of the saved copy.
            const mine = renaming.id === theme && list.find((s) => s.id === theme);
            if (mine) void setCustomTheme(mine);
          }} onClose={() => setRenaming(null)} />
      )}
      {trying && (
        <ThemeBar label="Trying a theme" name={trying.look.name} text={problem ?? trying.look.description} alert={!!problem} focus onKeyDown={barKeys}
          say={problem ?? `Trying ${trying.look.name}. ${trying.look.description}. Not saved yet.`}
          before={<button type="button" className="tb-prev" onClick={previous} disabled={!past.length} aria-label="Previous theme">&lsaquo;</button>}>
          <button type="button" className="tg-action" onClick={backToMine}>{trying.set ? 'Back' : 'Back to mine'}</button>
          <button type="button" className="tg-action" onClick={moreLikeThis}>More like this</button>
          {(!trying.set || trying.set.specs.length > 1) && <button type="button" className="tg-action" data-first onClick={next}>Next</button>}
          <button type="button" className="tg-action tg-action--main" data-first={trying.set?.specs.length === 1 ? '' : undefined} onClick={() => { void keep(trying.look); }}>Keep</button>
        </ThemeBar>
      )}
    </>
  );
}

/** A spec with the colours of a classic theme, only as a start for "More like this". */
function classicSpec(id: string): ThemeSpec {
  const p = THEME_PRESETS.find((t) => t.id === id) ?? THEME_PRESETS[0];
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => { const v = css.getPropertyValue(name).trim(); return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback; };
  const base = PRESETS.find((s) => s.id === 'nebula')!;
  return {
    ...base, id: `x-${p.id}`, name: p.name, texture: 'none', textureStrength: 0, corners: 'soft', font: 'system',
    colors: {
      bg: read('--bg-primary', base.colors.bg), surface: read('--bg-secondary', base.colors.surface), text: read('--text-primary', base.colors.text),
      accent: p.accentColor, accent2: p.secondaryColor, spark: read('--flair-spark', base.colors.spark),
    },
  };
}
