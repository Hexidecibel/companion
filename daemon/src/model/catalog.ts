/**
 * Model catalogs for the per-session model chooser.
 *
 * Claude: `<CLAUDE_CONFIG_DIR>/cache/model-catalog/*-cc.json` (Claude Code's
 * internal cache: `catalog.config.models[]` + `provider_alias_targets`), with a
 * built-in fallback because the file is not a public API.
 * Codex: `<CODEX_HOME>/models_cache.json` (`models[]` with slug, display_name,
 * visibility, priority, supported_reasoning_levels).
 *
 * Also the strict validators: nothing free-form ever reaches the shell or a
 * pane, only values that match MODEL_ID_RE / ALLOWED_EFFORTS.
 */
import fs from 'fs';
import path from 'path';
import type { ModelAgent, ModelOption } from './protocol';

/** Model ids / aliases / slugs: lowercase, digits, dot, dash, [1m]-style suffix. */
export const MODEL_ID_RE = /^[a-z0-9][a-z0-9.\-[\]]{0,59}$/;

/** Every effort value either CLI accepts (Claude adds auto; Codex ultra/persistent). */
export const ALLOWED_EFFORTS: readonly string[] = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
  'auto',
];

export function isValidModelId(v: unknown): v is string {
  return typeof v === 'string' && MODEL_ID_RE.test(v);
}

export function isValidEffort(v: unknown): v is string {
  return typeof v === 'string' && ALLOWED_EFFORTS.includes(v);
}

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Used when the catalog cache is missing or unreadable. */
export const CLAUDE_FALLBACK_MODELS: ModelOption[] = [
  {
    id: 'claude-opus-5-5',
    label: 'Opus 5.5',
    efforts: CLAUDE_EFFORTS,
    defaultEffort: 'medium',
    section: 'main',
  },
  {
    id: 'claude-fable-5-2',
    label: 'Fable 5.2',
    efforts: CLAUDE_EFFORTS,
    defaultEffort: 'medium',
    section: 'main',
  },
  {
    id: 'claude-sonnet-5-5',
    label: 'Sonnet 5.5',
    efforts: CLAUDE_EFFORTS,
    defaultEffort: 'medium',
    section: 'main',
  },
  {
    id: 'claude-haiku-5-5',
    label: 'Haiku 5.5',
    efforts: CLAUDE_EFFORTS,
    defaultEffort: 'medium',
    section: 'main',
  },
];

export const CLAUDE_FALLBACK_ALIASES: Record<string, string> = {
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-2',
  sonnet: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-5-5',
};

export interface ModelCatalog {
  agent: ModelAgent;
  models: ModelOption[];
  /** alias -> model id (Claude only). */
  aliases: Record<string, string>;
  /** Values the CLI accepts for every model besides the per-model list. */
  extraEfforts: string[];
  /** true = read from the CLI's cache, false = built-in fallback. */
  fromCache: boolean;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

function newestMatching(dir: string, test: (name: string) => boolean): string | null {
  let best: { file: string; mtime: number } | null = null;
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }
  for (const name of names) {
    if (!test(name)) continue;
    const file = path.join(dir, name);
    try {
      const mtime = fs.statSync(file).mtimeMs;
      if (!best || mtime > best.mtime) best = { file, mtime };
    } catch {
      /* gone */
    }
  }
  return best?.file ?? null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** Parse a Claude Code model-catalog cache document (exported for tests). */
export function parseClaudeCatalog(doc: unknown): ModelCatalog | null {
  const config =
    isObj(doc) && isObj(doc.catalog) && isObj(doc.catalog.config) ? doc.catalog.config : null;
  if (!config || !Array.isArray(config.models)) return null;
  const models: ModelOption[] = [];
  for (const m of config.models) {
    if (!isObj(m) || !isValidModelId(m.id)) continue;
    const runtime = isObj(m.runtime) ? m.runtime : {};
    const efforts = strArr(runtime.effort_levels).filter(isValidEffort);
    const label = typeof m.name === 'string' && m.name ? m.name : claudeModelLabel(m.id);
    const section = m.quick_select === true || m.section === 'main' ? 'main' : 'overflow';
    models.push({
      id: m.id,
      label,
      efforts,
      ...(isValidEffort(runtime.default_effort) ? { defaultEffort: runtime.default_effort } : {}),
      section,
    });
  }
  if (models.length === 0) return null;
  const aliases: Record<string, string> = {};
  if (isObj(config.provider_alias_targets)) {
    for (const [alias, target] of Object.entries(config.provider_alias_targets)) {
      if (isObj(target) && isValidModelId(target.default) && isValidModelId(alias))
        aliases[alias] = target.default;
    }
  }
  return { agent: 'claude', models, aliases, extraEfforts: ['auto'], fromCache: true };
}

/** Claude catalog for a config dir (CLAUDE_CONFIG_DIR / code_home). */
export function readClaudeCatalog(configDir: string | undefined): ModelCatalog {
  if (configDir) {
    const file = newestMatching(path.join(configDir, 'cache', 'model-catalog'), (n) =>
      n.endsWith('-cc.json')
    );
    const parsed = file ? parseClaudeCatalog(readJson(file)) : null;
    if (parsed) return parsed;
  }
  return {
    agent: 'claude',
    models: CLAUDE_FALLBACK_MODELS,
    aliases: { ...CLAUDE_FALLBACK_ALIASES },
    extraEfforts: ['auto'],
    fromCache: false,
  };
}

/** Parse Codex's models_cache.json (exported for tests). */
export function parseCodexCatalog(doc: unknown): ModelCatalog | null {
  if (!isObj(doc) || !Array.isArray(doc.models)) return null;
  const rows: Array<ModelOption & { priority: number }> = [];
  for (const m of doc.models) {
    if (!isObj(m) || !isValidModelId(m.slug)) continue;
    if (m.visibility !== undefined && m.visibility !== 'list') continue;
    const efforts = Array.isArray(m.supported_reasoning_levels)
      ? m.supported_reasoning_levels
          .map((l) => (isObj(l) ? l.effort : undefined))
          .filter(isValidEffort)
      : [];
    rows.push({
      id: m.slug,
      label: typeof m.display_name === 'string' && m.display_name ? m.display_name : m.slug,
      efforts,
      ...(isValidEffort(m.default_reasoning_level)
        ? { defaultEffort: m.default_reasoning_level }
        : {}),
      section: 'main',
      priority: typeof m.priority === 'number' ? m.priority : 1000,
    });
  }
  if (rows.length === 0) return null;
  rows.sort((a, b) => a.priority - b.priority);
  const models = rows.map(
    ({ priority: _p, ...rest }, i) =>
      ({ ...rest, section: i < 5 ? 'main' : 'overflow' }) as ModelOption
  );
  return { agent: 'codex', models, aliases: {}, extraEfforts: [], fromCache: true };
}

export function readCodexCatalog(codexHome: string | undefined): ModelCatalog {
  const parsed = codexHome
    ? parseCodexCatalog(readJson(path.join(codexHome, 'models_cache.json')))
    : null;
  return parsed ?? { agent: 'codex', models: [], aliases: {}, extraEfforts: [], fromCache: false };
}

/**
 * Display label for a Claude model id when the catalog does not know it:
 * claude-opus-5-5 -> "Opus 5.5", claude-haiku-4-5-20251001 -> "Haiku 4.5",
 * claude-sonnet-5 -> "Sonnet 5". Aliases (opus) -> "Opus".
 */
export function claudeModelLabel(id: string): string {
  const bare = id.replace(/\[[^\]]*\]$/, '');
  const m = /^claude-([a-z]+)((?:-\d{1,2})*)(?:-\d{8})?$/.exec(bare);
  if (m) {
    const name = m[1].charAt(0).toUpperCase() + m[1].slice(1);
    const ver = m[2] ? m[2].slice(1).split('-').join('.') : '';
    return ver ? `${name} ${ver}` : name;
  }
  if (/^[a-z]+$/.test(bare)) return bare.charAt(0).toUpperCase() + bare.slice(1);
  return id;
}

/** Label for a model id/alias using the catalog first. */
export function labelFor(catalog: ModelCatalog, id: string | undefined): string {
  if (!id) return 'Default';
  const resolved = catalog.aliases[id] ?? id;
  const hit = catalog.models.find((m) => m.id === resolved || m.id === id);
  if (hit) return hit.label;
  return catalog.agent === 'claude' ? claudeModelLabel(id) : id;
}

/** Resolve an alias to its model id (identity when unknown). */
export function resolveAlias(catalog: ModelCatalog, id: string): string {
  return catalog.aliases[id] ?? id;
}
