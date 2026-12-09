import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ThreadStore } from '../store';

describe('ThreadStore', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'threads-store-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const rec = {
    sessionName: 's1',
    cwd: '/x',
    agent: 'codex',
    createdAt: 1,
    state: 'spawning' as const,
  };

  it('persists records and labels across instances', () => {
    const a = new ThreadStore(dir, { persistent: true });
    a.put(rec);
    a.update('s1', { title: 'T', state: 'ready' });
    a.setProjectLabel('/x', 'Guyde');
    const b = new ThreadStore(dir, { persistent: true });
    expect(b.get('s1')).toMatchObject({ title: 'T', state: 'ready' });
    expect(b.projectLabel('/x')).toBe('Guyde');
  });

  it('does not write when not persistent', () => {
    const a = new ThreadStore(dir, { persistent: false });
    a.put(rec);
    expect(a.get('s1')).toBeDefined();
    expect(fs.existsSync(path.join(dir, 'session-threads.json'))).toBe(false);
  });

  it('touch defers the write until flush', () => {
    const a = new ThreadStore(dir, { persistent: true });
    a.put(rec);
    a.touch('s1', { lastSeenAt: 5 });
    expect(new ThreadStore(dir, { persistent: true }).get('s1')?.lastSeenAt).toBeUndefined();
    a.flush();
    expect(new ThreadStore(dir, { persistent: true }).get('s1')?.lastSeenAt).toBe(5);
  });

  it('a sandbox never writes the real ~/.companion', () => {
    const real = path.join(os.userInfo().homedir, '.companion');
    const s = new ThreadStore(real, { env: { COMPANION_SANDBOX: '1' } });
    expect(s.persistent).toBe(false);
  });
});
