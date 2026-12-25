import { launchdPath, launchdPlist } from '../launchd';

const base = {
  nodePath: '/opt/homebrew/bin/node',
  daemonEntry: '/Users/me/R&D/companion/daemon/dist/index.js',
  logPath: '/Users/me/Library/Logs/companion.log',
  home: '/Users/me',
};

describe('launchd service', () => {
  it('finds Homebrew and user tools, each folder once', () => {
    const dirs = launchdPath('/Users/me', base.nodePath, '/usr/bin:/custom/bin:.:').split(':');
    expect(dirs.slice(0, 2)).toEqual(['/usr/bin', '/custom/bin']);
    expect(dirs).toEqual(
      expect.arrayContaining(['/opt/homebrew/bin', '/usr/local/bin', '/Users/me/.local/bin'])
    );
    expect(new Set(dirs).size).toBe(dirs.length);
    expect(launchdPath('/Users/me', base.nodePath, undefined)).toContain('/opt/homebrew/bin');
  });

  it('writes PATH and a UTF-8 locale, and escapes paths', () => {
    const p = launchdPlist({ ...base, env: { PATH: '/usr/bin', LANG: 'C' } });
    expect(p).toMatch(/<key>PATH<\/key>\s*<string>\/usr\/bin:\/opt\/homebrew\/bin:/);
    expect(p).toMatch(/<key>LANG<\/key>\s*<string>en_US\.UTF-8<\/string>/);
    expect(p).toContain('/Users/me/R&amp;D/companion/');
  });
});
