import { memo, useEffect, useMemo, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { classicCardStyle, readyCard, requestCard, type CardStyle } from '../../themes/cards';
import type { Look } from './look';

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
    setLate(null);
    if (at || !spec) return;
    return requestCard(spec, flair, setLate);
  }, [at, spec, flair]);

  const style = at ?? late;
  if (!style) return <div className="tc tc--wait" style={{ backgroundColor: spec?.colors.bg }} aria-hidden="true" />;
  return (
    <div className="tc" data-classic={spec ? undefined : ''} style={style} aria-hidden="true">
      <div className="tc-head"><span className="tc-title">Companion</span><span className="tc-dot tc-dot--waiting" /></div>
      <div className="tc-body">
        <div className="tc-agent">Ready to ship?</div>
        <div className="tc-user">Yes, go</div>
        <div className="tc-row"><span className="tc-dot tc-dot--done" /><span className="tc-text">orchard</span><span className="tc-btn">Open</span></div>
      </div>
    </div>
  );
});
