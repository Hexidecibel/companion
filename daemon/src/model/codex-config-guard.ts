/**
 * Keeps a Codex model switch per chat.
 *
 * Codex's /model menu saves a pick made with Enter as the new default: it
 * writes top-level `model = "..."` and `model_reasoning_effort = "..."` into
 * `$CODEX_HOME/config.toml` (verified live on 0.175). The inline
 * `/model <slug> --reasoning=<level>` Companion types writes nothing, so this
 * is a safety net: if those two top-level keys (and nothing else) changed
 * during a switch, the file is put back as it was.
 *
 * Rules as settings-guard.ts: touch only those keys; write nothing when
 * anything else changed meanwhile.
 */
import fs from 'fs';
import path from 'path';
import type { RestoreOutcome, SettingsSnapshot } from './settings-guard';

const KEY_RE = /^\s*(model|model_reasoning_effort)\s*=/;
const TABLE_RE = /^\s*\[/;

function readRaw(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
}

export function snapshotCodexConfig(file: string): SettingsSnapshot {
  return { file, raw: readRaw(file) };
}

/** The file without its top-level model keys (tables keep theirs). Exported for tests. */
export function stripCodexModelKeys(raw: string | null): string {
  if (raw === null) return '';
  const out: string[] = [];
  let top = true;
  for (const line of raw.split('\n')) {
    if (TABLE_RE.test(line)) top = false;
    if (top && KEY_RE.test(line)) continue;
    out.push(line);
  }
  return out.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
}

/** Put the snapshot back when only the top-level model keys changed. */
export function restoreCodexConfig(snap: SettingsSnapshot): RestoreOutcome {
  const nowRaw = readRaw(snap.file);
  if (nowRaw === snap.raw) return 'unchanged';
  if (nowRaw === null) return 'skipped';
  if (stripCodexModelKeys(nowRaw) !== stripCodexModelKeys(snap.raw)) return 'skipped';
  try {
    if (snap.raw === null) {
      fs.unlinkSync(snap.file);
      return 'restored';
    }
    const mode = fs.statSync(snap.file).mode & 0o777;
    const tmp = path.join(
      path.dirname(snap.file),
      `.${path.basename(snap.file)}.companion-${process.pid}.tmp`
    );
    fs.writeFileSync(tmp, snap.raw, { mode });
    if (readRaw(snap.file) !== nowRaw) {
      fs.rmSync(tmp, { force: true });
      return 'skipped';
    }
    fs.renameSync(tmp, snap.file);
    return 'restored';
  } catch {
    return 'skipped';
  }
}
