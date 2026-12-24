import type { FlairLevel, ThemePreset } from '../../context/ThemeContext';
import { tagsOf, type Filter } from '../../themes/endless';
import type { ThemeSpec } from '../../themes/spec';

/** Anything the gallery can show and try: a classic theme (CSS) or a spec. */
export type Look =
  | { kind: 'classic'; id: string; name: string; description: string }
  | { kind: 'spec'; id: string; name: string; description: string; spec: ThemeSpec };

export const specLook = (spec: ThemeSpec): Look => ({ kind: 'spec', id: spec.id, name: spec.name, description: spec.description, spec });
export const classicLook = (p: ThemePreset): Look => ({ kind: 'classic', id: p.id, name: p.name, description: p.description });


export const tagsOfLook = (l: Look): readonly Filter[] => (l.kind === 'spec' ? tagsOf(l.spec) : ['dark']);

/** Whether a scene moves on this device: not with Flair off, and never with reduced motion. */
export const canMove = (flair: FlairLevel, reduced: boolean): boolean => flair !== 'off' && !reduced;
