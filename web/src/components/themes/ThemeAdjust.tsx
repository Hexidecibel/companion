import { useMemo, useState } from 'react';
import { fromLch, parseHex, toHex, toLch } from '../../themes/color';
import { BUBBLES, CORNERS, FONTS, MAX_NAME, MOTIONS, SCENES, TEXTURES, validateSpec, type FontId, type SceneId, type TextureId, type TextureStrength, type ThemeSpec } from '../../themes/spec';
import { ThemePicture } from './ThemeCard';
import { ThemeSheet } from './ThemeSheet';
import { specLook } from './look';

interface ThemeAdjustProps {
  spec: ThemeSpec;
  onDone: (spec: ThemeSpec) => void;
  onClose: () => void;
}

const FONT_NAMES: Record<FontId, string> = { system: 'Standard', mono: 'Typewriter', humanist: 'Warm', serif: 'Book', grotesk: 'Modern', rounded: 'Rounded' };
const TEXTURE_NAMES: Record<TextureId, string> = {
  none: 'Plain', aurora: 'Glow', grid: 'Grid', scanlines: 'Scanlines', grain: 'Grain', stars: 'Stars', contours: 'Contours', waves: 'Waves', halftone: 'Dots',
};
const SCENE_NAMES: Record<SceneId, string> = { blackhole: 'Black hole', chrome: 'Chrome', neonrain: 'Neon rain', borealis: 'Northern lights', deepsea: 'Deep sea', holo: 'Holo foil' };
const HUES: [number, string][] = [[12, 'Rose'], [28, 'Red'], [52, 'Orange'], [82, 'Gold'], [128, 'Lime'], [150, 'Green'], [180, 'Teal'], [215, 'Cyan'], [255, 'Blue'], [285, 'Indigo'], [310, 'Violet'], [345, 'Pink']];
const upper = (s: string) => s[0].toUpperCase() + s.slice(1);

function Choice<T extends string | number>({ label, options, value, name, onPick }: { label: string; options: readonly T[]; value: T; name: (v: T) => string; onPick: (v: T) => void }) {
  return (
    <div className="tg-choice" role="group" aria-label={label}>
      <h3>{label}</h3>
      <div className="tg-chips">
        {options.map((o) => (
          <button key={o} type="button" className={`tg-chip${o === value ? ' tg-chip--on' : ''}`} aria-pressed={o === value} onClick={() => onPick(o)}>{name(o)}</button>
        ))}
      </div>
    </div>
  );
}

/** A few parts of a theme to change by hand; the picture follows at once. Nothing is saved here. */
export function ThemeAdjust({ spec: given, onDone, onClose }: ThemeAdjustProps) {
  const [spec, setSpec] = useState(given);
  const [name, setName] = useState(given.name);
  const set = (part: Partial<ThemeSpec>) => setSpec((s) => validateSpec({ ...s, ...part }) ?? s);
  const swatches = useMemo(() => {
    const [l, c] = given.mode === 'dark' ? [0.74, 0.17] : [0.53, 0.18];
    return HUES.map(([h, label]) => ({ label, color: toHex(fromLch({ l, c, h })) }));
  }, [given.mode]);
  const behind = spec.scene && spec.mode === 'dark' ? spec.scene : spec.texture;
  const pickBehind = (v: TextureId | SceneId) => {
    if ((SCENES as readonly string[]).includes(v)) { set({ scene: v as SceneId }); return; }
    set({ scene: undefined, texture: v as TextureId, textureStrength: v === 'none' ? 0 : ((spec.textureStrength || 2) as TextureStrength) });
  };
  const accent = (color: string) => set({ colors: { ...spec.colors, accent: color } });
  const look = useMemo(() => specLook(spec), [spec]);
  const hueOf = (c: string) => toLch(parseHex(c)).h;
  const finished = validateSpec({ ...spec, name }) ?? { ...spec, name: given.name };

  return (
    <ThemeSheet title="Adjust" onClose={onClose}
      action={<button type="button" className="tg-action tg-action--main" onClick={() => onDone(finished)}>Done</button>}>
      <div className="tg-live"><span className="tg-frame"><ThemePicture look={look} /></span></div>
      <label className="tg-field"><span>Name</span>
        <input type="text" value={name} maxLength={MAX_NAME} autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="tg-choice" role="group" aria-label="Main colour">
        <h3>Main colour</h3>
        <div className="tg-chips">
          {swatches.map(({ label, color }) => (
            <button key={label} type="button" className="tg-swatch" style={{ backgroundColor: color }} aria-label={label} aria-pressed={spec.colors.accent === color} onClick={() => accent(color)} />
          ))}
          <label className="tg-own"><input type="color" value={spec.colors.accent} aria-label="Own colour" onChange={(e) => accent(e.target.value)} />Own</label>
        </div>
        {/* The compiler moves lightness until text can be read; only the hue is a promise. */}
        <p className="tg-note">Lighter or darker as needed, so that everything stays readable{Math.abs(hueOf(spec.colors.accent) - hueOf(given.colors.accent)) > 1 ? '. The other colours stay.' : '.'}</p>
      </div>
      <Choice label="Background" options={[...TEXTURES, ...(spec.mode === 'dark' ? SCENES : [])] as (TextureId | SceneId)[]} value={behind}
        name={(v) => TEXTURE_NAMES[v as TextureId] ?? SCENE_NAMES[v as SceneId]} onPick={pickBehind} />
      {behind === spec.texture && spec.texture !== 'none' && (
        <Choice label="Strength" options={[1, 2, 3]} value={spec.textureStrength} name={(v) => ['', 'Faint', 'Normal', 'Strong'][v]} onPick={(v) => set({ textureStrength: v as TextureStrength })} />
      )}
      <Choice label="Corners" options={CORNERS} value={spec.corners} name={upper} onPick={(corners) => set({ corners })} />
      <Choice label="Font" options={FONTS} value={spec.font} name={(f) => FONT_NAMES[f]} onPick={(font) => set({ font })} />
      <Choice label="Bubbles" options={BUBBLES} value={spec.bubbles} name={upper} onPick={(bubbles) => set({ bubbles })} />
      <Choice label="Motion" options={MOTIONS} value={spec.motion} name={upper} onPick={(motion) => set({ motion })} />
    </ThemeSheet>
  );
}
