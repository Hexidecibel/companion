import * as fs from 'fs';
import * as path from 'path';

/**
 * Anthropic does not let other programs collect or use claude.ai login tokens.
 * Companion runs the user's own Claude Code and only checks whether a login
 * exists (setup/checks.ts, profiles/registry.ts); it never reads the token.
 */
describe('the claude.ai login token', () => {
  const root = path.join(__dirname, '..');
  const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter(
    (f) => f.endsWith('.ts') && !f.split(path.sep).includes('__tests__')
  );

  it('is not read or used anywhere in the daemon', () => {
    expect(files.length).toBeGreaterThan(100);
    const bad = files.filter((f) =>
      /claudeAiOauth|api\/oauth|oauth-20\d\d-/.test(fs.readFileSync(path.join(root, f), 'utf-8'))
    );
    expect(bad).toEqual([]);
  });
});
