/**
 * Keeps a mid-session /model or /effort per chat.
 *
 * Claude Code 2.1.347 saves a typed switch as the default for NEW sessions in
 * the profile's settings.json: `/model X` writes top-level `model`, `/effort Y`
 * writes `modelSettings.<modelId>.effortLevel` (older builds: top-level
 * `effortLevel`); `/effort auto` leaves an empty `modelSettings.<modelId>`.
 * The running session does not re-read those keys (verified live), so putting
 * them back keeps the switch in this chat only.
 *
 * Rules: snapshot before the first command, restore after the last; touch
 * only those keys; write nothing when anything else in the file changed
 * meanwhile (someone else edited it) or when it does not parse.
 */
import fs from 'fs';
import path from 'path';

export interface SettingsSnapshot {
  file: string;
  /** File content before the switch; null = the file did not exist. */
  raw: string | null;
}

export type RestoreOutcome = 'unchanged' | 'restored' | 'skipped';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function readRaw(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
}

export function snapshotSettings(file: string): SettingsSnapshot {
  return { file, raw: readRaw(file) };
}

function parse(raw: string | null): Obj | null {
  if (raw === null || raw.trim() === '') return {};
  try {
    const v = JSON.parse(raw);
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/** The document without the keys a switch writes (and the empty shells it leaves). */
function strip(doc: Obj): Obj {
  const out: Obj = { ...doc };
  delete out.model;
  delete out.effortLevel;
  if (isObj(out.modelSettings)) {
    const ms: Obj = {};
    for (const [id, v] of Object.entries(out.modelSettings)) {
      if (!isObj(v)) {
        ms[id] = v;
        continue;
      }
      const rest: Obj = { ...v };
      delete rest.effortLevel;
      if (Object.keys(rest).length > 0) ms[id] = rest;
    }
    if (Object.keys(ms).length > 0) out.modelSettings = ms;
    else delete out.modelSettings;
  }
  return out;
}

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => stableEqual(x, b[i]));
  }
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b && stableEqual(a[k], b[k]));
  }
  return false;
}

function setOrDelete(o: Obj, key: string, value: unknown): void {
  if (value === undefined) delete o[key];
  else o[key] = value;
}

/** `after` with the switch keys put back to `before` (pure; exported for tests). */
export function restoredDoc(before: Obj, after: Obj): Obj {
  const out: Obj = JSON.parse(JSON.stringify(after));
  setOrDelete(out, 'model', before.model);
  setOrDelete(out, 'effortLevel', before.effortLevel);
  const bms = isObj(before.modelSettings) ? before.modelSettings : undefined;
  if (isObj(out.modelSettings)) {
    for (const [id, v] of Object.entries(out.modelSettings)) {
      if (!isObj(v)) continue;
      const bv = bms && isObj(bms[id]) ? bms[id] : undefined;
      setOrDelete(v, 'effortLevel', bv?.effortLevel);
      if (Object.keys(v).length === 0 && !(bms && id in bms)) delete out.modelSettings[id];
    }
    if (Object.keys(out.modelSettings).length === 0 && !bms) delete out.modelSettings;
  }
  return out;
}

/**
 * Put `model` / effort keys back to the snapshot. 'skipped' = the file changed
 * in other ways (or does not parse); nothing is written then.
 */
export function restoreSettings(snap: SettingsSnapshot): RestoreOutcome {
  const nowRaw = readRaw(snap.file);
  if (nowRaw === snap.raw) return 'unchanged';
  const before = parse(snap.raw);
  const after = parse(nowRaw);
  if (!before || !after) return 'skipped';
  if (!stableEqual(strip(before), strip(after))) return 'skipped';
  const doc = restoredDoc(before, after);
  if (stableEqual(doc, after)) return 'unchanged';
  if (snap.raw === null && Object.keys(doc).length === 0) {
    try {
      fs.unlinkSync(snap.file);
      return 'restored';
    } catch {
      return 'skipped';
    }
  }
  const indent = /^\{\n( +|\t)/.exec(nowRaw ?? snap.raw ?? '')?.[1] ?? '  ';
  const text = JSON.stringify(doc, null, indent) + '\n';
  const tmp = path.join(
    path.dirname(snap.file),
    `.${path.basename(snap.file)}.companion-${process.pid}.tmp`
  );
  try {
    let mode: number | undefined;
    try {
      mode = fs.statSync(snap.file).mode & 0o777;
    } catch {
      /* new file */
    }
    fs.writeFileSync(tmp, text, mode !== undefined ? { mode } : undefined);
    // Last check right before the swap: someone else may have written meanwhile.
    if (readRaw(snap.file) !== nowRaw) {
      fs.rmSync(tmp, { force: true });
      return 'skipped';
    }
    fs.renameSync(tmp, snap.file);
    return 'restored';
  } catch {
    fs.rmSync(tmp, { force: true });
    return 'skipped';
  }
}
