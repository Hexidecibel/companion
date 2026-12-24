/**
 * Live permission mode scenarios for bin/test-cc-contract
 * (`permission-mode-auto`, `permission-mode-bypass`): the REAL
 * PermissionModeService + InputInjector against `claude --model haiku` on the
 * caller's private tmux server, in a throwaway CLAUDE_CONFIG_DIR.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { defaultAgent } from '../src/agents';
import { claudeCommand } from '../src/agents/claude/terminal';
import { parsePaneFooter } from '../src/background-work';
import { InputInjector } from '../src/input-injector';
import {
  ClaudePermissionModeTracker,
  type TranscriptPermissionMode,
} from '../src/model/transcript-state';
import { paneShowsWork } from '../src/permission-mode/modes';
import type { PermissionMode } from '../src/permission-mode/protocol';
import { PermissionModeService } from '../src/permission-mode/service';
import { stripAnsi } from '../src/prompt-guard';
import { makeConfig } from './cc-contract-model';

interface Ctx {
  log: (s: string) => void;
  fail: (what: string, expected: unknown, got: unknown) => void;
  outDir: string;
  ver: string;
  wanted: (name: string) => boolean;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const tmux = (args: string[]): string =>
  execFileSync('tmux', args, { encoding: 'utf8', timeout: 10000 });

async function waitFor(fn: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) return false;
    await sleep(200);
  }
  return true;
}

function transcriptMode(cfg: string): TranscriptPermissionMode | null {
  const t = new ClaudePermissionModeTracker();
  const root = path.join(cfg, 'projects');
  if (!fs.existsSync(root)) return null;
  for (const d of fs.readdirSync(root)) {
    for (const f of fs.readdirSync(path.join(root, d))) {
      if (!f.endsWith('.jsonl')) continue;
      for (const line of fs.readFileSync(path.join(root, d, f), 'utf8').split('\n')) {
        try {
          t.add(JSON.parse(line));
        } catch {
          /* blank or partial line */
        }
      }
    }
  }
  return t.state();
}

export async function runPermissionModeScenarios(c: Ctx): Promise<void> {
  // One after the other: both use the injector's and the user's one login.
  if (c.wanted('permission-mode-auto')) await run(c, 'permission-mode-auto', 'auto');
  if (c.wanted('permission-mode-bypass'))
    await run(c, 'permission-mode-bypass', 'bypassPermissions');
}

async function run(c: Ctx, name: string, launch: PermissionMode): Promise<void> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ccpw-'));
  const made = makeConfig(work);
  if ('skip' in made) {
    c.log(`${name}: skipped (${made.skip})`);
    fs.rmSync(work, { recursive: true, force: true });
    return;
  }
  const cfg = made.dir;
  const session = 'ccp';
  c.log(`- ${name}`);
  const capture = (): string => {
    try {
      return tmux(['capture-pane', '-t', session, '-p', '-e', '-S', '-40']);
    } catch {
      return '';
    }
  };
  const footer = () => parsePaneFooter(capture())?.mode;
  const idle = () => !!footer() && !paneShowsWork(capture());
  const injector = new InputInjector(session);
  const visited: PermissionMode[] = [];
  const svc = new PermissionModeService({
    agentOf: () => 'claude',
    transcriptState: () => transcriptMode(cfg),
    launchConfig: () => ({ mode: launch }),
    saveMode: () => undefined,
    isWorking: () => false, // the pane check alone must catch a running turn here
    hasPendingPrompt: () => !!defaultAgent().terminal.detectActiveChoicePrompt(capture()),
    sessionExists: () => injector.checkSessionExists(session),
    capture: async () => {
      const pane = capture();
      const mode = parsePaneFooter(pane)?.mode;
      if (mode && mode !== visited[visited.length - 1]) visited.push(mode);
      return pane;
    },
    pressCycleKey: (id, check, opts) => injector.pressKeyGuarded('BTab', id, check, opts),
    withHold: (id, fn) => injector.withHold(id, fn),
    broadcast: () => undefined,
    log: (l) => c.log(`    ${l}`),
  });
  const go = async (mode: PermissionMode, want: string, reason?: string) => {
    const r = await svc.request({ sessionId: session, mode });
    const shown = footer();
    fs.writeFileSync(path.join(c.outDir, `${name}-cc${c.ver}-${mode}.txt`), capture() + '\n');
    if (r.outcome !== want || (reason && r.reason !== reason))
      c.fail(`${name}: -> ${mode}`, `${want} ${reason ?? ''}`, r);
    if (want === 'applied' && shown !== mode) c.fail(`${name}: footer after`, mode, shown);
    return r;
  };
  const turn = async (text: string): Promise<boolean> => {
    const r = await injector.sendInputDetailed(text, session);
    if (!r.ok) c.fail(`${name}: send a turn`, 'ok', r);
    return r.ok && (await waitFor(() => paneShowsWork(capture()), 15000));
  };

  try {
    tmux([
      ...['new-session', '-d', '-s', session, '-x', '120', '-y', '45', '-c', work],
      `env -u ANTHROPIC_API_KEY CLAUDE_CONFIG_DIR=${cfg} ${claudeCommand(launch, { model: 'haiku' })}`,
    ]);
    const trust = () => defaultAgent().terminal.detectActiveChoicePrompt(capture())?.kind;
    await waitFor(() => idle() || trust() === 'trust', 60000);
    if (trust() === 'trust') {
      // The one-time bypass warning of the throwaway config.
      await injector.sendChoice([0], 2, false, undefined, session, { answerTrust: true });
    }
    if (!(await waitFor(idle, 60000)) || footer() !== launch) {
      c.fail(`${name}: start`, `ready in ${launch}`, stripAnsi(capture()));
      return;
    }

    const order: PermissionMode[] =
      launch === 'auto'
        ? ['plan', 'acceptEdits', 'manual', 'auto']
        : ['plan', 'acceptEdits', 'manual', 'auto', 'bypassPermissions'];
    for (const mode of order) await go(mode, 'applied');
    c.log(`    footers seen: ${visited.join(' > ')}`);
    const lap =
      launch === 'auto'
        ? 'auto > manual > acceptEdits > plan > auto'
        : 'bypassPermissions > auto > manual > acceptEdits > plan > bypassPermissions';
    if (!visited.join(' > ').startsWith(lap)) c.fail(`${name}: cycle order`, lap, visited);

    if (launch === 'auto') {
      const n = visited.length;
      await go('bypassPermissions', 'refused', 'unavailable');
      if (visited.length !== n) c.fail(`${name}: bypass refused without a key`, n, visited.length);
    }

    // A running turn is refused; the transcript records the mode with that turn.
    const now = footer();
    if (await turn('Use the Bash tool to run exactly: sleep 6. Then reply with only OK.')) {
      await go('plan', 'refused', 'busy');
      if (footer() !== now) c.fail(`${name}: busy session untouched`, now, footer());
      if (!(await waitFor(idle, 90000))) c.fail(`${name}: turn ends`, 'idle', stripAnsi(capture()));
      const t = transcriptMode(cfg);
      if (t?.mode !== now) c.fail(`${name}: transcript mode`, now, t);
      await go('acceptEdits', 'applied');
      const after = transcriptMode(cfg);
      c.log(`    transcript right after an idle switch to acceptEdits: ${after?.mode}`);
    } else {
      c.fail(`${name}: a turn starts`, 'working footer', stripAnsi(capture()));
    }
  } finally {
    try {
      tmux(['kill-session', '-t', session]);
    } catch {
      /* gone */
    }
    await sleep(500);
    fs.rmSync(cfg, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  }
}
