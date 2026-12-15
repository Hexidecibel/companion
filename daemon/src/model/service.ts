/**
 * Per-session model + effort: current state, options, and the mid-session
 * switch for Claude Code and Codex.
 *
 * State = newest of: a confirmed switch (in memory, until a newer turn is in
 * the transcript), the transcript (last turn + any /model or /effort since),
 * the launch config (before the first turn).
 *
 * Switch (Claude): only while the session is idle; with `whenIdle` one
 * pending switch per session waits for the next idle edge (30 min expiry, a
 * new request replaces it). Commands go through InputInjector.sendInputDetailed
 * (refuses drafts, typing, trust / question boxes), `/model` first then
 * `/effort`, each verified on the pane (or in the transcript); a "Switch
 * model?" confirmation is answered with its Yes row (the user confirmed in
 * the app). The profile's settings.json keys the CLI saves as the new global
 * default are put back afterwards (settings-guard.ts), so the switch stays
 * in this chat.
 *
 * Switch (Codex): same idle-only rule and queue; one inline
 * `/model <slug> --reasoning=<level>` (agents/codex/model-picker.ts), verified
 * from Codex's "Model changed to ..." line, the rollout
 * (thread_settings_applied) or the footer. That command is session-only;
 * config.toml is still snapshotted and its top-level model keys put back
 * (codex-config-guard.ts) in case a Codex build saves them.
 */
import path from 'path';
import type { SendInputResult } from '../input-injector';
import { parseClaudeSwitchConfirm, readClaudeSwitchResult } from '../agents/claude/model-switch';
import { switchCodexModel } from '../agents/codex/model-picker';
import { restoreCodexConfig, snapshotCodexConfig } from './codex-config-guard';
import {
  isValidEffort,
  isValidModelId,
  labelFor,
  readClaudeCatalog,
  readCodexCatalog,
  resolveAlias,
  type ModelCatalog,
} from './catalog';
import { restoreSettings, snapshotSettings } from './settings-guard';
import type { TranscriptModelState } from './transcript-state';
import type {
  ModelAgent,
  ModelOptionsResponse,
  PendingModelSwitch,
  SessionModelState,
  SetSessionModelRequest,
  SetSessionModelResponse,
} from './protocol';

export const PENDING_TTL_MS = 30 * 60 * 1000;
/** How long one command's answer is waited for on the pane / in the transcript. */
export const VERIFY_TIMEOUT_MS = 6000;
const VERIFY_POLL_MS = 250;
const CATALOG_TTL_MS = 60_000;
const SWEEP_MS = 20_000;
const CAPTURE_LINES = 80;

export const CODEX_NOTE =
  'Switches this chat only; new Codex sessions keep your default. Higher effort uses limits faster.';
export const CLAUDE_NOTE =
  'Switching mid-conversation re-reads the whole history (slower, more tokens). Higher effort uses limits faster.';

export interface ModelServiceDeps {
  agentOf(sessionId: string): ModelAgent;
  /** CLAUDE_CONFIG_DIR / CODEX_HOME of the session's profile. */
  configDirOf(sessionId: string): string | undefined;
  transcriptState(sessionId: string): TranscriptModelState | null;
  launchConfig(sessionId: string): { model?: string; effort?: string } | undefined;
  saveConfig(sessionId: string, v: { model?: string; effort?: string }): void;
  isWorking(sessionId: string): boolean;
  sessionExists(sessionId: string): Promise<boolean>;
  send(sessionId: string, text: string): Promise<SendInputResult>;
  capture(sessionId: string, lines: number): Promise<string>;
  pressKey(sessionId: string, key: string): Promise<void>;
  /** A choice / permission / trust box is on the pane (nothing is typed then). */
  hasChoiceBox(sessionId: string, pane: string): boolean;
  /** Footer model/effort of a Codex pane (optional). */
  codexFooter?(pane: string): { label: string; effort?: string } | null;
  broadcast(sessionId: string, state: SessionModelState | null): void;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  log?(line: string): void;
}

interface Confirmed {
  model?: string;
  effort?: string;
  at: number;
}

interface Pending {
  model?: string;
  effort?: string;
  expiresAt: number;
}

type ApplyResult = SetSessionModelResponse;

export class ModelService {
  private confirmed = new Map<string, Confirmed>();
  private pending = new Map<string, Pending>();
  private applying = new Map<string, Promise<ApplyResult>>();
  private lastSent = new Map<string, string>();
  private catalogs = new Map<string, { at: number; cat: ModelCatalog }>();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(private deps: ModelServiceDeps) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private sleep(ms: number): Promise<void> {
    return this.deps.sleep ? this.deps.sleep(ms) : new Promise((r) => setTimeout(r, ms));
  }

  private log(line: string): void {
    (this.deps.log ?? console.log)(`Model: ${line}`);
  }

  catalogFor(sessionId: string): ModelCatalog {
    return this.catalogOf(this.deps.agentOf(sessionId), this.deps.configDirOf(sessionId));
  }

  /** Models of an agent / profile home (cached a minute). */
  catalogOf(agent: ModelAgent, dir: string | undefined): ModelCatalog {
    const key = `${agent}:${dir ?? ''}`;
    const hit = this.catalogs.get(key);
    if (hit && this.now() - hit.at < CATALOG_TTL_MS) return hit.cat;
    const cat = agent === 'codex' ? readCodexCatalog(dir) : readClaudeCatalog(dir);
    this.catalogs.set(key, { at: this.now(), cat });
    return cat;
  }

  /** Current state (null when nothing is known yet: no transcript, no launch choice). */
  stateFor(
    sessionId: string,
    opts: { footer?: { label: string; effort?: string } | null } = {}
  ): SessionModelState | null {
    const cat = this.catalogFor(sessionId);
    const t = this.deps.transcriptState(sessionId);
    const launch = this.deps.launchConfig(sessionId);
    let id: string | undefined;
    let label: string | undefined;
    let effort: string | undefined;
    let source: SessionModelState['source'];

    if (t?.model) {
      id = t.model;
      effort = t.effort;
      source = 'transcript';
    } else if (opts.footer) {
      label = opts.footer.label;
      id = cat.models.find((m) => m.label.toLowerCase() === opts.footer!.label.toLowerCase())?.id;
      effort = opts.footer.effort;
      source = 'pane';
    } else if (launch?.model || launch?.effort) {
      id = launch.model;
      effort = launch.effort;
      source = 'launch';
    }
    if (t?.switched) {
      if (t.switched.modelLabel) {
        label = t.switched.modelLabel;
        const byLabel = cat.models.find((m) => m.label === t.switched!.modelLabel);
        id = byLabel?.id;
      }
      if (t.switched.effort) effort = t.switched.effort;
      source = 'switch';
    }
    const c = this.confirmed.get(sessionId);
    if (c) {
      if (t?.at && t.at > c.at) {
        this.confirmed.delete(sessionId);
      } else {
        if (c.model) {
          id = resolveAlias(cat, c.model);
          label = undefined;
        }
        if (c.effort) effort = c.effort;
        source = 'switch';
      }
    }
    const p = this.livePending(sessionId);
    if (!source && !p) return null;
    const state: SessionModelState = {
      ...(id ? { id } : {}),
      label: label ?? labelFor(cat, id),
      ...(effort ? { effort } : {}),
      ...(source ? { source } : {}),
    };
    if (p) {
      const pend: PendingModelSwitch = {
        ...(p.model ? { model: p.model, label: labelFor(cat, p.model) } : {}),
        ...(p.effort ? { effort: p.effort } : {}),
        expiresAt: p.expiresAt,
      };
      state.pending = pend;
    }
    return state;
  }

  private livePending(sessionId: string): Pending | undefined {
    const p = this.pending.get(sessionId);
    if (p && p.expiresAt <= this.now()) {
      this.pending.delete(sessionId);
      this.log(`pending switch for "${sessionId}" expired`);
      return undefined;
    }
    return p;
  }

  async options(sessionId: string): Promise<ModelOptionsResponse> {
    const agent = this.deps.agentOf(sessionId);
    const cat = this.catalogFor(sessionId);
    let footer: { label: string; effort?: string } | null = null;
    if (agent === 'codex' && this.deps.codexFooter) {
      try {
        footer = this.deps.codexFooter(await this.deps.capture(sessionId, 30));
      } catch {
        footer = null;
      }
    }
    return {
      agent,
      models: cat.models,
      ...(cat.extraEfforts.length ? { extraEfforts: cat.extraEfforts } : {}),
      current: this.stateFor(sessionId, { footer }),
      canSwitch: agent === 'claude' || agent === 'codex',
      note: agent === 'claude' ? CLAUDE_NOTE : CODEX_NOTE,
    };
  }

  /** Choices for a new session (New Session panel). */
  launchOptions(agent: ModelAgent, configDir: string | undefined): ModelOptionsResponse {
    const cat = this.catalogOf(agent, configDir);
    return {
      agent,
      models: cat.models,
      ...(cat.extraEfforts.length ? { extraEfforts: cat.extraEfforts } : {}),
      current: null,
      canSwitch: false,
    };
  }

  /** Broadcast when the state changed since the last broadcast (cheap; call on activity). */
  refresh(sessionId: string): void {
    const state = this.stateFor(sessionId);
    const key = JSON.stringify(state);
    if (this.lastSent.get(sessionId) === key) return;
    this.lastSent.set(sessionId, key);
    this.deps.broadcast(sessionId, state);
  }

  private validate(
    sessionId: string,
    req: SetSessionModelRequest
  ): { model?: string; effort?: string } | { error: string } {
    const cat = this.catalogFor(sessionId);
    const model = req.model || undefined;
    const effort = req.effort || undefined;
    if (!model && !effort) return { error: 'Nothing to change' };
    if (model !== undefined) {
      if (!isValidModelId(model)) return { error: 'Invalid model' };
      const known = cat.models.some((m) => m.id === model) || model in cat.aliases;
      if (!known) return { error: `Unknown model: ${model}` };
    }
    if (effort !== undefined) {
      if (!isValidEffort(effort)) return { error: 'Invalid effort' };
      const target = model ?? this.stateFor(sessionId)?.id;
      const opt = target ? cat.models.find((m) => m.id === resolveAlias(cat, target)) : undefined;
      const allowed = new Set([
        ...(opt ? opt.efforts : cat.models.flatMap((m) => m.efforts)),
        ...cat.extraEfforts,
      ]);
      if (!allowed.has(effort))
        return { error: `Effort ${effort} is not available for this model` };
    }
    return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  }

  async request(req: SetSessionModelRequest): Promise<SetSessionModelResponse> {
    const sessionId = req.sessionId;
    if (req.cancel) {
      const had = this.pending.delete(sessionId);
      this.refresh(sessionId);
      return { outcome: had ? 'cancelled' : 'unchanged', state: this.stateFor(sessionId) };
    }
    const agent = this.deps.agentOf(sessionId);
    if (agent !== 'claude' && agent !== 'codex') {
      return {
        outcome: 'refused',
        reason: 'unsupported',
        message: 'Switching is not supported for this agent.',
        state: this.stateFor(sessionId),
      };
    }
    const v = this.validate(sessionId, req);
    if ('error' in v)
      return {
        outcome: 'refused',
        reason: 'invalid',
        message: v.error,
        state: this.stateFor(sessionId),
      };
    if (!(await this.deps.sessionExists(sessionId))) {
      return {
        outcome: 'refused',
        reason: 'no_session',
        message: 'The session is not running.',
        state: this.stateFor(sessionId),
      };
    }
    const cur = this.stateFor(sessionId);
    const cat = this.catalogFor(sessionId);
    const sameModel = !v.model || (cur?.id !== undefined && resolveAlias(cat, v.model) === cur.id);
    const sameEffort = !v.effort || cur?.effort === v.effort;
    if (sameModel && sameEffort && !this.pending.has(sessionId)) {
      return { outcome: 'unchanged', state: cur };
    }
    if (this.deps.isWorking(sessionId) || this.applying.has(sessionId)) {
      if (!req.whenIdle) {
        return {
          outcome: 'refused',
          reason: 'busy',
          message: 'The session is working. Apply when it is idle.',
          state: cur,
        };
      }
      this.pending.set(sessionId, { ...v, expiresAt: this.now() + PENDING_TTL_MS });
      this.ensureSweep();
      this.log(`queued switch for "${sessionId}" (${v.model ?? '-'} / ${v.effort ?? '-'})`);
      this.refresh(sessionId);
      return { outcome: 'queued', state: this.stateFor(sessionId) };
    }
    this.pending.delete(sessionId);
    return this.applyLocked(sessionId, v);
  }

  /** The session went idle (watcher status-change): run its pending switch. */
  async onIdle(sessionId: string): Promise<void> {
    const p = this.livePending(sessionId);
    if (!p) {
      this.refresh(sessionId);
      return;
    }
    if (this.deps.isWorking(sessionId) || this.applying.has(sessionId)) return;
    this.pending.delete(sessionId);
    const res = await this.applyLocked(sessionId, { model: p.model, effort: p.effort });
    this.log(
      `pending switch for "${sessionId}": ${res.outcome}${res.reason ? ` (${res.reason})` : ''}`
    );
  }

  private ensureSweep(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      for (const id of [...this.pending.keys()]) {
        if (!this.livePending(id)) {
          this.refresh(id);
          continue;
        }
        if (!this.deps.isWorking(id)) void this.onIdle(id);
      }
      if (this.pending.size === 0 && this.sweepTimer) {
        clearInterval(this.sweepTimer);
        this.sweepTimer = null;
      }
    }, SWEEP_MS);
    this.sweepTimer.unref?.();
  }

  dispose(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  private applyLocked(
    sessionId: string,
    v: { model?: string; effort?: string }
  ): Promise<ApplyResult> {
    const run = this.apply(sessionId, v).finally(() => {
      this.applying.delete(sessionId);
      this.refresh(sessionId);
    });
    this.applying.set(sessionId, run);
    return run;
  }

  private settingsFile(sessionId: string): string | null {
    const dir = this.deps.configDirOf(sessionId);
    return dir ? path.join(dir, 'settings.json') : null;
  }

  private async apply(
    sessionId: string,
    v: { model?: string; effort?: string }
  ): Promise<ApplyResult> {
    let pane: string;
    try {
      pane = await this.deps.capture(sessionId, CAPTURE_LINES);
    } catch {
      return {
        outcome: 'refused',
        reason: 'no_session',
        message: 'Could not read the session.',
        state: this.stateFor(sessionId),
      };
    }
    if (this.deps.hasChoiceBox(sessionId, pane)) {
      return {
        outcome: 'refused',
        reason: 'prompt',
        message: 'A question or permission box is open in the session. Answer it first.',
        state: this.stateFor(sessionId),
      };
    }
    if (this.deps.agentOf(sessionId) === 'codex') return this.applyCodex(sessionId, v, pane);
    const file = this.settingsFile(sessionId);
    const snap = file ? snapshotSettings(file) : null;
    const done: { model?: string; effort?: string } = {};
    let result: ApplyResult | null = null;
    try {
      const steps: Array<{ kind: 'model' | 'effort'; value: string }> = [];
      if (v.model) steps.push({ kind: 'model', value: v.model });
      if (v.effort) steps.push({ kind: 'effort', value: v.effort });
      let pre: string | undefined = pane;
      for (const step of steps) {
        const r = await this.runCommand(sessionId, step.kind, step.value, pre);
        pre = undefined;
        if (r) {
          result = r;
          break;
        }
        done[step.kind] = step.value;
      }
    } finally {
      if (snap) {
        await this.sleep(300);
        const outcome = restoreSettings(snap);
        if (outcome !== 'unchanged')
          this.log(`settings.json after switch in "${sessionId}": ${outcome}`);
        // The CLI may write its settings a moment after the pane shows the result.
        setTimeout(() => {
          const late = restoreSettings(snap);
          if (late !== 'unchanged')
            this.log(`settings.json (late) after switch in "${sessionId}": ${late}`);
        }, 2000).unref?.();
      }
    }
    if (done.model || done.effort) this.remember(sessionId, done);
    if (result) {
      // A partial success (model switched, effort refused) still reports the failure.
      return { ...result, state: this.stateFor(sessionId) };
    }
    this.log(`switched "${sessionId}" (${done.model ?? '-'} / ${done.effort ?? '-'})`);
    return { outcome: 'applied', state: this.stateFor(sessionId) };
  }

  /** Record a switch that went through (state, launch config for restarts). */
  private remember(sessionId: string, done: { model?: string; effort?: string }): void {
    this.confirmed.set(sessionId, { ...done, at: this.now() });
    const prev = this.deps.launchConfig(sessionId) ?? {};
    this.deps.saveConfig(sessionId, {
      model: done.model ?? prev.model,
      effort: done.effort ?? prev.effort,
    });
  }

  /** Codex: one inline `/model` command (see agents/codex/model-picker.ts). */
  private async applyCodex(
    sessionId: string,
    v: { model?: string; effort?: string },
    pane: string
  ): Promise<ApplyResult> {
    const cat = this.catalogFor(sessionId);
    const model = v.model ? resolveAlias(cat, v.model) : undefined;
    let effort = v.effort;
    if (model && !effort) {
      // `/model <slug>` alone resets to the model's default level: keep the
      // chat's current one when the new model offers it.
      const cur = this.stateFor(sessionId)?.effort;
      const opt = cat.models.find((m) => m.id === model);
      if (cur && cur !== 'auto' && opt?.efforts.includes(cur)) effort = cur;
    }
    const want = {
      ...(model ? { model, label: labelFor(cat, model) } : {}),
      ...(effort ? { effort } : {}),
    };
    const dir = this.deps.configDirOf(sessionId);
    const snap = dir ? snapshotCodexConfig(path.join(dir, 'config.toml')) : null;
    let sentAt = this.now();
    let r: Awaited<ReturnType<typeof switchCodexModel>>;
    try {
      r = await switchCodexModel(
        {
          capture: async () => {
            try {
              return await this.deps.capture(sessionId, CAPTURE_LINES);
            } catch {
              return null;
            }
          },
          send: async (text) => {
            sentAt = this.now();
            return this.deps.send(sessionId, text);
          },
          pressKey: (key) => this.deps.pressKey(sessionId, key),
          sleep: (ms) => this.sleep(ms),
          transcriptConfirms: () => {
            const t = this.deps.transcriptState(sessionId);
            return (
              !!t?.at &&
              t.at >= sentAt - 1000 &&
              (!model || t.model === model) &&
              (!effort || t.effort === effort)
            );
          },
        },
        want,
        { pane, timeoutMs: VERIFY_TIMEOUT_MS }
      );
    } finally {
      if (snap) {
        const outcome = restoreCodexConfig(snap);
        if (outcome !== 'unchanged')
          this.log(`config.toml after switch in "${sessionId}": ${outcome}`);
      }
    }
    if (r.ok) {
      this.remember(sessionId, {
        ...(model ? { model: r.model ?? model } : {}),
        ...(effort || r.effort ? { effort: r.effort ?? effort } : {}),
      });
      this.log(`switched "${sessionId}" (${model ?? '-'} / ${effort ?? '-'})`);
      return { outcome: 'applied', state: this.stateFor(sessionId) };
    }
    this.log(`codex switch in "${sessionId}" failed: ${r.trace.join(' | ')}`);
    const state = this.stateFor(sessionId);
    switch (r.error) {
      case 'picker_open':
        return { outcome: 'refused', reason: 'prompt', message: r.message, state };
      case 'no_pane':
        return { outcome: 'refused', reason: 'no_session', message: r.message, state };
      case 'send_refused': {
        const reason =
          r.sendReason === 'draft' || r.sendReason === 'typing' || r.sendReason === 'no_session'
            ? r.sendReason
            : r.sendReason === 'trust' || r.sendReason === 'choice'
              ? 'prompt'
              : 'not_verified';
        return {
          outcome: reason === 'not_verified' ? 'not_applied' : 'refused',
          reason,
          message: r.message,
          state,
        };
      }
      default:
        return { outcome: 'not_applied', reason: 'not_verified', message: r.message, state };
    }
  }

  /** Type one command and verify it; null = applied, else the failure response. */
  private async runCommand(
    sessionId: string,
    kind: 'model' | 'effort',
    value: string,
    prePane?: string
  ): Promise<ApplyResult | null> {
    const command = `/${kind} ${value}`;
    const echoes = (p: string) => countEchoes(p, command);
    let before = 0;
    try {
      before = echoes(prePane ?? (await this.deps.capture(sessionId, CAPTURE_LINES)));
    } catch {
      /* counted as 0 */
    }
    const sentAt = this.now();
    const sent = await this.deps.send(sessionId, command);
    if (!sent.ok) {
      const reason =
        sent.reason === 'draft' || sent.reason === 'typing' || sent.reason === 'no_session'
          ? sent.reason
          : sent.reason === 'trust' || sent.reason === 'choice'
            ? 'prompt'
            : 'not_verified';
      return {
        outcome: reason === 'not_verified' ? 'not_applied' : 'refused',
        reason,
        message: sent.message,
      };
    }
    let confirmed = false;
    for (let waited = 0; waited <= VERIFY_TIMEOUT_MS; waited += VERIFY_POLL_MS) {
      await this.sleep(VERIFY_POLL_MS);
      const t = this.deps.transcriptState(sessionId)?.switched;
      if (t && t.at >= sentAt - 1000 && (kind === 'model' ? !!t.modelLabel : t.effort === value)) {
        return null;
      }
      let pane: string;
      try {
        pane = await this.deps.capture(sessionId, CAPTURE_LINES);
      } catch {
        continue;
      }
      const box = parseClaudeSwitchConfirm(pane);
      if (box) {
        if (!confirmed) {
          confirmed = true;
          this.log(`answering "${box.yesLabel}" in "${sessionId}"`);
          await this.deps.pressKey(sessionId, box.confirmKey);
        }
        continue;
      }
      if (echoes(pane) > before) {
        const res = readClaudeSwitchResult(pane, command);
        if (res?.ok) return null;
        if (res && !res.ok) {
          return { outcome: 'not_applied', reason: 'not_verified', message: res.text };
        }
      } else {
        const res = readClaudeSwitchResult(pane, command);
        if (res && !res.ok && /^Kept model as/.test(res.text) && confirmed) {
          return { outcome: 'not_applied', reason: 'not_verified', message: res.text };
        }
      }
    }
    return {
      outcome: 'not_applied',
      reason: 'not_verified',
      message: `Sent ${command}, but the session did not confirm it.`,
    };
  }
}

function countEchoes(pane: string, command: string): number {
  // eslint-disable-next-line no-control-regex
  const plain = pane.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const re = new RegExp(
    `^\\s*[❯›>]\\s*${command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`,
    'gm'
  );
  return (plain.match(re) || []).length;
}
