// @vitest-environment node
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { TAIL } from '../../themes/scenes/common';

/** What the page looks like is checked in a browser (bin/theme-shots); these rules are too easy to lose without one. */
function styleOf(file: string, selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  postcss.parse(readFileSync(`src/styles/${file}`, 'utf8')).walkRules((r) => {
    if (r.parent?.type === 'root' && r.selectors.some((s) => s.replace(/\s+/g, ' ') === selector)) r.walkDecls((d) => { out[d.prop] = d.value; });
  });
  return out;
}

describe('what lies over and under the app', () => {
  it('a scene is behind the app and takes no taps', () => {
    expect(styleOf('theme-custom.css', '.theme-custom .scene-canvas')).toMatchObject({ position: 'fixed', 'z-index': '-1', 'pointer-events': 'none' });
  });

  it('no pixel of a scene is brighter than the limit the text was made for', () => {
    expect(TAIL.match(/gl_FragColor/g)).toHaveLength(1);
    expect(TAIL.replace(/\s+/g, '')).toMatch(/gl_FragColor=vec4\(min\(c,1\.\)\*uCap,1\.\);}$/);
  });

  it('the try-on bar is a row under the app, not something that floats over its buttons', () => {
    const bar = styleOf('theme-gallery.css', '.tb');
    expect(bar.flex).toBe('none');
    expect(['relative', 'static', undefined]).toContain(bar.position);
    expect(Object.keys(bar).filter((p) => /^(margin|inset|top|bottom|transform|translate|height|max-height)/.test(p))).toEqual([]);
    expect(styleOf('theme-gallery.css', ':root[data-theme-bar] #root')).toMatchObject({ display: 'flex', 'flex-direction': 'column' });
    expect(styleOf('theme-gallery.css', ':root[data-theme-bar] #app')).toMatchObject({ flex: '1 1 0', 'min-height': '0', contain: 'layout' });
  });
});
