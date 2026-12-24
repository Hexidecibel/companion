/** Only a project the user chose bypass for may default to bypassPermissions. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { StackTemplate } from '../src/scaffold/types';

jest.mock('../src/impact/sub', () => ({
  ...jest.requireActual('../src/impact/sub'),
  // No npm install, no git.
  trackedExecAsync: () => async () => ({ stdout: '', stderr: '' }),
}));

import { scaffoldProject, withoutBypass } from '../src/scaffold/generator';
import { templates } from '../src/scaffold/templates';

const ids = ['blank', ...templates.map((t: StackTemplate) => t.id)];
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scaf-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

async function make(stackId: string, bypassPermissions: boolean): Promise<string> {
  const r = await scaffoldProject({
    name: 'demo',
    description: 'd',
    location: dir,
    stackId,
    options: {
      initGit: false,
      createGitHubRepo: false,
      privateRepo: true,
      includeDocker: false,
      includeCI: false,
      includeLinter: false,
      bypassPermissions,
    },
  });
  expect(r.success).toBe(true);
  return r.projectPath;
}
const allFiles = (d: string): string[] =>
  fs
    .readdirSync(d, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? allFiles(path.join(d, e.name)) : [path.join(d, e.name)]));

describe.each(ids)('scaffold %s', (id) => {
  const template = templates.find((t: StackTemplate) => t.id === id);
  const shipped = template?.files.find((f) => f.path === '.claude/settings.json')?.template;

  it('without bypass: no bypass default, only read-only tools and scoped rules pre-approved', async () => {
    const p = await make(id, false);
    for (const f of allFiles(p)) {
      expect(fs.readFileSync(f, 'utf-8')).not.toMatch(/"defaultMode"\s*:\s*"bypassPermissions"/);
    }
    const settings = path.join(p, '.claude/settings.json');
    if (!shipped) return expect(fs.existsSync(settings)).toBe(false);
    const want = JSON.parse(shipped);
    delete want.permissions.defaultMode;
    // The templates ship whole tools only (this fails when one gains a scoped rule: list it here).
    expect(want.permissions.allow).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write']));
    want.permissions.allow = ['Read', 'Glob', 'Grep'];
    expect(JSON.parse(fs.readFileSync(settings, 'utf-8'))).toEqual(want);
  });

  it('with bypass: the default is written as before', async () => {
    const raw = fs.readFileSync(path.join(await make(id, true), '.claude/settings.json'), 'utf-8');
    expect(JSON.parse(raw).permissions.defaultMode).toBe('bypassPermissions');
    if (shipped) expect(raw).toBe(shipped);
  });
});

it('scoped rules survive, rules for a whole tool do not', () => {
  const allow = [
    'Bash(npm test:*)',
    'Bash',
    'Bash(*)',
    'Bash(:*)',
    'WebFetch(domain:x.org)',
    'Read',
  ];
  const out = withoutBypass(JSON.stringify({ permissions: { allow, deny: ['Bash(rm:*)'] } }));
  expect(JSON.parse(out).permissions).toEqual({
    allow: ['Bash(npm test:*)', 'WebFetch(domain:x.org)', 'Read'],
    deny: ['Bash(rm:*)'],
  });
});
