import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  restoreCodexConfig,
  snapshotCodexConfig,
  stripCodexModelKeys,
} from '../codex-config-guard';

describe('codex-config-guard', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cxguard-'));
    file = path.join(dir, 'config.toml');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const BASE = 'approval_policy = "never"\n\n[profiles.x]\nmodel = "keep-me"\n';

  it('strips only top-level model keys', () => {
    expect(stripCodexModelKeys(`model = "a"\nmodel_reasoning_effort = "low"\n${BASE}`)).toBe(
      stripCodexModelKeys(BASE)
    );
    expect(stripCodexModelKeys(BASE)).toContain('model = "keep-me"');
  });

  it('restores when only the model keys changed', () => {
    fs.writeFileSync(file, BASE);
    const snap = snapshotCodexConfig(file);
    expect(restoreCodexConfig(snap)).toBe('unchanged');
    fs.writeFileSync(file, `model = "a"\nmodel_reasoning_effort = "low"\n${BASE}`);
    expect(restoreCodexConfig(snap)).toBe('restored');
    expect(fs.readFileSync(file, 'utf-8')).toBe(BASE);
  });

  it('skips when anything else changed', () => {
    fs.writeFileSync(file, BASE);
    const snap = snapshotCodexConfig(file);
    fs.writeFileSync(file, `model = "a"\n${BASE}[projects."/y"]\ntrust_level = "trusted"\n`);
    expect(restoreCodexConfig(snap)).toBe('skipped');
  });

  it('removes a file the switch created', () => {
    const snap = snapshotCodexConfig(file);
    fs.writeFileSync(file, 'model = "a"\n');
    expect(restoreCodexConfig(snap)).toBe('restored');
    expect(fs.existsSync(file)).toBe(false);
  });
});
