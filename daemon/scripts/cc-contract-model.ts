/**
 * Live model / effort switch scenarios for bin/test-cc-contract
 * (`model_switch`, `effort_switch`, `effort_error`).
 *
 * Runs the REAL ModelService (src/model/service.ts) against a second
 * `claude --model haiku` on the caller's private tmux server, under a
 * THROWAWAY CLAUDE_CONFIG_DIR (credentials copied in, removed afterwards), so
 * /model and /effort can never write the user's real settings.json. Checks:
 *   - the switch is applied and verified (pane / transcript), a "Switch
 *     model?" confirmation answered;
 *   - settings.json is byte-identical afterwards (the per-chat guarantee);
 *   - the next turn in the transcript runs on the new model / effort;
 *   - a refused /effort is read as a failure with the CLI's text.
 * Every capture is saved as a candidate fixture (model-cc<ver>-live-*.txt).
 * Skipped when there is no copyable subscription login or its token expires
 * soon (a refresh in the copy could rotate the user's refresh token).
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { InputInjector } from '../src/input-injector';
import { defaultAgent } from '../src/agents';
import { stripAnsi } from '../src/prompt-guard';
import { ModelService } from '../src/model/service';
import { ClaudeModelTracker, type TranscriptModelState } from '../src/model/transcript-state';
import { readClaudeSwitchResult } from '../src/agents/claude/model-switch';

export const MODEL_SCENARIOS = ['model_switch', 'effort_switch', 'effort_error'];

interface Ctx {
  log: (s: string) => void;
  fail: (what: string, expected: unknown, got: unknown) => void;
  outDir: string;
  ver: string;
  wanted: (name: string) => boolean;
}

const SESSION = 'ccm';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function tmux(args: string[]): string {
  return execFileSync('tmux', args, { encoding: 'utf8', timeout: 10000 });
}
function capture(): string {
  try {
    return tmux(['capture-pane', '-t', SESSION, '-p', '-e', '-S', '-80']);
  } catch {
    return '';
  }
}
async function waitFor<T>(
  fn: () => T | null | undefined | false,
  ms: number,
  every = 300
): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}
function idle(pane: string): boolean {
  const plain = stripAnsi(pane);
  return (
    /^\s*❯/m.test(plain) &&
    !/esc to interrupt/i.test(plain) &&
    !defaultAgent().terminal.detectActiveChoicePrompt(pane)
  );
}

/** Throwaway config dir: credentials + onboarding flags + a trusted work dir. Null = cannot run. */
export function makeConfig(work: string): { dir: string } | { skip: string } {
  const home = os.homedir();
  const credSrc = path.join(home, '.claude', '.credentials.json');
  let cred: string;
  try {
    cred = fs.readFileSync(credSrc, 'utf8');
  } catch {
    return { skip: 'no ~/.claude/.credentials.json (subscription login) to copy' };
  }
  // A refresh in the copy could rotate the user's refresh token: only run on a
  // token with time left, so the copy never needs to refresh. (Never printed.)
  let expiresAt = 0;
  try {
    expiresAt = Number(JSON.parse(cred)?.claudeAiOauth?.expiresAt) || 0;
  } catch {
    /* unknown shape */
  }
  if (expiresAt < Date.now() + 20 * 60 * 1000) {
    return { skip: 'the login token expires within 20 min; run once Claude Code has refreshed it' };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccm-'));
  fs.chmodSync(dir, 0o700);
  fs.writeFileSync(path.join(dir, '.credentials.json'), cred, { mode: 0o600 });
  let src: Record<string, unknown> = {};
  try {
    src = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
  } catch {
    /* fresh install: onboarding may show; the start wait fails loudly */
  }
  const keep = [
    'hasCompletedOnboarding',
    'lastOnboardingVersion',
    'userID',
    'machineID',
    'migrationVersion',
    'lastReleaseNotesSeen',
    'installMethod',
    'effortCalloutDismissed',
    'effortCalloutV2Dismissed',
  ];
  const doc: Record<string, unknown> = {};
  for (const k of keep) if (k in src) doc[k] = src[k];
  for (const k of Object.keys(src)) if (/Migration|Notice|Nudge|OptIn/.test(k)) doc[k] = src[k];
  doc.autoUpdates = false;
  doc.projects = {
    [work]: { hasTrustDialogAccepted: true, allowedTools: [], hasCompletedProjectOnboarding: true },
  };
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify(doc));
  fs.writeFileSync(
    path.join(dir, 'settings.json'),
    JSON.stringify({ theme: 'dark' }, null, 2) + '\n'
  );
  return { dir };
}

function transcriptState(cfg: string, work: string): TranscriptModelState | null {
  const pdir = path.join(cfg, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'));
  let files: string[] = [];
  try {
    files = fs
      .readdirSync(pdir)
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => path.join(pdir, f))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  } catch {
    return null;
  }
  if (!files[0]) return null;
  const t = new ClaudeModelTracker();
  for (const line of fs.readFileSync(files[0], 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      t.add(JSON.parse(line));
    } catch {
      /* partial line */
    }
  }
  return t.state();
}

export async function runModelScenarios(c: Ctx): Promise<void> {
  if (!MODEL_SCENARIOS.some(c.wanted)) return;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ccmw-'));
  const made = makeConfig(work);
  if ('skip' in made) {
    c.log(`model scenarios: skipped (${made.skip})`);
    fs.rmSync(work, { recursive: true, force: true });
    return;
  }
  const cfg = made.dir;
  const settingsFile = path.join(cfg, 'settings.json');
  const settingsBefore = fs.readFileSync(settingsFile, 'utf8');
  const injector = new InputInjector(SESSION);
  let shot = 0;
  const save = (tag: string, pane: string) =>
    fs.writeFileSync(
      path.join(c.outDir, `model-cc${c.ver}-live-${++shot}-${tag}.txt`),
      pane + '\n'
    );
  const svc = new ModelService({
    agentOf: () => 'claude',
    configDirOf: () => cfg,
    transcriptState: () => transcriptState(cfg, work),
    launchConfig: () => ({ model: 'haiku' }),
    saveConfig: () => undefined,
    isWorking: () => !idle(capture()),
    sessionExists: () => injector.checkSessionExists(SESSION),
    send: (_id, text) => injector.sendInputDetailed(text, SESSION),
    capture: async () => capture(),
    pressKey: (_id, key) => injector.sendKeypress(key, SESSION),
    hasChoiceBox: (_id, pane) => !!defaultAgent().terminal.detectActiveChoicePrompt(pane),
    broadcast: () => undefined,
    log: (l) => c.log(`    ${l}`),
  });
  const turn = async (what: string): Promise<boolean> => {
    const r = await injector.sendInputDetailed('Reply with only the word OK.', SESSION);
    if (!r.ok) {
      c.fail(`${what}: send a turn`, 'ok', r);
      return false;
    }
    await sleep(1500);
    return !!(await waitFor(() => idle(capture()), 90000));
  };
  const settingsKept = (what: string) => {
    const after = fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf8') : null;
    const same = (() => {
      try {
        return (
          after !== null &&
          JSON.stringify(JSON.parse(after)) === JSON.stringify(JSON.parse(settingsBefore))
        );
      } catch {
        return false;
      }
    })();
    if (!same) c.fail(`${what}: settings.json restored (per-chat switch)`, settingsBefore, after);
  };

  try {
    tmux([
      'new-session',
      '-d',
      '-s',
      SESSION,
      '-x',
      '120',
      '-y',
      '50',
      '-c',
      work,
      `env -u ANTHROPIC_API_KEY -u CLAUDE_CODE_EFFORT_LEVEL CLAUDE_CONFIG_DIR=${cfg} claude --model haiku`,
    ]);
    if (!(await waitFor(() => idle(capture()), 90000))) {
      c.fail('model: start', 'Claude prompt ready', stripAnsi(capture()));
      return;
    }
    // A conversation exists: /model then asks "Switch model?" (warm cache).
    if (!(await turn('model: warm-up'))) return;

    if (c.wanted('model_switch')) {
      c.log('- model_switch');
      const r = await svc.request({ sessionId: SESSION, model: 'sonnet' });
      save('model-switch', capture());
      if (r.outcome !== 'applied') c.fail('model_switch: outcome', 'applied', r);
      await sleep(2500); // the late restore pass
      settingsKept('model_switch');
      if (await turn('model_switch: next turn')) {
        const t = transcriptState(cfg, work);
        if (!t?.model?.includes('sonnet'))
          c.fail('model_switch: next turn model', 'claude-sonnet-*', t);
      }
    }

    if (c.wanted('effort_switch')) {
      c.log('- effort_switch');
      const r = await svc.request({ sessionId: SESSION, effort: 'low' });
      save('effort-switch', capture());
      if (r.outcome !== 'applied' && r.outcome !== 'unchanged')
        c.fail('effort_switch: outcome', 'applied', r);
      await sleep(2500);
      settingsKept('effort_switch');
      if (await turn('effort_switch: next turn')) {
        const t = transcriptState(cfg, work);
        if (t?.effort !== 'low') c.fail('effort_switch: next turn effort', 'low', t);
      }
    }

    if (c.wanted('effort_error')) {
      c.log('- effort_error');
      const sent = await injector.sendInputDetailed('/effort bogus', SESSION);
      if (!sent.ok) c.fail('effort_error: send', 'ok', sent);
      const res = await waitFor(() => readClaudeSwitchResult(capture(), '/effort bogus'), 8000);
      save('effort-error', capture());
      if (!res || res.ok || !/bogus/.test(res.text))
        c.fail('effort_error: refused with the CLI text', 'ok:false', res);
    }
  } finally {
    svc.dispose();
    try {
      tmux(['kill-session', '-t', SESSION]);
    } catch {
      /* gone */
    }
    await sleep(500);
    fs.rmSync(cfg, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  }
}
