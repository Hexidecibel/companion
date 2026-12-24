import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { EndlessFeed, FILTERS, OPPOSITES, type Filter } from '../../themes/endless';
import { focusables } from '../../utils/focusTrap';
import { ThemePicture } from './ThemeCard';
import { specLook, type Look } from './look';

export interface GallerySection {
  id: string;
  title: string;
  text?: string;
  looks: Look[];
  /** Buttons under each card (rename, remove). */
  tools?: (look: Look, tabIndex: number) => ReactNode;
}

interface ThemeGalleryProps {
  sections: GallerySection[];
  feed: EndlessFeed;
  filters: readonly Filter[];
  /** "Moving" only where something can move on this device. */
  offer: readonly Filter[];
  onFilters: (next: Filter[]) => void;
  /** Id of the theme in use. */
  current: string;
  /** `index` counts through all sections, then the endless row. */
  onTry: (index: number) => void;
  onShuffle: () => void;
  onMake: () => void;
  onClose: () => void;
  /** A theme is being tried: hidden, but it keeps its place. */
  away: boolean;
  /** The card that had focus when it went away, or where flipping ended. */
  focusIndex: number | null;
  children?: ReactNode;
}

const GAP = 12;
const CARD = 206;
const TOOLS = 74;
const TITLE = 58;
const MIN_WIDTH = 160;
/** Endless grows by this many. */
export const PAGE = 12;

interface Row { key: string; top: number; height: number; section: number; from: number; count: number; title: boolean }

/** Where every row stands. `section` = sections.length means endless. */
export function layoutRows(counts: { cards: number; tools: boolean }[], endless: number, columns: number): { rows: Row[]; height: number } {
  const rows: Row[] = [];
  let top = 0;
  let index = 0;
  [...counts, { cards: endless, tools: false }].forEach(({ cards, tools }, section) => {
    const last = section === counts.length;
    if (!cards && !last) return;
    rows.push({ key: `t${section}`, top, height: TITLE, section, from: index, count: 0, title: true });
    top += TITLE;
    for (let i = 0; i < cards; i += columns) {
      const height = CARD + (tools ? TOOLS : 0);
      rows.push({ key: `${section}-${i}`, top, height, section, from: index + i, count: Math.min(columns, cards - i), title: false });
      top += height + GAP;
    }
    index += cards;
  });
  return { rows, height: top + 24 };
}

/**
 * All themes: the sections, then a row without an end. Only the rows near the
 * window exist in the page. One tab stop; arrow keys move between the cards.
 */
export function ThemeGallery({ sections, feed, filters, offer, onFilters, current, onTry, onShuffle, onMake, onClose, away, focusIndex, children }: ThemeGalleryProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 390, height: 800 });
  const [scroll, setScroll] = useState(0);
  const [endless, setEndless] = useState(PAGE * 2);
  const [active, setActive] = useState(0);
  const wantFocus = useRef(false);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth || 390, height: el.clientHeight || 800 });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The keyboard starts here and goes back to where it came from.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>('.tg-close')?.focus({ preventScroll: true });
    return () => { if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);

  const inner = Math.min(size.width, 1180) - 32;
  const columns = Math.max(2, Math.floor((inner + GAP) / (MIN_WIDTH + (inner > 600 ? 30 : 0) + GAP)));
  const hand = useMemo(() => sections.flatMap((s) => s.looks), [sections]);
  const { rows, height } = useMemo(
    () => layoutRows(sections.map((s) => ({ cards: s.looks.length, tools: !!s.tools })), endless, columns),
    [sections, endless, columns],
  );
  const total = hand.length + endless;
  const lookAt = (i: number): Look => (i < hand.length ? hand[i] : specLook(feed.get(i - hand.length).spec));

  // A new filter: from the top, with a short row again.
  const first = useRef(feed);
  useEffect(() => {
    if (first.current === feed) return;
    first.current = feed;
    setEndless(PAGE * 2);
    setActive(0);
    if (box.current) box.current.scrollTop = 0;
    setScroll(0);
  }, [feed]);

  // Twelve more when the end comes near.
  useEffect(() => {
    if (scroll + size.height * 2.5 > height) setEndless((n) => n + PAGE);
  }, [scroll, size.height, height]);

  // Steps of 100 px: most scroll events change nothing here.
  const onScroll = useCallback(() => {
    const top = box.current?.scrollTop ?? 0;
    setScroll(Math.round(top / 100) * 100);
  }, []);

  const show = useCallback((index: number) => {
    const row = rows.find((r) => !r.title && index >= r.from && index < r.from + r.count);
    const el = box.current;
    if (!row || !el) return;
    if (row.top < el.scrollTop + 8) el.scrollTop = Math.max(0, row.top - TITLE);
    else if (row.top + row.height > el.scrollTop + el.clientHeight) el.scrollTop = row.top + row.height - el.clientHeight + GAP;
    setScroll(Math.round(el.scrollTop / 100) * 100);
  }, [rows]);

  // Back from trying: stand where the flipping ended.
  const wasAway = useRef(away);
  useEffect(() => {
    if (wasAway.current && !away && focusIndex !== null) {
      if (focusIndex >= total) setEndless(focusIndex - hand.length + PAGE);
      setActive(focusIndex);
      wantFocus.current = true;
    }
    wasAway.current = away;
  }, [away, focusIndex, total, hand.length]);

  useEffect(() => {
    if (!wantFocus.current || away || active >= total) return;
    show(active);
    const card = box.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!card) return; // its row comes with the next render
    wantFocus.current = false;
    card.focus({ preventScroll: true });
  });

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'Tab' && dialog.current) {
      const items = focusables(dialog.current).filter((el) => el.tabIndex >= 0);
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement === edge) {
        e.preventDefault();
        (e.shiftKey ? items[items.length - 1] : items[0]).focus();
      }
      return;
    }
    if (!(e.target as HTMLElement).dataset?.index || e.ctrlKey || e.metaKey || e.altKey) return;
    const row = rows.findIndex((r) => !r.title && active >= r.from && active < r.from + r.count);
    const step = (by: 1 | -1): number => {
      let i = row + by;
      while (rows[i]?.title) i += by;
      const to = rows[i];
      return to ? to.from + Math.min(active - rows[row].from, to.count - 1) : active;
    };
    const to = { ArrowRight: active + 1, ArrowLeft: active - 1, ArrowDown: step(1), ArrowUp: step(-1), Home: 0 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setActive(Math.max(0, Math.min(total - 1, to)));
    wantFocus.current = true;
  };

  const from = scroll - size.height * 0.75;
  const until = scroll + size.height * 1.75;
  // The row with the tab stop stays, or the keyboard would lose its place.
  const seen = rows.filter((r) => (r.top + r.height > from && r.top < until) || (!r.title && active >= r.from && active < r.from + r.count));

  const toggle = (f: Filter) => onFilters(filters.includes(f) ? filters.filter((x) => x !== f) : [...filters.filter((x) => !OPPOSITES[f].includes(x)), f]);

  return (
    <div className={`tg${away ? ' tg--away' : ''}`} ref={dialog} role="dialog" aria-modal="true" aria-label="Themes" data-focus-trap={away ? undefined : ''} onKeyDown={onKeyDown}>
      <div className="tg-top">
        <button type="button" className="tg-close" onClick={onClose} aria-label="Close themes">&larr;</button>
        <h2>Themes</h2>
        <button type="button" className="tg-action" onClick={onMake}>Make one</button>
        <button type="button" className="tg-action tg-action--main" onClick={onShuffle}>Surprise me</button>
      </div>
      <div className="tg-filters" role="group" aria-label="Show only">
        {FILTERS.filter((f) => offer.includes(f)).map((f) => (
          <button key={f} type="button" className={`tg-chip${filters.includes(f) ? ' tg-chip--on' : ''}`} aria-pressed={filters.includes(f)} onClick={() => toggle(f)}>
            {f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>
      <div className="tg-scroll" ref={box} onScroll={onScroll}>
        <p id="tg-help" className="sr-status">Arrow keys move between themes. Enter tries one on the whole app; nothing is saved until you choose Keep.</p>
        <div className="tg-space" style={{ height }}>
          {seen.map((r) => {
            const section = sections[r.section] as GallerySection | undefined;
            const place = { top: r.top, height: r.height };
            if (r.title) {
              return (
                <div key={r.key} className="tg-row tg-title" style={place}>
                  <h3>{section ? section.title : 'Endless'}</h3>
                  <p>{section ? section.text : 'New ones for as long as you scroll.'}</p>
                </div>
              );
            }
            return (
              <div key={r.key} className="tg-row" role="group" aria-label={section ? section.title : 'Endless'} style={{ ...place, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
                {Array.from({ length: r.count }, (_, k) => {
                  const index = r.from + k;
                  const look = lookAt(index);
                  const tab = index === active ? 0 : -1;
                  return (
                    <div key={look.id} className="tg-item">
                      <button type="button" className="tg-card" data-index={index} tabIndex={tab} aria-current={look.id === current ? 'true' : undefined} aria-describedby="tg-help"
                        aria-label={`${look.name}. ${look.description}${look.id === current ? '. In use' : ''}`}
                        onFocus={() => setActive(index)} onClick={() => { setActive(index); onTry(index); }}>
                        <span className="tg-frame"><ThemePicture look={look} /></span>
                        <span className="tg-name">{look.name}</span>
                        <span className="tg-desc">{look.id === current ? 'In use' : look.description}</span>
                      </button>
                      {section?.tools && <div className="tg-tools">{section.tools(look, tab)}</div>}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      {children}
    </div>
  );
}
