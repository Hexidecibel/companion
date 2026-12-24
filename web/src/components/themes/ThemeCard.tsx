import { memo, useEffect, useMemo, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { scenesPaused } from '../../themes/sceneGuard';
import { loadPart } from '../../utils/loadPart';
import { classicCardStyle, readyCard, requestCard, type CardStyle } from '../../themes/cards';
import type { ThemeSpec } from '../../themes/spec';
import type { Look } from './look';

/** The scene of a theme as a still picture; null while it is drawn, and for good where there is no WebGL. */
function useStill(spec: ThemeSpec | null): string | null {
  const [still, setStill] = useState<string | null>(null);
  useEffect(() => {
    if (!spec?.scene || scenesPaused()) { setStill(null); return; }
    let cancel: (() => void) | null = null;
    let gone = false;
    loadPart(() => import('../../themes/scenes/still')).then((m) => {
      if (gone) return;
      const url = m.readyStill(spec);
      if (url) setStill(url);
      else cancel = m.requestStill(spec, setStill);
    }, () => undefined);
    return () => { gone = true; cancel?.(); };
  }, [spec]);
  return still;
}

/**
 * A small still picture of the app in a theme: header, two bubbles, a status
 * dot, a button. The theme's variables sit on the card alone. Decoration only:
 * whoever uses it gives the name to screen readers.
 */
export const ThemePicture = memo(function ThemePicture({ look }: { look: Look }) {
  const { flair } = useTheme();
  const spec = look.kind === 'spec' ? look.spec : null;
  const at = useMemo<CardStyle | null>(() => (spec ? readyCard(spec, flair) : classicCardStyle(look.id, flair)), [spec, look.id, flair]);
  const [late, setLate] = useState<CardStyle | null>(null);
  useEffect(() => {
    // Until the new one is ready the last one stays: no blinking while a theme is adjusted.
    if (at) setLate(at);
    if (at || !spec) return;
    return requestCard(spec, flair, setLate);
  }, [at, spec, flair]);

  const still = useStill(spec);
  const style = at ?? late;
  if (!style) return <div className="tc tc--wait" style={{ backgroundColor: spec?.colors.bg }} aria-hidden="true" />;
  return (
    <div className={`tc${spec?.scene ? ' tc--scene' : ''}`} data-classic={spec ? undefined : ''} style={still ? { ...style, backgroundImage: `url(${still})`, backgroundSize: 'cover' } : style} aria-hidden="true">
      <div className="tc-head"><span className="tc-title">Companion</span><span className="tc-dot tc-dot--waiting" /></div>
      <div className="tc-body">
        <div className="tc-agent">Ready to ship?</div>
        <div className="tc-user">Yes, go</div>
        <div className="tc-row"><span className="tc-dot tc-dot--done" /><span className="tc-text">orchard</span><span className="tc-btn">Open</span></div>
      </div>
    </div>
  );
});
