import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ProfileRegistry } from '../registry';
import { SessionAuthResolver, sessionAuthOf } from '../session-auth';

const KEY = { ANTHROPIC_API_KEY: 'set' };

describe('sessionAuthOf', () => {
  const in_ = { login: true, envKeys: [] };
  const out = { login: false, envKeys: [] };
  it('login, stray key, deliberate key, key only, nothing', () => {
    expect(sessionAuthOf({}, in_)).toEqual({ source: 'login' });
    expect(sessionAuthOf(KEY, in_)).toEqual({ source: 'api_key', overridesLogin: true });
    expect(sessionAuthOf(KEY, { login: true, envKeys: ['ANTHROPIC_API_KEY'] })).toEqual({
      source: 'api_key',
    });
    expect(sessionAuthOf(KEY, out)).toEqual({ source: 'api_key' });
    expect(sessionAuthOf({}, out)).toBeUndefined();
  });
  it('the subscription token is a login, not an API key', () => {
    const token = { CLAUDE_CODE_OAUTH_TOKEN: 'set' };
    expect(sessionAuthOf(token, out)).toEqual({ source: 'login' });
    expect(sessionAuthOf({ ...token, ...KEY }, out)).toEqual({
      source: 'api_key',
      overridesLogin: true,
    });
  });
});

describe('SessionAuthResolver', () => {
  it('reads the profile once per TTL, sees its env file, and omits what it cannot know', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-auth-'));
    try {
      const home = path.join(dir, '.claude');
      fs.mkdirSync(home);
      fs.writeFileSync(path.join(home, '.credentials.json'), '{}');
      const reg = new ProfileRegistry({
        codeHome: home,
        codexHome: path.join(dir, '.codex'),
        configDir: dir,
        log: () => {},
      });
      const loginState = jest.spyOn(reg, 'loginState');
      let now = 0;
      const r = new SessionAuthResolver(reg, () => now);
      const claude = reg.defaultFor('claude');
      expect(await r.resolve(claude, KEY)).toEqual({ source: 'api_key', overridesLogin: true });
      expect(await r.resolve(claude, {})).toEqual({ source: 'login' });
      expect(loginState).toHaveBeenCalledTimes(1);
      expect(await r.resolve(claude, null)).toBeUndefined();
      expect(await r.resolve(reg.defaultFor('codex'), {})).toBeUndefined();

      fs.mkdirSync(path.join(dir, 'profiles'));
      fs.writeFileSync(path.join(dir, 'profiles', 'claude.env'), 'ANTHROPIC_API_KEY=fake\n');
      now = 60_000;
      expect(await r.resolve(claude, KEY)).toEqual({ source: 'api_key' });
      reg.emit('changed', []);
      await r.resolve(claude, KEY);
      expect(loginState).toHaveBeenCalledTimes(3);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
