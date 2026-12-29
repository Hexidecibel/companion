/**
 * Prompts that are recognized but cannot be read: looked at twice before anybody hears of
 * them, logged by a code, shown as plain text, and never answered. The panes are real
 * captures with parts cut away.
 */
import * as fs from 'fs';
import * as path from 'path';
import { visibleBoxText } from '../agents/claude/unreadable-box';
import { claudeTerminal } from '../agents/claude/terminal';
import { AutoApprovalService } from '../auto-approval';
import { APPROVAL_TEXT_MAX, promptNotification, unreadableSource } from '../pending-prompt';
import { registerInputHandlers } from '../handlers/input';
import { registerSessionHandlers } from '../handlers/session';
import { InputInjector } from '../input-injector';
import { SessionWatcher } from '../watcher';
import { RECHECK_DELAY_MS, RECHECK_MAX } from '../unreadable-recheck';
import type { HandlerContext } from '../handler-context';

const FX = path.join(__dirname, 'fixtures');
const read = (f: string) => fs.readFileSync(path.join(FX, `${f}.txt`), 'utf8');
const real = (f: string) => read(`approval/cc2.1.358-${f}`);
const detect = (p: string) => claudeTerminal.detectActiveChoicePrompt(p);
// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
/** Without the lines above the last one that matches (that one stays unless `after`). */
function cutTop(pane: string, re: RegExp, after = 0): string {
  const lines = pane.split('\n');
  const at = lines.map((l) => re.test(plain(l))).lastIndexOf(true);
  expect(at).toBeGreaterThan(0);
  return lines.slice(at + after).join('\n');
}
const without = (pane: string, re: RegExp) =>
  pane
    .split('\n')
    .filter((l) => !re.test(plain(l)))
    .join('\n');

const BASH = real('bash-touch-w80x24');
const TALL = real('bash-tall-w80x24');
/** A long line wraps: its second part has no "│". */
const WRAPPED = TALL.replace(/(.*row 33)/, `$1 ${'x'.repeat(60)}\n   secret-tail-of-the-line`);
const AUTO = read('permission-mode/removal-cc2.1.357-w60');
const AUTO_CUT = cutTop(AUTO, /^ Run shell command/, 2);
const PLAN = real('plan-w80x24');
const PLAN_BARE = without(PLAN, /^(?:▔|\s*[╌─])/);
const NO_HINT = without(BASH, /esc to cancel/);
const TYPED = read('cc-contract/auq-cc2.1.358-typed-w80-s3');
const TYPED_CUT = cutTop(TYPED, /Third floor/);
const REVIEW_CUT = cutTop(read('cc-contract/auq-cc2.1.357-review-wrapped-w60-s1'), /Submit: {2}/);
const REVIEW_ROWS = cutTop(REVIEW_CUT, /1\. Submit answers/);
const OLD_REVIEW = fs
  .readdirSync(path.join(FX, 'cc-contract'))
  .filter((f) => /^auq-cc2\.1\.323.*\.txt$/.test(f))
  .map((f) => read(`cc-contract/${f.slice(0, -4)}`))
  .find((p) => /Submit answers/.test(p))!;
const OLD_SINGLE = read('cc-contract/auq-cc2.1.323-single-w120-s1');

const CASES: Array<[string, string, string, string]> = [
  ['a tall command with a wrapped line', WRAPPED, 'approval', 'cut_kind'],
  ['a tall command without its gutter', TALL.replace(/│/g, ' '), 'approval', 'cut_kind'],
  ["auto mode's box with its top cut", AUTO_CUT, 'auto', 'top_cut'],
  ['a plan without border or rule', PLAN_BARE, 'approval', 'no_box'],
  ['a box whose hint is not drawn yet', NO_HINT, 'approval', 'hint'],
  ['a row being amended', real('amend-yes-w80x24'), 'approval', 'field_open'],
  ['a cut question with a typed answer', TYPED_CUT, 'question', 'top_cut'],
  ['a cut review', REVIEW_CUT, 'question', 'top_cut'],
  ['only the rows of a review', REVIEW_ROWS, 'question', 'top_cut'],
  ['a cut review, older box', cutTop(OLD_REVIEW, /Ready to submit/), 'question', 'top_cut'],
  ['a cut question, older box', cutTop(OLD_SINGLE, /^❯ 1\. /), 'question', 'top_cut'],
];

function session(pane: string) {
  const state = { pane: pane as string | null, next: [] as string[], captures: 0, screens: 0 };
  const keys: string[] = [];
  const events: string[] = [];
  const inj = new InputInjector('s', { sleep: async () => undefined });
  Object.assign(inj, {
    runTmux: async (a: string[]) => {
      if (a[0] === 'send-keys') keys.push(a.slice(3).join(' '));
      if (a[0] === 'display-message') {
        state.screens++;
        return { status: 0, stdout: `80 24\n${state.pane}`, stderr: '' };
      }
      if (a[0] === 'capture-pane') {
        state.captures++;
        return state.pane === null
          ? { status: 1, stdout: '', stderr: 'x' }
          : { status: 0, stdout: state.pane, stderr: '' };
      }
      return { status: 0, stdout: '', stderr: '' };
    },
  });
  // Not the real tmux: its sessions would take the place of this one.
  jest.spyOn(SessionWatcher.prototype, 'refreshTmuxPaths').mockResolvedValue(undefined);
  const w = new SessionWatcher('/nonexistent', inj);
  w.on('pane-choice', () => events.push('pane-choice'));
  w.on('box-waiting', () => events.push('box-waiting'));
  (w as unknown as { tmuxPathBySession: Map<string, string> }).tmuxPathBySession.set('s', '/x');
  Object.assign(w, {
    getActiveSessionId: () => 's',
    getConversationChain: () => [],
    ensureConversationLoaded: () => false,
    getFreshMessages: () => [],
    getMessages: () => [],
    getStatus: () => ({ isWaitingForInput: true }),
    getRecaps: () => [],
    getTmuxSessionForConversation: () => 's',
  });
  const sent: Array<Record<string, any>> = [];
  const ctx = {
    send: (_ws: unknown, m: Record<string, unknown>) => sent.push(m),
    injector: inj,
    watcher: w,
    escalation: { acknowledgeSession: jest.fn() },
    tmux: { listSessions: async () => [{ name: 's' }] },
    pendingSentMessages: new Map(),
    tmuxSessionConfigs: new Map(),
    PENDING_SENT_TTL: 1,
  } as unknown as HandlerContext;
  const h = { ...registerInputHandlers(ctx), ...registerSessionHandlers(ctx) };
  const client = { ws: {} } as never;
  open.push(w);
  return {
    state,
    keys,
    events,
    w,
    inj,
    ctx,
    h,
    client,
    sent,
    note: () => w.noteStartupPane('s', state.pane!),
    card: async () => {
      const p = h.get_highlights(client, { sessionId: 's' }, 'r');
      await jest.advanceTimersByTimeAsync(RECHECK_DELAY_MS * RECHECK_MAX);
      await p;
      return sent[sent.length - 1].payload.highlights.at(-1)?.questions?.[0];
    },
  };
}

const open: SessionWatcher[] = [];
let log: jest.SpyInstance;
const reports = () =>
  log.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('Unreadable prompt'));
beforeEach(() => {
  jest.useFakeTimers();
  log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  open.splice(0).forEach((w) => w.stop());
  jest.useRealTimers();
  jest.restoreAllMocks();
});
const tick = (ms = RECHECK_DELAY_MS) => jest.advanceTimersByTimeAsync(ms);

describe('recognized, not readable: a kind and a reason, no options', () => {
  it.each(CASES)('%s', (_n, pane, kind, reason) => {
    const c = detect(pane)!;
    expect(c.options).toEqual([]);
    expect(unreadableSource(c)).toBe(kind);
    expect(c.unreadableReason).toBe(reason);
  });

  it('every real question and review, cut anywhere below its title: never a menu', () => {
    const files = fs
      .readdirSync(path.join(FX, 'cc-contract'))
      .filter((f) => /^auq-.*\.txt$/.test(f));
    for (const f of files) {
      const lines = read(`cc-contract/${f.slice(0, -4)}`).split('\n');
      const text = lines.map(plain);
      // The last title or tab bar.
      const title = text
        .map((l) => /^ {2}Ask(?: · | {2}\S)|^ [☐☒✔] \S|^← /.test(l))
        .lastIndexOf(true);
      for (let i = title + 1; i < lines.length; i++) {
        // Without two rows left nothing could be offered.
        if (text.slice(i).filter((l) => /^ {0,2}[❯ ] \d\. /.test(l)).length < 2) break;
        const c = detect(lines.slice(i).join('\n'));
        expect([f, i, c?.options ?? []]).toEqual([f, i, []]);
      }
    }
  });
});

describe('nothing is sent to it', () => {
  it.each(CASES)('%s', async (_n, pane) => {
    const s = session(pane);
    s.note();
    for (const settled of [false, true]) {
      if (settled) await tick(RECHECK_DELAY_MS * RECHECK_MAX);
      const shown = s.w.pendingPromptFor('s')?.signature;
      expect(!!shown).toBe(settled);
      for (const p of [
        { expectSignature: shown ?? 'x' },
        { expectSignature: shown ?? 'x', selectedLabels: ['Yes'] },
        { expectSignature: shown ?? 'x', otherText: 'hello' },
        { expectSignature: shown ?? 'x', submit: true },
        {},
      ]) {
        const base = { selectedIndices: [0], optionCount: 2, multiSelect: false };
        await s.h.send_choice(s.client, { ...base, tmuxSessionName: 's', ...p }, 'r');
        expect(s.sent.at(-1)).toMatchObject({ type: 'choice_sent', success: false });
      }
      // Straight to the injector, with and without the user's word for it.
      for (const o of [{}, { answerTrust: true }, { expectSignature: shown ?? 'x' }]) {
        const p = s.inj.sendChoiceDetailed([0], 2, false, undefined, 's', o);
        expect((await p).ok).toBe(false);
      }
      expect((await s.inj.sendInputDetailed('yes', 's')).ok).toBe(false);
      expect((await s.inj.cancelInputDetailed('s')).ok).toBe(false);
    }
    expect(s.keys).toEqual([]);
  });

  it('auto-approval leaves it alone', async () => {
    for (const [, pane] of CASES) {
      const s = session(pane);
      const auto = new AutoApprovalService({
        autoApproveTools: ['Bash'],
        isSessionAutoApproveEnabled: () => true,
        injector: s.inj,
      });
      s.w.on('box-waiting', () => void auto.handleBox('s'));
      const direct = auto.handleBox('s');
      await tick(20_000);
      expect(await direct).toBe(false);
      s.note();
      await tick(RECHECK_DELAY_MS * RECHECK_MAX);
      expect(s.keys).toEqual([]);
    }
  });
});

describe('looked at again first', () => {
  it('half drawn, then complete: nobody hears of the unreadable one', async () => {
    const s = session(NO_HINT);
    s.note();
    expect(s.w.pendingPromptFor('s')).toBeNull();
    expect(s.events).toEqual([]);
    // Whoever asks what is on screen gets the box from the start.
    expect(unreadableSource(s.w.onScreenChoiceFor('s'))).toBe('approval');
    s.state.pane = BASH;
    await tick();
    expect(s.events).toEqual(['box-waiting', 'pane-choice']);
    expect(s.w.pendingPromptFor('s')).toMatchObject({ approval: { title: 'Bash command' } });
    expect(s.w.pendingPromptFor('s')!.autoConfirm).toBeUndefined();
    expect(reports()).toEqual([
      'Unreadable prompt in "s": kind=approval reason=hint pane=80x24 hidden=0 rows=4 retry=fixed',
    ]);
    expect(s.keys).toEqual([]);
  });

  it('get_highlights waits for it and shows the readable box', async () => {
    const s = session(NO_HINT);
    const p = s.h.get_highlights(s.client, { sessionId: 's' }, 'r');
    await tick(RECHECK_DELAY_MS - 1);
    expect(s.sent).toEqual([]);
    s.state.pane = BASH;
    await tick(1);
    await p;
    const q = s.sent[0].payload.highlights.at(-1).questions[0];
    expect(q.options.map((o: { label: string }) => o.label)).toContain('No');
    expect(q.autoConfirm).toBeUndefined();
  });

  it('still unreadable: announced once, one capture however many look, one log line', async () => {
    const s = session(AUTO_CUT);
    for (let i = 0; i < 5; i++) s.note();
    expect(s.events).toEqual([]);
    await tick();
    expect(s.state.captures).toBe(1);
    expect(s.events).toEqual(['box-waiting', 'pane-choice']);
    // Every later look: at once, no capture of its own, no word in the log.
    for (let i = 0; i < 5; i++) s.note();
    expect(s.w.isRechecking('s')).toBe(false);
    expect(s.w.pendingPromptFor('s')).toMatchObject({ autoConfirm: { openTerminal: true } });
    s.w.stop();
    await tick(5000);
    expect(s.state.captures).toBe(1);
    expect(s.events).toHaveLength(2);
    expect(reports()).toEqual([
      'Unreadable prompt in "s": kind=auto reason=top_cut pane=80x24 hidden=0 rows=2 retry=no',
    ]);
  });

  it('the countdown does not make it another prompt', async () => {
    const s = session(AUTO_CUT);
    s.note();
    await tick();
    s.state.pane = AUTO_CUT.replace('1:56', '1:31');
    expect(s.state.pane).not.toBe(AUTO_CUT);
    s.note();
    expect(s.w.isRechecking('s')).toBe(false);
  });

  it('a box that keeps changing is not looked at for ever', async () => {
    const s = session(WRAPPED);
    let n = 0;
    s.note();
    const inj = s.inj as unknown as { captureTmuxPane: () => Promise<string> };
    inj.captureTmuxPane = async () => WRAPPED.replace('row 30', `row ${100 + n++}`);
    await tick(RECHECK_DELAY_MS * RECHECK_MAX);
    expect(n).toBe(RECHECK_MAX);
    expect(s.w.isRechecking('s')).toBe(false);
    expect(s.w.pendingPromptFor('s')).toMatchObject({ autoConfirm: { openTerminal: true } });
  });

  it('the screen cannot be read again: shown as it was', async () => {
    const s = session(AUTO_CUT);
    s.note();
    s.state.pane = null;
    await tick(RECHECK_DELAY_MS * RECHECK_MAX);
    expect(s.w.pendingPromptFor('s')).toMatchObject({ autoConfirm: { openTerminal: true } });
    expect(reports()[0]).toMatch(/retry=failed$/);
  });

  it('gone at the second look: nothing to show', async () => {
    const s = session(NO_HINT);
    s.note();
    s.state.pane = '● Done.';
    await tick();
    expect(s.w.pendingPromptFor('s')).toBeNull();
    expect(s.w.onScreenChoiceFor('s')).toBeNull();
    expect(s.events).toEqual([]);
  });

  it('a readable prompt does not wait', () => {
    const s = session(BASH);
    s.note();
    expect(s.events).toEqual(['box-waiting', 'pane-choice']);
    expect(s.state.captures).toBe(0);
    expect(reports()).toEqual([]);
  });
});

describe('its visible text', () => {
  it('is on the card, and only there', async () => {
    const s = session(WRAPPED);
    const q = await s.card();
    expect(q).toMatchObject({
      options: [],
      autoConfirm: { openTerminal: true, source: 'approval' },
    });
    expect(q.autoConfirm.visibleText).toContain('secret-tail-of-the-line');
    expect(q.autoConfirm.topMayBeMissing).toBe(true);
    expect(q.approval).toBeUndefined();
    expect(q.promptSignature).toBeUndefined();
    // What the summary, pushes and Herald are made from.
    const prompt = s.w.pendingPromptFor('s')!;
    expect(prompt.autoConfirm).toEqual({
      openTerminal: true,
      source: 'approval',
      signature: prompt.signature,
    });
    expect(promptNotification(prompt)).toBe(
      'Open terminal to answer: Claude asks for your approval'
    );
    expect(JSON.stringify([prompt, s.w.attentionFor('s')])).not.toContain('secret-tail');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-tail');
  });

  it('a readable prompt has none', async () => {
    const s = session(BASH);
    expect((await s.card()).autoConfirm).toBeUndefined();
    expect(s.state.screens).toBe(0);
  });

  it('starts at the box, not in the conversation above it', () => {
    const lines = plain(AUTO).split('\n');
    expect(lines.join('\n')).toContain('● Running rm');
    const t = visibleBoxText(AUTO)!;
    expect(t.topMayBeMissing).toBeUndefined();
    expect(t.visibleText.split('\n')[0]).toBe(' Bash command');
    expect(t.visibleText).not.toMatch(/Running|⎿|─{10}|\x1b/); // eslint-disable-line no-control-regex
    // No border, conversation still on screen: from the box's own rule.
    const noBorder = visibleBoxText(without(AUTO, /^─/))!;
    expect(noBorder.visibleText).toMatch(/^╌{10,}\n rm -rf/);
    expect(noBorder.topMayBeMissing).toBe(true);
    // No rule either: from the question.
    const bare = visibleBoxText(without(AUTO, /^[─╌]/))!;
    expect(bare.visibleText).toMatch(/^ Do you want to proceed\?\n ❯ 1\. Yes/);
  });

  it('a plan without border or rule, below a conversation without its first line', () => {
    const t = visibleBoxText(`  the end of an answer\n\n${PLAN_BARE}`)!;
    expect(t.visibleText).toMatch(/^ {3}Would you like to proceed\?/);
    expect(t.topMayBeMissing).toBe(true);
  });

  it('is cut from the top when long, and holds no control characters', () => {
    const long = BASH.replace('touch', `${'y'.repeat(70)}\n `.repeat(200) + 'touch');
    const t = visibleBoxText(long)!;
    expect(t.visibleText.length).toBeLessThanOrEqual(APPROVAL_TEXT_MAX);
    expect(t.visibleText).toContain('esc to cancel');
    expect(t.topMayBeMissing).toBe(true);
    const odd = visibleBoxText(BASH.replace('touch', 'to\u202euch\u0007'))!;
    expect(odd.visibleText).toContain('touch');
    const links = visibleBoxText(read('auq-plan-mode-w80x24'))!;
    expect(links.visibleText).not.toMatch(/\]8;|\x1b/); // eslint-disable-line no-control-regex
  });
});
