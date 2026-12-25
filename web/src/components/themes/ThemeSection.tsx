import '../../styles/theme-gallery.css';
import { useState } from 'react';
import { THEME_PRESETS, useTheme } from '../../context/ThemeContext';
import { loadDaily, saveDaily, setDailyOn } from '../../themes/daily';
import { loadKept } from '../../themes/kept';
import { resumeScenes } from '../../themes/scene';
import { scenesPaused } from '../../themes/sceneGuard';
import { eventBus } from '../../utils/eventBus';
import { ThemePicture } from './ThemeCard';
import { classicLook, specLook } from './look';

/** Settings: the theme in use, the way into the gallery, and "New look every day". */
export function ThemeSection() {
  const { theme, custom } = useTheme();
  const [daily, setDaily] = useState(loadDaily);
  const [paused, setPaused] = useState(scenesPaused);
  const look = custom ? specLook(custom) : classicLook(THEME_PRESETS.find((p) => p.id === theme) ?? THEME_PRESETS[0]);
  const from = (next: 'all' | 'kept') => { const s = { ...loadDaily(), from: next }; saveDaily(s); setDaily(s); };
  return (
    <>
      <div className="ts-now">
        <span className="tg-frame"><ThemePicture look={look} /></span>
        <div className="ts-side">
          <div><div className="ts-name">{look.name}</div><div className="ts-desc">{look.description}</div></div>
          <div className="ts-buttons">
            <button type="button" className="tg-action tg-action--main" onClick={() => eventBus.emit('open-themes', {})}>All themes</button>
            <button type="button" className="tg-action" onClick={() => eventBus.emit('open-themes', { shuffle: true })}>Surprise me</button>
            <button type="button" className="tg-action" onClick={() => eventBus.emit('open-themes', { make: true })}>Make a theme</button>
          </div>
        </div>
      </div>
      {paused && (
        <div className="settings-card settings-card-row ts-daily">
          <div className="settings-card-row-info">
            <span className="settings-card-label">Living backgrounds stand still</span>
            <span className="settings-card-detail">The app ended while one was starting.</span>
          </div>
          <button type="button" className="settings-toggle-btn" onClick={() => { resumeScenes(); setPaused(false); }}>Turn on</button>
        </div>
      )}
      <div className="settings-card settings-card-row ts-daily">
        <div className="settings-card-row-info">
          <span className="settings-card-label" id="daily-look">New look every day</span>
        </div>
        <button type="button" role="switch" aria-checked={daily.on} aria-labelledby="daily-look" className={`settings-toggle-btn ${daily.on ? 'active' : ''}`} onClick={() => setDaily(setDailyOn(!daily.on))}>
          {daily.on ? 'On' : 'Off'}
        </button>
      </div>
      {daily.on && (
        <>
          <div className="flair-seg" role="group" aria-label="New looks come from">
            <button type="button" className={`flair-seg-btn${daily.from === 'all' ? ' active' : ''}`} aria-pressed={daily.from === 'all'} onClick={() => from('all')}>Everything</button>
            <button type="button" className={`flair-seg-btn${daily.from === 'kept' ? ' active' : ''}`} aria-pressed={daily.from === 'kept'} onClick={() => from('kept')}>Only mine</button>
          </div>
          <p className="settings-flair-note">
            {daily.from === 'kept' && !loadKept().length ? 'You have not kept any theme yet, so it picks from everything. ' : ''}
            Changes when you first open the app on a new day, starting tomorrow. You can take it back.
          </p>
        </>
      )}
    </>
  );
}
