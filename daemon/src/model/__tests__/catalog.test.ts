import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  claudeModelLabel,
  isValidEffort,
  isValidModelId,
  labelFor,
  parseClaudeCatalog,
  parseCodexCatalog,
  readClaudeCatalog,
  readCodexCatalog,
} from '../catalog';

const claudeDoc = {
  version: 1,
  catalog: {
    config: {
      models: [
        {
          id: 'claude-opus-5-5',
          name: 'Opus 5.5',
          section: 'main',
          quick_select: true,
          runtime: {
            effort_levels: ['low', 'medium', 'high', 'xhigh', 'max'],
            default_effort: 'medium',
          },
        },
        { id: 'claude-haiku-4-5-20251001', name: 'Haiku 4.5', section: 'overflow' },
        { id: 'BAD; rm -rf /', name: 'evil' },
      ],
      provider_alias_targets: {
        opus: { default: 'claude-opus-5-5' },
        'x y': { default: 'claude-opus-5-5' },
      },
    },
  },
};

const codexDoc = {
  models: [
    {
      slug: 'gpt-6.2-sol',
      display_name: 'GPT-6.2-Sol',
      visibility: 'list',
      priority: 2,
      default_reasoning_level: 'low',
      supported_reasoning_levels: [{ effort: 'low' }, { effort: 'ultra' }, { effort: '$(x)' }],
    },
    {
      slug: 'gpt-6.3-astra',
      display_name: 'GPT-6.3-Astra',
      visibility: 'list',
      priority: 1,
      supported_reasoning_levels: [],
    },
    {
      slug: 'codex-auto-review',
      display_name: 'Codex Auto Review',
      visibility: 'hide',
      priority: 13,
    },
  ],
};

describe('model catalog', () => {
  it('validates ids and efforts strictly', () => {
    expect(isValidModelId('claude-opus-5-5')).toBe(true);
    expect(isValidModelId('claude-opus-5-5[1m]')).toBe(true);
    expect(isValidModelId('gpt-6.2-sol')).toBe(true);
    for (const bad of [
      '',
      'a b',
      'x;y',
      '$(id)',
      'A',
      '-rf',
      'x'.repeat(61),
      'a\nb',
      '`id`',
      "a'b",
    ]) {
      expect(isValidModelId(bad)).toBe(false);
    }
    expect(isValidEffort('high')).toBe(true);
    expect(isValidEffort('auto')).toBe(true);
    expect(isValidEffort('higher')).toBe(false);
    expect(isValidEffort(undefined)).toBe(false);
  });

  it('parses the Claude catalog and drops invalid rows', () => {
    const c = parseClaudeCatalog(claudeDoc)!;
    expect(c.models.map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-haiku-4-5-20251001']);
    expect(c.models[0]).toEqual({
      id: 'claude-opus-5-5',
      label: 'Opus 5.5',
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'medium',
      section: 'main',
    });
    expect(c.models[1].efforts).toEqual([]);
    expect(c.models[1].section).toBe('overflow');
    expect(c.aliases).toEqual({ opus: 'claude-opus-5-5' });
    expect(c.extraEfforts).toEqual(['auto']);
  });

  it('reads the newest cache file and falls back when missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcat-'));
    try {
      expect(readClaudeCatalog(dir).fromCache).toBe(false);
      expect(readClaudeCatalog(dir).models.map((m) => m.label)).toEqual([
        'Opus 5.5',
        'Fable 5.2',
        'Sonnet 5.5',
        'Haiku 5.5',
      ]);
      const cache = path.join(dir, 'cache', 'model-catalog');
      fs.mkdirSync(cache, { recursive: true });
      fs.writeFileSync(path.join(cache, 'abc-cc.json'), JSON.stringify(claudeDoc));
      fs.writeFileSync(path.join(cache, 'abc-cc.badges.json'), '{}');
      const c = readClaudeCatalog(dir);
      expect(c.fromCache).toBe(true);
      expect(c.models[0].id).toBe('claude-opus-5-5');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses the Codex models cache, listed only, by priority', () => {
    const c = parseCodexCatalog(codexDoc)!;
    expect(c.models.map((m) => m.id)).toEqual(['gpt-6.3-astra', 'gpt-6.2-sol']);
    expect(c.models[1]).toMatchObject({
      label: 'GPT-6.2-Sol',
      efforts: ['low', 'ultra'],
      defaultEffort: 'low',
    });
    expect(readCodexCatalog('/nonexistent/x').models).toEqual([]);
  });

  it('labels Claude ids', () => {
    expect(claudeModelLabel('claude-opus-5-5')).toBe('Opus 5.5');
    expect(claudeModelLabel('claude-haiku-4-5-20251001')).toBe('Haiku 4.5');
    expect(claudeModelLabel('claude-sonnet-5')).toBe('Sonnet 5');
    expect(claudeModelLabel('claude-opus-5-5[1m]')).toBe('Opus 5.5');
    expect(claudeModelLabel('sonnet')).toBe('Sonnet');
    const c = parseClaudeCatalog(claudeDoc)!;
    expect(labelFor(c, 'opus')).toBe('Opus 5.5');
    expect(labelFor(c, undefined)).toBe('Default');
    expect(labelFor(c, 'claude-fable-9-1')).toBe('Fable 9.1');
  });
});
