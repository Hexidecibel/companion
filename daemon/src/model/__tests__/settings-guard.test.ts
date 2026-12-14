import fs from 'fs';
import os from 'os';
import path from 'path';
import { restoreSettings, snapshotSettings } from '../settings-guard';

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msg-'));
  file = path.join(dir, 'settings.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (o: unknown) => fs.writeFileSync(file, JSON.stringify(o, null, 2) + '\n');
const read = () => JSON.parse(fs.readFileSync(file, 'utf-8'));

describe('settings guard (per-chat switch)', () => {
  it('removes a model / modelSettings effort the switch added (live 2.1.347 shape)', () => {
    write({ theme: 'dark', permissions: { allow: ['Bash(ls)'] } });
    const snap = snapshotSettings(file);
    write({
      theme: 'dark',
      permissions: { allow: ['Bash(ls)'] },
      model: 'sonnet',
      modelSettings: { 'claude-sonnet-5-5': { effortLevel: 'high' } },
    });
    expect(restoreSettings(snap)).toBe('restored');
    expect(read()).toEqual({ theme: 'dark', permissions: { allow: ['Bash(ls)'] } });
  });

  it('puts previous values back and keeps other modelSettings keys', () => {
    write({
      model: 'opus',
      effortLevel: 'low',
      modelSettings: { 'claude-opus-5-5': { effortLevel: 'max', foo: 1 } },
    });
    const snap = snapshotSettings(file);
    write({
      model: 'haiku',
      effortLevel: 'high',
      modelSettings: { 'claude-opus-5-5': { effortLevel: 'low', foo: 1 }, 'claude-haiku-5-5': {} },
    });
    expect(restoreSettings(snap)).toBe('restored');
    expect(read()).toEqual({
      model: 'opus',
      effortLevel: 'low',
      modelSettings: { 'claude-opus-5-5': { effortLevel: 'max', foo: 1 } },
    });
  });

  it('does not write when something else changed', () => {
    write({ theme: 'dark' });
    const snap = snapshotSettings(file);
    write({ theme: 'light', model: 'sonnet' });
    expect(restoreSettings(snap)).toBe('skipped');
    expect(read()).toEqual({ theme: 'light', model: 'sonnet' });
  });

  it('unchanged file = no write', () => {
    write({ theme: 'dark' });
    const snap = snapshotSettings(file);
    const mtime = fs.statSync(file).mtimeMs;
    expect(restoreSettings(snap)).toBe('unchanged');
    expect(fs.statSync(file).mtimeMs).toBe(mtime);
  });

  it('a file the switch created is removed again', () => {
    const snap = snapshotSettings(file);
    write({ model: 'sonnet' });
    expect(restoreSettings(snap)).toBe('restored');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('unparseable = skipped', () => {
    write({ a: 1 });
    const snap = snapshotSettings(file);
    fs.writeFileSync(file, '{ broken');
    expect(restoreSettings(snap)).toBe('skipped');
  });
});
