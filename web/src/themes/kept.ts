/**
 * "Yours": themes kept on this device, newest first, as full specs. Never as a
 * seed: a later version may draw another theme from it.
 */
import { KEPT_THEMES_KEY } from '../services/storageKeys';
import { syncToStore } from '../services/persistentStorage';
import { validateSpec, type ThemeSpec } from './spec';

export const MAX_KEPT = 30;

export function loadKept(): ThemeSpec[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEPT_THEMES_KEY) ?? '[]') as unknown;
    if (!Array.isArray(list)) return [];
    const ids = new Set<string>();
    return list.slice(0, MAX_KEPT * 2).map(validateSpec)
      .filter((s): s is ThemeSpec => !!s && s.id.startsWith('c-') && !ids.has(s.id) && !!ids.add(s.id)).slice(0, MAX_KEPT);
  } catch {
    return [];
  }
}

/** Entries this version cannot read but a newer one wrote: kept as they are, at the end. */
function unknown(): unknown[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEPT_THEMES_KEY) ?? '[]') as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter((s) => typeof s?.id === 'string' && s.id.startsWith('c-') && typeof s.name === 'string' && !validateSpec(s) && JSON.stringify(s).length < 4000).slice(0, MAX_KEPT);
  } catch {
    return [];
  }
}

function save(list: ThemeSpec[]): boolean {
  const text = JSON.stringify([...list, ...unknown()]);
  try {
    localStorage.setItem(KEPT_THEMES_KEY, text);
    if (localStorage.getItem(KEPT_THEMES_KEY) !== text) return false;
  } catch {
    return false; // full or blocked
  }
  syncToStore(KEPT_THEMES_KEY, text);
  return true;
}

/** Same look, same id: keeping it twice does nothing. The name is not part of the look. */
export function keptId(spec: ThemeSpec): string {
  const { id: _id, name: _name, description: _description, ...look } = validateSpec(spec) ?? spec;
  const text = JSON.stringify(look);
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = (Math.imul(b, 33) + text.charCodeAt(i)) | 0;
  }
  return `c-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** An id no other entry has. Two entries may come to look the same through Adjust; each stays an entry of its own. */
function freeId(spec: ThemeSpec, others: readonly ThemeSpec[]): string {
  const id = keptId(spec);
  let free = id;
  for (let n = 2; others.some((s) => s.id === free); n++) free = `${id}-${n}`;
  return free;
}

export type KeepResult = 'kept' | 'already' | 'full' | 'failed';

/** Puts a theme in the list. `spec` is the copy to use from now on (its id is the kept one), whatever the result. */
export function keepTheme(input: ThemeSpec): { result: KeepResult; spec: ThemeSpec } {
  const spec = { ...input, id: keptId(input) };
  const list = loadKept();
  const old = list.find((s) => s.id === spec.id) ?? list.find((s) => keptId(s) === spec.id);
  if (old) return { result: 'already', spec: old };
  if (list.length >= MAX_KEPT) return { result: 'full', spec };
  return { result: save([spec, ...list]) ? 'kept' : 'failed', spec };
}

/** Returns what was removed and where it was, for undo. */
export function removeKept(id: string): { spec: ThemeSpec; at: number } | null {
  const list = loadKept();
  const at = list.findIndex((s) => s.id === id);
  if (at < 0) return null;
  const [spec] = list.splice(at, 1);
  return save(list) ? { spec, at } : null;
}

export function restoreKept({ spec, at }: { spec: ThemeSpec; at: number }): boolean {
  const list = loadKept();
  if (list.some((s) => s.id === spec.id)) return true;
  if (list.length >= MAX_KEPT) return false;
  list.splice(at, 0, spec);
  return save(list);
}

/**
 * An adjusted theme takes the place of the old one, and no other entry is
 * touched, whatever it looks like. Undo is the same the other way round, with
 * the new id. Returns the new copy, or null when nothing could be saved.
 */
export function replaceKept(id: string, input: ThemeSpec): ThemeSpec | null {
  const list = loadKept();
  const at = list.findIndex((s) => s.id === id);
  if (at < 0) return null;
  const spec = { ...input, id: freeId(input, list.filter((_, i) => i !== at)) };
  list[at] = spec;
  return save(list) ? spec : null;
}

/** False when the name is empty or the theme is gone. */
export function renameKept(id: string, name: string): boolean {
  const list = loadKept();
  const at = list.findIndex((s) => s.id === id);
  const next = at < 0 ? null : validateSpec({ ...list[at], name });
  if (!next) return false;
  list[at] = next;
  return save(list);
}
