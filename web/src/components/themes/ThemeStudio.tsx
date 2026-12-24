import '../../styles/theme-gallery.css';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { THEME_PRESETS, useTheme, type ThemeId } from '../../context/ThemeContext';
import { useBackLayer } from '../../hooks/useBackLayer';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { BACK_LEVEL } from '../../services/backStack';
import { EndlessFeed, FILTERS, themeLike, type Filter } from '../../themes/endless';
import { keepTheme, loadKept, MAX_KEPT, removeKept, renameKept, restoreKept } from '../../themes/kept';
import { LIGHT, PRESETS, SHOWPIECES, STYLED } from '../../themes/presets';
import { MAX_NAME, type ThemeSpec } from '../../themes/spec';
import { coverScene } from '../../themes/scene';
import { eventBus } from '../../utils/eventBus';
import { PromptDialog } from '../PromptDialog';
import { ThemeBar } from './ThemeBar';
import { ThemeGallery, type GallerySection } from './ThemeGallery';
import { canMove, classicLook, specLook, tagsOfLook, type Look } from './look';

/** What is on the whole app now, unsaved. */
interface Trying {
  look: Look;
  /** Place in the gallery: all sections, then the endless row. "Next" goes on from here. */
  index: number;
  /** "More like this": the theme the row of neighbours started from, and how many were shown. */
  like?: { base: ThemeSpec; n: number };
}

export interface KeptNote { name: string; text: string; undo: () => void }

interface ThemeStudioProps {
  /** Straight into flipping through themes instead of the gallery. */
  shuffle: boolean;
  onClose: () => void;
  /** Something was kept: say so and offer to undo it. */
  onKept: (note: KeptNote) => void;
}

const START = () => Math.floor(Math.random() * 0xffffffff);

/**
 * Gallery and try-on. Trying only shows a theme (previewTheme): nothing is
 * saved before Keep, so closing, a reload or a crash brings the old one back.
 */
export function ThemeStudio({ shuffle, onClose, onKept }: ThemeStudioProps) {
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

  const sections = useMemo<GallerySection[]>(() => {
    const fits = (l: Look) => filters.every((f) => tagsOfLook(l).includes(f));
    const remove = (look: Look) => {
      const gone = removeKept(look.id);
      setKept(loadKept());
      if (gone) {
        setToast({ text: `Removed ${look.name}`, undo: () => { restoreKept(gone); setKept(loadKept()); setToast(null); } });
      }
    };
    const list: GallerySection[] = [
      {
        id: 'yours', title: 'Yours', text: `Kept on this device, ${kept.length} of ${MAX_KEPT}.`, looks: kept.map(specLook),
        tools: (look, tab) => (
          <>
            <button type="button" tabIndex={tab} aria-label={`Rename ${look.name}`} onClick={() => setRenaming(look)}>Rename</button>
            <button type="button" tabIndex={tab} aria-label={`Remove ${look.name}`} onClick={() => remove(look)}>Remove</button>
          </>
        ),
      },
      { id: 'show', title: 'Showpieces', text: 'Living backgrounds.', looks: SHOWPIECES.map(specLook) },
      { id: 'styled', title: 'Styled', text: 'Fonts, corners and textures change too.', looks: STYLED.map(specLook) },
      { id: 'light', title: 'Light', text: 'For bright rooms and daytime.', looks: LIGHT.map(specLook) },
      { id: 'classic', title: 'Classic', text: 'The six you know.', looks: THEME_PRESETS.map(classicLook) },
    ];
    return list.map((s) => ({ ...s, looks: s.looks.filter(fits) }));
  }, [kept, filters]);
  const hand = useMemo(() => sections.flatMap((s) => s.looks), [sections]);
  const lookAt = useCallback((i: number): Look => (i < hand.length ? hand[i] : specLook(feed.get(i - hand.length).spec)), [hand, feed]);

  // The last wish wins when somebody flips fast.
  const turn = useRef(0);
  const shown = useRef<Trying | null>(null);
  const show = useCallback(async (next: Trying, back = false) => {
    const mine = ++turn.current;
    const ok = await previewTheme(next.look.kind === 'classic' ? next.look.id : next.look.spec);
    if (!ok || mine !== turn.current) return;
    const now = shown.current;
    if (now && !back) setPast((p) => [...p.slice(-30), now]);
    shown.current = next;
    setTrying(next);
  }, [previewTheme]);

  const tryAt = useCallback((index: number) => {
    if (!trying) {
      setPast([]);
      eventBus.emit('go-dashboard');
    }
    void show({ look: lookAt(index), index });
  }, [trying, show, lookAt]);

  const moreLikeThis = () => {
    if (!trying) return;
    const { look } = trying;
    // A classic theme is no spec: start from one with its colours.
    const base = trying.like?.base ?? (look.kind === 'spec' ? look.spec : classicSpec(look.id));
    const n = trying.like ? trying.like.n + 1 : 0;
    void show({ look: specLook(themeLike(base, n)), index: trying.index, like: { base, n } });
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
    setFocusIndex(trying?.index ?? null);
    shown.current = null;
    setTrying(null);
    if (shuffle) onClose();
  }, [previewTheme, trying, shuffle, onClose]);

  const keptRef = useRef(false);
  const keep = async () => {
    if (!trying) return;
    const { look } = trying;
    const before = custom ?? theme;
    const undoTheme = () => { void (typeof before === 'string' ? setTheme(before as ThemeId) : setCustomTheme(before)); };
    turn.current++;
    keptRef.current = true;
    if (look.kind === 'classic') {
      setTheme(look.id as ThemeId);
      onKept({ name: look.name, text: 'Your theme now', undo: undoTheme });
    } else if (PRESETS.some((p) => p.id === look.id)) {
      await setCustomTheme(look.spec);
      onKept({ name: look.name, text: 'Your theme now', undo: undoTheme });
    } else {
      const { result, spec } = keepTheme(look.spec);
      await setCustomTheme(spec);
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
  useBackLayer(inGallery, onClose);
  // The gallery covers the whole app: a living background rests meanwhile.
  useEffect(() => {
    if (!inGallery) return;
    coverScene(true);
    return () => coverScene(false);
  }, [inGallery]);
  useBackLayer(!!trying, backToMine, BACK_LEVEL.screen);
  // Browser back closes the gallery through the same signal as the other full-screen panels.
  useEffect(() => {
    if (!inGallery) return;
    document.body.dataset.overlay = 'true';
    const off = eventBus.on('close-overlay', onClose);
    return () => { off(); document.body.dataset.overlay = ''; };
  }, [inGallery, onClose]);

  const barKeys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !trying) return;
    const go = { ArrowRight: () => tryAt(trying.index + 1), ArrowLeft: previous, Escape: backToMine }[e.key];
    if (!go) return;
    e.preventDefault();
    e.stopPropagation();
    go();
  };

  const offer = canMove(flair, reduced) ? FILTERS : FILTERS.filter((f) => f !== 'moving');
  return (
    <>
      {!shuffle && (
        <ThemeGallery sections={sections} feed={feed} filters={filters} offer={offer} onFilters={setFilters} current={theme} onTry={tryAt}
          onShuffle={() => tryAt(hand.length + Math.floor(feed.length / 2))} onClose={onClose} away={!!trying} focusIndex={focusIndex}>
          {toast && (
            <div className="tg-toast" role="status">
              <span>{toast.text}</span>
              {toast.undo && <button type="button" className="tg-action" onClick={toast.undo}>Undo</button>}
            </div>
          )}
        </ThemeGallery>
      )}
      {renaming && (
        <PromptDialog title="Rename theme" label={`Name (at most ${MAX_NAME} characters)`} initialValue={renaming.name} submitLabel="Rename"
          onSubmit={(name) => { renameKept(renaming.id, name); setKept(loadKept()); }} onClose={() => setRenaming(null)} />
      )}
      {trying && (
        <ThemeBar label="Trying a theme" name={trying.look.name} text={trying.look.description} focus onKeyDown={barKeys}
          say={`Trying ${trying.look.name}. ${trying.look.description}. Not saved yet.`}
          before={<button type="button" className="tb-prev" onClick={previous} disabled={!past.length} aria-label="Previous theme">&lsaquo;</button>}>
          <button type="button" className="tg-action" onClick={backToMine}>Back to mine</button>
          <button type="button" className="tg-action" onClick={moreLikeThis}>More like this</button>
          <button type="button" className="tg-action" data-first onClick={() => tryAt(trying.index + 1)}>Next</button>
          <button type="button" className="tg-action tg-action--main" onClick={() => { void keep(); }}>Keep</button>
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
