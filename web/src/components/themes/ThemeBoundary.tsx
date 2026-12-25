import { Component, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { loadPart } from '../../utils/loadPart';

/** A mistake in the theme screens ends here and not on the app's error page. `onError` puts away what broke. */
export class ThemeBoundary extends Component<{ onError?: (err: unknown) => void; fallback?: ReactNode; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  componentDidCatch(err: unknown) {
    console.log('Themes stopped:', err);
    this.props.onError?.(err);
  }
  render() {
    return this.state.broken ? (this.props.fallback ?? null) : this.props.children;
  }
}

const load = () => loadPart(() => import('./ThemeSection')).then((m) => m.ThemeSection);

/** The Theme part of Settings. Without it the rest of Settings still works. */
export function ThemeSectionPart() {
  const [part, setPart] = useState<{ View: ComponentType } | 'loading' | 'missing'>('loading');
  useEffect(() => {
    let gone = false;
    load().then((View) => { if (!gone) setPart({ View }); }, (err) => {
      console.log('Theme settings could not be loaded:', err);
      if (!gone) setPart('missing');
    });
    return () => { gone = true; };
  }, []);
  const missing = (
    <div className="settings-card settings-card-row" role="status">
      <span className="settings-card-label">Themes could not be loaded. If the app was updated, reload it.</span>
      <button type="button" className="settings-toggle-btn" onClick={() => location.reload()}>Reload</button>
    </div>
  );
  if (part === 'missing') return missing;
  // About its height, so what is below does not jump.
  if (part === 'loading') return <div style={{ minHeight: 230 }} />;
  return <ThemeBoundary fallback={missing}><part.View /></ThemeBoundary>;
}
