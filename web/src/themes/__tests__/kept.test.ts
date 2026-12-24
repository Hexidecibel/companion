import { beforeEach, describe, expect, it } from 'vitest';
import { KEPT_THEMES_KEY } from '../../services/storageKeys';
import { endlessTheme } from '../endless';
import { keepTheme, loadKept, MAX_KEPT, removeKept, renameKept, restoreKept } from '../kept';

const spec = (n: number) => endlessTheme(n).spec;
beforeEach(() => localStorage.clear());

describe('kept themes', () => {
  it('saves the full spec, newest first, and the same look only once', () => {
    const a = keepTheme(spec(1));
    keepTheme(spec(2));
    expect(a.result).toBe('kept');
    expect(loadKept().map((s) => s.name)).toEqual([spec(2).name, spec(1).name]);
    expect(loadKept()[1]).toEqual({ ...spec(1), id: a.spec.id });
    expect(keepTheme({ ...spec(1), name: 'Other name' }).result).toBe('already');
    expect(loadKept()).toHaveLength(2);
  });

  it('holds 30 and says when it is full, without losing any', () => {
    for (let i = 0; i < MAX_KEPT; i++) expect(keepTheme(spec(i)).result).toBe('kept');
    const more = keepTheme(spec(99));
    expect(more.result).toBe('full');
    expect(more.spec.id).toMatch(/^c-/);
    expect(loadKept()).toHaveLength(MAX_KEPT);
  });

  it('removes with undo at the same place, and renames', () => {
    [1, 2, 3].forEach((n) => keepTheme(spec(n)));
    const before = loadKept();
    const gone = removeKept(before[1].id)!;
    expect(loadKept()).toHaveLength(2);
    expect(restoreKept(gone)).toBe(true);
    expect(loadKept()).toEqual(before);
    expect(renameKept(before[0].id, 'My evening')).toBe(true);
    expect(loadKept()[0]).toEqual({ ...before[0], name: 'My evening' });
    expect(renameKept(before[0].id, '   ')).toBe(false);
  });

  it('survives damaged storage', () => {
    for (const text of ['{', '5', '[1,null,{"id":"c-x"}]', JSON.stringify([{ ...spec(1), id: 'c-1', colors: { bg: 'red;}' } }])]) {
      localStorage.setItem(KEPT_THEMES_KEY, text);
      expect(loadKept()).toEqual([]);
    }
  });
});
