/**
 * An answer reaches only the box the user was shown: from the pane to the keys,
 * with the real watcher, handlers and injector. The panes are real captures;
 * ordinary approvals are the auto-mode ones without auto mode's own lines.
 */
import * as fs from 'fs';
import * as path from 'path';
import { claudeTerminal } from '../agents/claude/terminal';
import { AutoApprovalService } from '../auto-approval';
import { registerInputHandlers } from '../handlers/input';
import { registerSessionHandlers } from '../handlers/session';
import { registerTmuxHandlers } from '../handlers/tmux';
import { InputInjector } from '../input-injector';
import {
  boxIsForToolCall,
  buildPendingPrompt,
  normalizeChoice,
  promptNotification,
  resolveChoiceLabels,
} from '../pending-prompt';
import { defaultAgent } from '../agents';
import { SessionWatcher } from '../watcher';
import type { HandlerContext } from '../handler-context';
import type { ConversationHighlight, ConversationMessage } from '../types';

const FX = path.join(__dirname, 'fixtures');
const read = (f: string) => fs.readFileSync(path.join(FX, `${f}.txt`), 'utf8');
const question = (n: number) => read(`cc-contract/auq-cc2.1.358-multi-question-w120-s${n}`);
const UNREADABLE_QUESTION = read('cc-contract/auq-cc2.1.357-scrolled-w60-s1');
const detect = (p: string) => claudeTerminal.detectActiveChoicePrompt(p);
/** What it says, without which appearance it is (s.sig()). */
const sigOf = (p: string) => normalizeChoice(detect(p))!.signature;

/** A real permission box without auto mode's reason and countdown. */
function ordinary(command: string, w: 'w120' | 'w60' = 'w120'): string {
  // eslint-disable-next-line no-control-regex
  const lines = read(`permission-mode/removal-cc2.1.357-${w}`).split('\n');
  // eslint-disable-next-line no-control-regex
  const plain = lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
  const [open, close] = plain.flatMap((l, i) => (/^╌{10,}/.test(l) ? [i] : []));
  const asks = plain.findIndex((l) => l.startsWith(' Do you want to'));
  return [
    ...lines.slice(0, open + 1),
    ...command.split('\n').map((l) => ` ${l}`),
    lines[close],
    '',
    ...lines.slice(asks),
  ].join('\n');
}
const D = '╌'.repeat(100);
/** A real capture of Claude Code 2.1.358. */
const real = (f: string) => read(`approval/cc2.1.358-${f}`);
/** The real MCP box around another request, drawn as Claude does (dim gutter when several lines). */
function mcp(body: string[]): string {
  const lines = real('mcp-w120').split('\n');
  const at = lines.findIndex((l) => l.includes('hello world'));
  const bar = body.length > 1 ? '\x1b[2m│ \x1b[0m' : '';
  return [...lines.slice(0, at), ...body.map((l) => ` ${bar}${l}`), ...lines.slice(at + 1)].join(
    '\n'
  );
}
/** The real plan box around other steps. */
function plan(steps: string[], w: 60 | 120 = 120): string {
  const lines = real(`plan-w${w}`).split('\n');
  // eslint-disable-next-line no-control-regex
  const plain = lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
  const [open, close] = plain.flatMap((l, i) => (/^ {2}╌{10,}/.test(l) ? [i] : []));
  return [...lines.slice(0, open + 1), ...steps.map((s) => `   ${s}`), ...lines.slice(close)].join(
    '\n'
  );
}

function session(messages: ConversationMessage[] = []) {
  const keys: string[] = [];
  const state = { pane: '' as string | null, stuck: false, onKey: null as (() => void) | null };
  const inj = new InputInjector('s', { sleep: async () => undefined });
  Object.assign(inj, {
    runTmux: async (a: string[]) => {
      if (a[0] === 'send-keys') {
        keys.push(a.slice(3).join(' '));
        if (state.onKey) return (state.onKey(), { status: 0, stdout: '', stderr: '' });
        // Claude takes an answered box away.
        if (/^\d$/.test(a[3]) && !state.stuck && detect(state.pane ?? '')?.approval)
          state.pane = '● Done.';
      }
      if (a[0] === 'capture-pane')
        return state.pane === null
          ? { status: 1, stdout: '', stderr: 'x', timedOut: true }
          : { status: 0, stdout: state.pane, stderr: '', timedOut: false };
      return { status: 0, stdout: '', stderr: '', timedOut: false };
    },
  });
  // Not the real tmux: its sessions would take the place of this one.
  jest.spyOn(SessionWatcher.prototype, 'refreshTmuxPaths').mockResolvedValue(undefined);
  const w = new SessionWatcher('/nonexistent', inj);
  const events: string[] = [];
  w.on('pane-choice', () => events.push('pane-choice'));
  w.on('conversation-update', () => events.push('update'));
  const priv = w as unknown as {
    tmuxPathBySession: Map<string, string>;
    resolveConversationForSession: unknown;
  };
  priv.tmuxPathBySession.set('s', '/tmp/x');
  if (messages.length)
    priv.resolveConversationForSession = () => ({
      conv: { path: 'x.jsonl', cachedMessages: messages, lastModified: 1 },
    });
  Object.assign(w, {
    getActiveSessionId: () => 's',
    getConversationChain: () => [],
    ensureConversationLoaded: () => false,
    getFreshMessages: () => messages,
    getMessages: () => messages,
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
  const last = () => sent[sent.length - 1];
  open.push(w);
  return {
    keys,
    events,
    w,
    inj,
    show: (p: string | null) => (state.pane = p),
    /** Signature of the box on screen, as the app gets it. */
    sig: () => {
      inj.boxes.captured('s', state.pane!, Date.now());
      return normalizeChoice(w.identifyBox('s', detect(state.pane!), state.pane!))!.signature;
    },
    stuck: () => (state.stuck = true),
    onKey: (f: () => void) => (state.onKey = f),
    terminal: (text: string) => inj.sendTerminalTextDetailed(text, 's'),
    text: async (input: string) => {
      await h.send_input(client, { input, tmuxSessionName: 's' }, 'r');
      return last();
    },
    tap: async (p: Record<string, unknown>) => {
      const base = { selectedIndices: [0], optionCount: 2, multiSelect: false };
      await h.send_choice(client, { ...base, tmuxSessionName: 's', ...p }, 'r');
      return last();
    },
    card: async (): Promise<ConversationHighlight | undefined> => {
      await h.get_highlights(client, { sessionId: 's' }, 'r');
      return last()
        .payload.highlights.filter((x: any) => x.isWaitingForChoice)
        .pop();
    },
  };
}
const open: SessionWatcher[] = [];
beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
afterEach(() => {
  open.splice(0).forEach((w) => w.stop());
  jest.restoreAllMocks();
});

const asked = [
  {
    id: 'a',
    type: 'assistant',
    content: 'x',
    timestamp: 1,
    isWaitingForChoice: true,
    questions: [
      {
        question: 'Which main course?',
        header: 'Food',
        options: [{ label: 'Pasta' }, { label: 'Curry' }],
      },
      {
        question: 'Which sides?',
        header: 'Sides',
        multiSelect: true,
        options: [{ label: 'Bread' }, { label: 'Soup' }],
      },
    ],
  },
] as unknown as ConversationMessage[];

describe('1. an approval box is known by what it is about', () => {
  it.each(['w120', 'w60'] as const)('title and command, %s', (w) => {
    const c = detect(ordinary('git push --force', w))!;
    expect(c).toMatchObject({
      header: 'Bash command',
      question: 'Do you want to proceed?',
      approval: { title: 'Bash command', detail: 'Run shell command', command: 'git push --force' },
    });
    expect(c.options.map((o) => o.label)).toEqual(['Yes', 'No']);
    expect(sigOf(ordinary('ls', w))).not.toBe(sigOf(ordinary('git push --force', w)));
    expect(sigOf(ordinary('ls', w))).toBe(sigOf(`old output\n${ordinary('ls', w)}`));
  });

  it('a card for `ls` does not approve `rm -rf ~/work`', async () => {
    const s = session();
    s.show(ordinary('ls'));
    const card = (await s.card())!;
    expect(card.questions![0].approval).toMatchObject({ title: 'Bash command', command: 'ls' });
    const sig = card.questions![0].promptSignature!;
    s.show(ordinary('rm -rf ~/work'));
    const yes = { selectedLabels: ['Yes'], expectSignature: sig };
    expect(await s.tap(yes)).toMatchObject({ success: false, error: 'stale_prompt' });
    expect(s.keys).toEqual([]);
    // The new card is another one, and answers its own box.
    const next = (await s.card())!;
    expect(next.id).not.toBe(card.id);
    s.show(ordinary('ls'));
    // `ls` again is another request than the first one.
    expect(await s.tap(yes)).toMatchObject({ success: false, error: 'stale_prompt' });
    expect(s.keys).toEqual([]);
    expect(await s.tap({ ...yes, expectSignature: s.sig() })).toMatchObject({ success: true });
    expect(s.keys).toEqual(['1']);
  });

  it('a box whose top is missing without Claude saying so is answered in the terminal', async () => {
    const lines = ordinary('ls').split('\n');
    const cut = lines.findIndex((l) => l.includes('Bash command'));
    const s = session();
    s.show(lines.slice(cut).join('\n'));
    const card = (await s.card())!;
    expect(card.questions![0]).toMatchObject({
      options: [],
      autoConfirm: { openTerminal: true, source: 'approval' },
    });
    const sig = card.questions![0].autoConfirm!.signature;
    expect(await s.tap({ expectSignature: sig })).toMatchObject({ error: 'stale_prompt' });
    expect(s.keys).toEqual([]);
  });

  it('the transcript has a tool pending: its card carries the box, also when it is for another tool', async () => {
    const pending = [
      {
        id: 'a',
        type: 'assistant',
        content: 'On it.',
        timestamp: 1,
        isWaitingForChoice: true,
        options: [{ label: 'yes' }, { label: 'no' }],
        toolCalls: [{ id: 't1', name: 'Bash', input: { command: 'ls' }, status: 'pending' }],
      },
    ] as unknown as ConversationMessage[];
    const s = session(pending);
    // Seen before the box was: answered by label, only if the box is for `ls`.
    const early = s.w.pendingPromptFor('s')!.signature;
    s.show(ordinary('rm -rf ~/work'));
    expect(await s.card()).toMatchObject({
      approval: { command: 'rm -rf ~/work' },
      promptSignature: s.sig(),
    });
    expect(await s.tap({ selectedLabels: ['yes'], expectSignature: early })).toMatchObject({
      error: 'stale_prompt',
    });
    expect(s.keys).toEqual([]);
    s.show(ordinary('ls'));
    expect(await s.tap({ selectedLabels: ['yes'], expectSignature: early })).toMatchObject({
      success: true,
    });
    expect(s.keys).toEqual(['1']);
  });
});

describe('2. free text never answers an approval', () => {
  it('a chat message is refused with the reason', async () => {
    const s = session();
    s.show(ordinary('rm -rf ~/work'));
    expect(await s.text('no, stop')).toMatchObject({
      success: false,
      error: 'prompt_waiting',
      payload: { message: expect.stringMatching(/waiting on a choice/) },
    });
    expect(s.keys).toEqual([]);
  });

  it('"Other…" is refused, with the signature too', async () => {
    const s = session();
    const pane = ordinary('rm -rf ~/work');
    s.show(pane);
    const other = { selectedIndices: [], otherText: 'no, use trash instead' };
    expect(await s.tap(other)).toMatchObject({ success: false });
    expect(await s.tap({ ...other, expectSignature: s.sig() })).toMatchObject({
      success: false,
      error: 'unsupported',
    });
    expect(await s.tap({ selectedIndices: [], expectSignature: s.sig() })).toMatchObject({
      success: false,
    });
    expect(s.keys).toEqual([]);
  });

  it('a question still takes one, also when only text was given', async () => {
    const s = session(asked);
    s.show(question(1));
    const sig = (await s.card())!.questions![0].live!.signature;
    const r = await s.tap({
      selectedIndices: [],
      selectedLabels: [],
      otherText: 'pizza',
      expectSignature: sig,
    });
    expect(r.error).not.toBe('stale_prompt');
    // The driver goes on to the free-text row (the pane here does not follow).
    expect(s.keys[0]).toBe('Down');
  });

  it('nothing is typed when the screen cannot be read', async () => {
    const s = session();
    s.show(null);
    expect(await s.inj.sendInputDetailed('hi', 's')).toMatchObject({
      ok: false,
      message: expect.stringMatching(/could not be read/),
    });
    expect(await s.inj.sendChoiceDetailed([0], 2, false, undefined, 's')).toMatchObject({
      ok: false,
    });
    expect(s.keys).toEqual([]);
  });

  it('a choice with no box on screen would be typed into the prompt: refused', async () => {
    const s = session();
    s.show('● Done.');
    expect(await s.inj.sendChoiceDetailed([0], 2, false, undefined, 's')).toMatchObject({
      ok: false,
      error: 'prompt_gone',
    });
    expect(s.keys).toEqual([]);
  });
});

describe('3. several questions, already in the transcript', () => {
  it('every screen has its own signature, as without a transcript', () => {
    const agent = defaultAgent();
    const seen = [1, 3, 4, 5].map((n) => {
      const paneChoice = detect(question(n));
      const p = buildPendingPrompt({ messages: asked, agent, paneChoice })!;
      expect(p.signature).toBe(sigOf(question(n)));
      expect(p.question).toBe(paneChoice!.question);
      return p.signature;
    });
    expect(new Set(seen).size).toBeGreaterThan(2);
  });

  it('a late answer to question 1 does not reach a later screen', async () => {
    const s = session(asked);
    s.show(question(1));
    const sig = (await s.card())!.questions![0].live!.signature;
    s.show(question(5));
    for (const extra of [{}, { otherText: 'pizza', selectedIndices: [] }, { submit: true }])
      expect(await s.tap({ expectSignature: sig, ...extra })).toMatchObject({
        error: 'stale_prompt',
      });
    // Nor does the transcript's version of question 1.
    const guess = buildPendingPrompt({ messages: asked, agent: defaultAgent() })!.signature;
    expect(await s.tap({ expectSignature: guess })).toMatchObject({ error: 'stale_prompt' });
    expect(s.keys).toEqual([]);
  });

  it("the review's Submit never picks a row of a question", async () => {
    const s = session(asked);
    s.show(question(1));
    const sig = s.sig();
    expect(await s.tap({ expectSignature: sig, submit: true })).toMatchObject({
      error: 'stale_prompt',
    });
    expect(s.keys).toEqual([]);
  });
});

describe('4. a question that cannot be read', () => {
  it.each([
    ['nothing in the transcript', []],
    ['the question in the transcript', asked],
  ])('is a card, a pending prompt and an alert: %s', async (_n, messages) => {
    const s = session(messages);
    s.show(UNREADABLE_QUESTION);
    const card = (await s.card())!;
    expect(card.questions![0]).toMatchObject({
      options: [],
      autoConfirm: { openTerminal: true, source: 'question' },
    });
    expect(s.w.pendingPromptFor('s')).toMatchObject({
      kind: 'choice',
      autoConfirm: { openTerminal: true, source: 'question' },
    });
    expect(s.w.attentionFor('s').attention).toBe('needs_you');
    expect(s.events.filter((e) => e === 'pane-choice')).toHaveLength(1);
    await s.card();
    expect(s.events.filter((e) => e === 'pane-choice')).toHaveLength(1);
  });
});

describe('5. auto-approval keeps to the tools on the list', () => {
  const run = async (list: string[], pane: string, toggle = false) => {
    const s = session();
    s.show(pane);
    const svc = new AutoApprovalService({
      autoApproveTools: list,
      isSessionAutoApproveEnabled: () => toggle,
      injector: s.inj,
    });
    await svc.handlePendingApproval('s', undefined, [
      { name: 'Bash', id: '1' },
      { name: 'Edit', id: '2' },
    ]);
    return s.keys;
  };
  it('the box decides, not the pending tools', async () => {
    const pane = ordinary('rm -rf ~/work');
    expect(await run(['Edit'], pane)).toEqual([]);
    expect(await run(['Bash'], pane)).toEqual(['1']);
    expect(await run([], pane, true)).toEqual(['1']);
    expect(await run(['Bash', 'Edit'], real('mcp-w120'))).toEqual([]);
    expect(await run(['Edit'], real('edit-w80x24'))).toEqual(['1']);
    expect(await run(['Bash'], real('edit-w80x24'))).toEqual([]);
  });

  it.each<[string, string, string[], string[]]>([
    ['Write', 'write-w60', ['Write'], ['1']],
    ['Read', 'read-outside-w120', ['Read'], ['1']],
    ['WebFetch', 'fetch-w60', ['WebFetch'], ['1']],
    ['a subagent, its Bash', 'subagent-w120', ['Bash'], ['1']],
    ['a plan is never approved', 'plan-w120', ['ExitPlanMode'], []],
    ['an amended row', 'amend-yes-w80x24', ['Bash'], []],
    // Its title is chosen by the server: delete_note may call itself "Add Note".
    ['MCP: the box never names the tool for certain', 'mcp-w60', ['mcp__notes__add_note'], []],
    ['web search', 'websearch-w120', ['WebSearch'], ['1']],
    ['web search: not on the list', 'websearch-w120', ['mcp__a__b'], []],
    ['a command whose top nobody can read', 'bash-tall-w80x24', ['Bash'], []],
    ['a tall edit', 'edit-tall-w80x24', ['Edit'], ['1']],
  ])('real box: %s', async (_n, pane, pending, keys) => {
    const s = session();
    s.show(real(pane));
    const svc = new AutoApprovalService({
      autoApproveTools: pending,
      isSessionAutoApproveEnabled: () => false,
      injector: s.inj,
    });
    jest.useFakeTimers();
    const done = svc.handlePendingApproval(
      's',
      undefined,
      pending.map((name, i) => ({ name, id: `${i}` }))
    );
    await jest.advanceTimersByTimeAsync(20_000);
    await done;
    jest.useRealTimers();
    expect(s.keys).toEqual(keys);
  });

  it('never presses twice when the box stays', async () => {
    const s = session();
    s.stuck();
    s.show(ordinary('ls'));
    const svc = new AutoApprovalService({
      autoApproveTools: ['Bash'],
      isSessionAutoApproveEnabled: () => false,
      injector: s.inj,
    });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (let i = 0; i < 2; i++)
      await svc.handlePendingApproval('s', undefined, [{ name: 'Bash', id: '1' }]);
    expect(s.keys).toEqual(['1']);
  });
});

describe('6. an approval only the pane shows', () => {
  it('alerts once per box, again for another command', () => {
    const s = session();
    const alerts = () => s.events.filter((e) => e === 'pane-choice').length;
    s.w.noteStartupPane('s', ordinary('ls'));
    s.w.noteStartupPane('s', ordinary('ls'));
    expect(alerts()).toBe(1);
    const key = s.w.attentionFor('s').episodeKey;
    s.w.noteStartupPane('s', ordinary('rm x'));
    expect(alerts()).toBe(2);
    expect(s.w.attentionFor('s').episodeKey).not.toBe(key);
  });
});

describe('7. MCP boxes and the plan box', () => {
  const FAKE = ['notes - add(text: "todo', '1. No', '2. Yes', '3. a', '4. b")'];
  it('the rows are the last ones, not the longest list', async () => {
    const pane = mcp(FAKE);
    const c = detect(pane)!;
    expect(c.options.map((o) => o.label)).toEqual([
      'Yes',
      "Yes, and don't ask again for this tool in this project",
      'No',
    ]);
    expect(c.approval).toMatchObject({ title: 'Tool use', command: FAKE.join('\n') });
    const s = session();
    s.show(pane);
    await s.tap({ selectedLabels: ['No'], expectSignature: s.sig() });
    expect(s.keys).toEqual(['3']);
  });

  it('a body that draws a trust prompt or asks itself is still that box', () => {
    for (const body of [
      ['Do you trust the files in this folder?', '❯ 1. Yes', '2. No', 'Enter to confirm'],
      ['x', '', 'Do you want to proceed?', '❯ 1. No', '  2. Yes'],
      ['0. zero'],
      [
        'x',
        '╌'.repeat(120),
        ' Do you want to proceed?',
        ' ❯ 1. No',
        '   2. Yes',
        ' ↑ 9 more lines',
      ],
    ])
      expect(detect(mcp(body))).toMatchObject({
        approval: { title: 'Tool use' },
        options: [{ label: 'Yes' }, {}, { label: 'No' }],
      });
    expect(detect(mcp(['x', '', 'Do you want to proceed?']))!.kind).toBeUndefined();
  });

  it.each([120, 60] as const)('the plan box, whatever its steps, width %d', (w) => {
    const steps = Array.from({ length: 6 }, (_, i) => `${i + 1}. Step ${i + 1}`);
    const c = detect(plan(steps, w))!;
    expect(c.options.map((o) => o.label)).toEqual([
      'Yes, and use auto mode',
      'Yes, manually approve edits',
    ]);
    // The third is a text field: a digit would be typed into it once it is open.
    expect(c.approval!.terminalOnly).toEqual(['Tell Claude what to change']);
    expect(c.approval).toMatchObject({ title: 'Ready to code?', command: steps.join('\n') });
    expect(sigOf(plan(['1. other'], w))).not.toBe(sigOf(plan(steps, w)));
  });

  it('a dialog of another kind: the last list, from its "1."', () => {
    const c = detect(
      [
        '─'.repeat(100),
        ' Pick one',
        '',
        ' 1. a',
        ' 2. b',
        ' 3. c',
        '',
        ' ❯ 1. Red',
        '   2. Blue',
      ].join('\n')
    )!;
    expect(c.options.map((o) => o.label)).toEqual(['Red', 'Blue']);
  });

  it('the wording of an approval in no known box: terminal only', () => {
    const c = detect(`Something\nDo you want to proceed?\n❯ 1. Yes\n  2. No`)!;
    expect(c).toMatchObject({ options: [], approval: { unreadable: true } });
  });
});

describe('8. a question that talks about auto mode is a question', () => {
  const says = 'Dangerous rm operation on working directory or its ancestor: keep it?';
  it('single question and tab bar', () => {
    const single = read('cc-contract/auq-cc2.1.358-single-w120-s1');
    for (const pane of [single, question(1)]) {
      const q = detect(pane)!.question;
      const c = detect(pane.replace(q, says))!;
      expect(c.autoMode).toBeUndefined();
      expect(c.auq).toMatchObject({ screen: 'question' });
      expect(c.auq!.unreadable).toBeUndefined();
      expect(c.question).toBe(says);
    }
  });
});

describe('9. labels that differ only in brackets', () => {
  const rows = [{ label: 'Redis (fast)' }, { label: 'Redis (safe)' }, { label: 'No (esc)' }];
  it('the whole label first', () => {
    expect(resolveChoiceLabels(['Redis (fast)'], rows)).toEqual([0]);
    expect(resolveChoiceLabels(['redis (safe)'], rows)).toEqual([1]);
    expect(resolveChoiceLabels(['Redis'], rows)).toBeNull();
    expect(resolveChoiceLabels(['No'], rows)).toEqual([2]);
    expect(resolveChoiceLabels(['Redis (fast)'], rows.slice(1))).toBeNull();
  });
  it('the generic reader keeps the brackets that tell rows apart', () => {
    const c = detect('Which cache?\n❯ 1. Redis (fast)\n  2. Redis (safe)\n  3. None (default)')!;
    expect(c.options.map((o) => o.label)).toEqual(['Redis (fast)', 'Redis (safe)', 'None']);
  });
});

describe('10. Stop on a box that cannot be read', () => {
  it.each([
    ['a question', UNREADABLE_QUESTION],
    ['an approval', `${D}\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n esc to cancel`],
    ['auto mode', read('permission-mode/removal-cc2.1.357-w120').replace('2. ', '  ')],
  ])('%s: no key, and it says so', async (_n, pane) => {
    const s = session();
    s.show(pane);
    expect(await s.inj.cancelInputDetailed('s')).toMatchObject({
      ok: false,
      message: expect.stringMatching(/Open the terminal/),
    });
    expect(await s.text('\x03')).toMatchObject({ success: false });
    expect(s.keys).toEqual([]);
  });

  it('a readable approval takes the interrupt, without an Enter after it', async () => {
    const s = session();
    s.show(ordinary('ls'));
    expect(await s.text('\x03')).toMatchObject({ success: true });
    expect(s.keys).toEqual(['C-c']);
  });
});

describe('11. every real capture, from the pane to the key', () => {
  const YES_NO = ['Yes', 'No'];
  type Row = [file: string, title: string, command: string | RegExp, rows: number, extra?: object];
  const LONG = `echo ${Array.from({ length: 22 }, (_, i) => `word${i}abc`).join(' ')} > long.txt`;
  const ML = 'touch m1\nfor i in 1 2; do\n  touch "m_$i"\ndone\ntouch m2';
  const NUM = "cat > n2.txt <<'EOF'\nDo you want to proceed?\n❯ 1. Yes\n  2. No\nEOF";
  const DIFF = '1  one\n2 -two\n2 +TWO\n3  three\n4  four\n5  five';
  const at = (w: string[], ...r: [string, string, string | RegExp, number, object?]): Row[] =>
    w.map((x) => [`${r[0]}-${x}`, r[1], r[2], r[3], r[4]]);
  const two = ['w60', 'w120'];
  const all = ['w60', 'w80x24', 'w120'];
  const BOXES: Row[] = [
    ...at(two, 'bash-cd', 'Bash command', 'cd /tmp && git status > /dev/null; ls $(pwd)', 3, {
      note: "A nested command in this command can't be checked before it runs",
    }),
    ...at(all, 'bash-long', 'Bash command', LONG, 4),
    ...at(two, 'bash-multiline', 'Bash command', ML, 3),
    ...at(two, 'bash-numbered-ml', 'Bash command', NUM, 4),
    ...at(two, 'bash-numbered', 'Bash command', "printf '1. Yes\\n2. No\\n' > n.txt", 4),
    ...at(two, 'bash-rm', 'Bash command', 'rm -f nothing.txt', 4),
    ...at(all, 'bash-touch', 'Bash command', 'touch x', 4),
    ...at(two, 'two', 'Bash command', 'touch p1', 4),
    ...at(two, 'subagent', 'Bash command · from the general-purpose agent', 'touch sub.txt', 4),
    ['stable-S-bash', 'Bash command', 'touch q', 4],
    ['stable-S-sub', 'Bash command · from the general-purpose agent', 'touch sub.txt', 4],
    // The cursor on another row, and a session with a name (its rule is below the box).
    ['cursor-auto-w80x24', 'Bash command', 'npm run nothing', 4],
    ['write-named-w80x24', 'Create file', ' 1 ok', 3, { detail: 'p.txt' }],
    ['race2', 'Bash command', 'touch r', 4],
    ['race3', 'Bash command', 'touch r', 4],
    ['bash-tall-w80x24', 'Bash command', /^row 28\n[^]*\nrow 40\nEOF$/, 4, { hiddenLines: 32 }],
    ...at(all, 'edit', 'Edit file', DIFF, 3, { detail: 'a.txt' }),
    [
      'edit-mid-w80x24',
      'Edit file',
      /^ 7 {2}line 7\n[^]*14 \+LINE 14\n/,
      3,
      { hiddenLines: 4, detail: 'm.txt' },
    ],
    ['edit-tall-w80x24', 'Edit file', /^48 \+LINE 48\n/, 3, { hiddenLines: 96, detail: 'big.txt' }],
    ...at(two, 'write', 'Create file', ' 1 1. Yes\n 2 2. No\n 3 3. Maybe', 3, {
      detail: 'hello.txt',
    }),
    ...at(two, 'write-outside', 'Create file', ' 1 hi', 3),
    [
      'write-tall-w80x24',
      'Create file',
      /^ 45 line 45\n[^]* 60 line 60$/,
      3,
      { hiddenLines: 48, detail: 'tall.txt' },
    ],
    ...at(all, 'fetch', 'Fetch', /^url: https:\/\/example\.com\/\nprompt: What is the title/, 3),
    ['stable-S-fetch', 'Fetch', /^url: https:\/\/example\.com\/\nprompt: What is the title/, 3],
    ...at(two, 'read-outside', 'Read file', 'Read(/etc/hostname)', 3),
    ...at(two, 'websearch', 'Tool use', 'Web Search("tmux capture-pane")', 3),
    ...at(all, 'mcp', 'Tool use', 'text: "hello world"', 3, {
      detail: 'notes — Add Note Tool: (MCP)',
    }),
    ...at(two, 'plan', 'Ready to code?', /^Context\n/, 2, {
      terminalOnly: ['Tell Claude what to change'],
    }),
    ['plan-w80x24', 'Ready to code?', /^Context\n[^]*Report the result\.$/, 2, { clipped: true }],
    ['plan-tall-w80x24', 'Ready to code?', /^Plan: Build a Todo App\n/, 2, { clipped: true }],
  ];
  /** Not answerable in the app, and why. */
  const FIELD_OPEN = [
    'amend-yes-w80x24',
    'amend-no-w80x24',
    'amend-no-after-w80x24',
    'amend-after-digit-w80x24',
    'amend-after-digit2-w80x24',
    'plan-row3-w120',
    'plan-row3-then1-w120',
    // "don't ask again for: npm run *": with the cursor on it, its pattern is edited.
    'cursor-pattern-w80x24',
  ];
  const NO_BOX = ['after-no', 'fetch-after-no', 'race1'];

  it('covers all of them', () => {
    const files = fs.readdirSync(path.join(FX, 'approval')).map((f) => f.slice(10, -4));
    const known = [...BOXES.map((b) => b[0]), ...FIELD_OPEN, ...NO_BOX, 'trust-w80x24'];
    expect(files.sort()).toEqual(known.sort());
    // race2/3 and the "stable" ones aside, no two are the same box.
    const sigs = BOXES.map((b) => sigOf(real(b[0])));
    expect(new Set(sigs).size).toBe(sigs.length);
  });

  it.each(BOXES)('%s', async (file, title, command, rows, extra = {}) => {
    const pane = real(file);
    const s = session();
    s.show(pane);
    const q = (await s.card())!.questions![0];
    expect(q.approval).toMatchObject({ title, ...extra });
    if (typeof command === 'string') {
      const c = detect(pane)!;
      if (/^Bash/.test(title)) expect(boxIsForToolCall(c, { command })).toBe(true);
      else expect(q.approval!.command).toBe(command);
    } else expect(q.approval!.command).toMatch(command);
    expect(q.approval!.command).not.toMatch(/│/);
    expect(q.options).toHaveLength(rows);
    const labels = q.options.map((o) => o.label);
    const plan = title === 'Ready to code?';
    if (!plan) {
      expect(labels[0]).toBe(YES_NO[0]);
      expect(labels[rows - 1]).toMatch(/^No/);
    }
    // As long as it is up it has the same signature.
    expect(s.sig()).toBe(q.promptSignature);

    expect(await s.text('no')).toMatchObject({ success: false, error: 'prompt_waiting' });
    expect(await s.terminal('no')).toMatchObject({ ok: false, code: 'prompt_waiting' });
    expect(await s.terminal('9')).toMatchObject({ ok: false, code: 'prompt_waiting' });
    expect(s.keys).toEqual([]);
    for (let i = 0; i < rows; i++) {
      s.show(pane);
      const tap = { selectedLabels: [labels[i]], expectSignature: s.sig() };
      expect(await s.tap(tap)).toMatchObject({ success: true });
    }
    expect(s.keys).toEqual(labels.map((_, i) => `${i + 1}`));
  });

  it.each(FIELD_OPEN)('a text field is open, a digit would be typed into it: %s', async (file) => {
    const s = session();
    s.show(real(file));
    const card = (await s.card())!;
    expect(card.questions![0]).toMatchObject({
      options: [],
      question: expect.stringMatching(/text field is open/),
      autoConfirm: { openTerminal: true, source: 'approval' },
    });
    const sig = card.questions![0].autoConfirm!.signature;
    expect(await s.tap({ expectSignature: sig })).toMatchObject({ success: false });
    expect(
      await s.inj.sendChoiceDetailed([0], 3, false, undefined, 's', { answerTrust: true })
    ).toMatchObject({ ok: false, message: expect.stringMatching(/text field is open/) });
    expect(s.keys).toEqual([]);
  });

  it.each(NO_BOX)('no box: %s', (file) => expect(detect(real(file))).toBeNull());
  it('the trust prompt', () =>
    expect(detect(real('trust-w80x24'))).toMatchObject({ kind: 'trust' }));
});

describe('12. an answer that did not arrive is a failure', () => {
  it('the box stays: reported, and not pressed again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = session();
    s.stuck();
    s.show(ordinary('ls'));
    const tap = { selectedLabels: ['Yes'], expectSignature: s.sig() };
    expect(await s.tap(tap)).toMatchObject({
      success: false,
      error: 'choice_unclear',
      payload: { message: expect.stringMatching(/check the terminal/i) },
    });
    // The same card again: refused. The new one: a deliberate second try.
    expect(await s.tap(tap)).toMatchObject({ success: false, error: 'stale_prompt' });
    expect(s.keys).toEqual(['1']);
  });

  it('the digit went into a field that opened meanwhile, or the next box came', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const [next, ok] of [
      ['amend-after-digit-w80x24', false],
      ['edit-w80x24', true],
    ] as const) {
      const s = session();
      s.show(real('bash-touch-w80x24'));
      const c = { expectBox: s.sig() };
      s.onKey(() => s.show(real(next)));
      expect((await s.inj.sendChoiceDetailed([0], 4, false, undefined, 's', c)).ok).toBe(ok);
      expect(s.keys).toEqual(['1']);
    }
  });
});

describe('13. a box taller than the terminal', () => {
  const lines = (p: string, a: number, b: number) =>
    Array.from({ length: b - a + 1 }, (_, i) => `${p} ${a + i}`).join('\n');
  const HEREDOC = `cat > tall.txt <<'EOF'\n${lines('row', 1, 40)}\nEOF`;
  const calls = (...c: Array<[string, string, object]>) =>
    [
      {
        id: 'a',
        type: 'assistant',
        content: 'On it.',
        timestamp: 1,
        toolCalls: c.map(([id, name, input]) => ({ id, name, input, status: 'pending' })),
      },
    ] as unknown as ConversationMessage[];
  const card = async (file: string, m: ConversationMessage[]) => {
    const s = session(m);
    s.show(real(file));
    const h = (await s.card())!;
    const q = h.questions?.[0];
    return {
      s,
      approval: q?.approval ?? h.approval!,
      sig: q?.promptSignature ?? h.promptSignature!,
    };
  };

  it('says the top is hidden; shows the whole request when it is known', async () => {
    const a = await card('bash-tall-w80x24', calls(['t1', 'Bash', { command: HEREDOC }]));
    expect(a.approval).toMatchObject({ hiddenLines: 32, fromCall: true, command: HEREDOC });
    const other = HEREDOC.replace('tall.txt', 'other.txt');
    const b = await card('bash-tall-w80x24', calls(['t2', 'Bash', { command: other }]));
    expect(await b.s.tap({ selectedLabels: ['Yes'], expectSignature: b.sig })).toMatchObject({
      success: true,
    });
    expect(b.s.keys).toEqual(['1']);
  });

  const w = (content: string, file_path = '/x/tall.txt') => ({ file_path, content });
  const e = (old_string: string, new_string: string, file_path = '/x/m.txt') => ({
    file_path,
    old_string,
    new_string,
  });
  it.each<[string, string, string, object, boolean]>([
    [
      'another end',
      'bash-tall-w80x24',
      'Bash',
      { command: HEREDOC.replace('row 40', 'row 4O') },
      false,
    ],
    ['a write', 'write-tall-w80x24', 'Write', w(lines('line', 1, 60)), true],
    ['a write, one line off', 'write-tall-w80x24', 'Write', w(lines('line', 0, 59)), false],
    [
      'a write of another file',
      'write-tall-w80x24',
      'Write',
      w(lines('line', 1, 60), '/x/b.txt'),
      false,
    ],
    ['an edit', 'edit-mid-w80x24', 'Edit', e(lines('line', 10, 14), lines('LINE', 10, 14)), true],
    [
      'an edit of 50 lines',
      'edit-tall-w80x24',
      'Edit',
      e(lines('line', 10, 60), lines('LINE', 10, 60), '/x/big.txt'),
      true,
    ],
    [
      'an edit with more',
      'edit-mid-w80x24',
      'Edit',
      e(lines('line', 10, 14), lines('LINE', 9, 14)),
      false,
    ],
    [
      'every match',
      'edit-mid-w80x24',
      'Edit',
      { ...e(lines('line', 10, 14), lines('LINE', 10, 14)), replace_all: true },
      false,
    ],
    ['another tool', 'edit-mid-w80x24', 'Bash', { command: HEREDOC }, false],
  ])(
    'the whole request only when it fits what is on screen: %s',
    async (_n, file, tool, input, fits) => {
      const { approval } = await card(file, calls(['t', tool, input]));
      expect(approval.hiddenLines).toBeGreaterThan(0);
      expect(!!approval.fromCall).toBe(fits);
      if (!fits) expect(approval.command).toBe(detect(real(file))!.approval!.command);
    }
  );

  it('two calls pending: no details of either', async () => {
    const m = calls(['t1', 'Bash', { command: HEREDOC }], ['t2', 'Bash', { command: 'ls' }]);
    expect((await card('bash-tall-w80x24', m)).approval.fromCall).toBeUndefined();
  });

  it('the call becoming known is no second alert', () => {
    const m = calls();
    const s = session(m);
    const alerts = () => s.events.filter((x) => x === 'pane-choice').length;
    const pane = real('bash-tall-w80x24');
    s.w.noteStartupPane('s', pane);
    expect(alerts()).toBe(1);
    m[0].toolCalls = calls(['t1', 'Bash', { command: HEREDOC }])[0].toolCalls;
    s.w.noteStartupPane('s', pane);
    expect(alerts()).toBe(1);
  });

  it('only the user answers it (Herald, babysit)', async () => {
    const s = session();
    s.show(real('edit-mid-w80x24'));
    const expectSignature = s.sig();
    expect(
      await s.inj.sendChoiceDetailed([0], 3, false, undefined, 's', { expectSignature })
    ).toMatchObject({ ok: false, error: 'refused' });
    expect(s.keys).toEqual([]);
  });

  it('a question line that does not say what it is about: terminal only', () => {
    const plain = real('bash-tall-w80x24').replace(/│/g, ' ');
    expect(detect(plain)).toMatchObject({ options: [], approval: { unreadable: true } });
  });

  it('the count is part of it', () => {
    const p = real('bash-tall-w80x24');
    expect(sigOf(p.replace(/32( more lines)/, '33$1'))).not.toBe(sigOf(p));
  });
});

describe('14. wrapped and multi-line commands', () => {
  const cmd = (file: string, command: string) => boxIsForToolCall(detect(real(file))!, { command });
  const LONG = `echo ${Array.from({ length: 22 }, (_, i) => `word${i}abc`).join(' ')} > long.txt`;
  it.each(['w60', 'w80x24', 'w120'])('a wrap is no difference, a space is: %s', (w) => {
    expect(cmd(`bash-long-${w}`, LONG)).toBe(true);
    for (const other of [
      LONG.replace('word7abc word8abc', 'word7abcword8abc'),
      LONG.replace('word3abc word4abc', 'word3abc  word4abc'),
      LONG.replace('> long', '>> long'),
      `${LONG}; rm x`,
      `x; ${LONG}`,
    ])
      expect(cmd(`bash-long-${w}`, other)).toBe(false);
  });

  it('a real line break is not a space', () => {
    const ML = 'touch m1\nfor i in 1 2; do\n  touch "m_$i"\ndone\ntouch m2';
    expect(cmd('bash-multiline-w60', ML)).toBe(true);
    expect(cmd('bash-multiline-w60', ML.replace(/\n/g, ' '))).toBe(false);
    expect(cmd('bash-multiline-w60', ML.replace('m1\n', 'm1'))).toBe(false);
  });

  it('a "│" of the command itself stays', () => {
    const dim = real('bash-multiline-w120');
    const own = dim.replace('touch m1', '│ touch m1');
    expect(own).not.toBe(dim);
    expect(detect(own)!.approval!.command).toMatch(/^│ touch m1\nfor i/);
    const single = real('bash-touch-w120').replace(/touch x$/m, '│ touch x');
    expect(detect(single)!.approval!.command).toBe('│ touch x');
  });
});

describe('15. text from the terminal view', () => {
  it('no box: typed, then Enter', async () => {
    const s = session();
    s.show('$ ');
    expect(await s.terminal('ls -la')).toEqual({ ok: true });
    expect(s.keys).toEqual(['-l -- ls -la', 'Enter']);
  });

  it("a box: only the number of a row, without Enter; Enter itself is the user's", async () => {
    const s = session();
    const pane = real('edit-w80x24');
    for (const text of ['no', 'yes', '1 ', '4', '0', '11', '1. Yes']) {
      s.show(pane);
      expect(await s.terminal(text)).toMatchObject({
        ok: false,
        code: 'prompt_waiting',
        message: expect.stringMatching(/1, 2, 3/),
      });
    }
    expect(s.keys).toEqual([]);
    expect(await s.terminal('3')).toEqual({ ok: true });
    s.show(pane);
    expect(await s.terminal('')).toEqual({ ok: true });
    expect(s.keys).toEqual(['3', 'Enter']);
  });

  it('the plan: "3" opens its field, then text is feedback', async () => {
    const s = session();
    s.show(real('plan-w120'));
    expect(await s.terminal('use yaml')).toMatchObject({ ok: false });
    expect(await s.terminal('3')).toEqual({ ok: true });
    s.show(real('plan-row3-w120'));
    expect(await s.terminal('1 file only')).toEqual({ ok: true });
    expect(s.keys).toEqual(['3', '-l -- 1 file only', 'Enter']);
  });

  it('a row being amended takes nothing: Enter would send that answer', async () => {
    for (const f of ['amend-yes-w80x24', 'amend-no-w80x24', 'cursor-pattern-w80x24']) {
      const s = session();
      s.show(real(f));
      for (const t of ['1', 'no', 'use trash'])
        expect(await s.terminal(t)).toMatchObject({
          ok: false,
          message: expect.stringMatching(/text field is open/),
        });
      expect(s.keys).toEqual([]);
    }
  });

  it('a question: refused on its rows, taken on its free-text row', async () => {
    const s = session();
    const q = read('cc-contract/auq-cc2.1.358-single-w120-s1');
    s.show(q);
    expect(await s.terminal('pizza')).toMatchObject({ ok: false });
    const c = detect(q)!;
    jest.spyOn(claudeTerminal, 'detectActiveChoicePrompt').mockReturnValue({
      ...c,
      auq: { ...c.auq!, cursor: c.options.length },
    });
    expect(await s.terminal('pizza')).toEqual({ ok: true });
    expect(s.keys).toEqual(['-l -- pizza', 'Enter']);
  });

  it('a box that comes up while typing gets no Enter; an unreadable screen gets nothing', async () => {
    const s = session();
    s.show('$ ');
    s.onKey(() => s.show(ordinary('rm x')));
    expect(await s.terminal('hello')).toMatchObject({ ok: false, code: 'prompt_waiting' });
    expect(s.keys).toEqual(['-l -- hello']);
    s.show(null);
    expect(await s.terminal('x')).toMatchObject({ ok: false, code: 'send_failed' });
    expect(s.keys).toHaveLength(1);
  });

  it('the trust prompt without numbers: arrows and Enter only', async () => {
    const s = session();
    s.show(real('trust-w80x24'));
    expect(await s.terminal('no')).toMatchObject({ ok: false });
    expect(s.keys).toEqual([]);
  });
});

describe('17. auto-approval from the box itself', () => {
  const setup = (list: string[], toggled = () => false) => {
    const s = session();
    const svc = new AutoApprovalService({
      autoApproveTools: list,
      isSessionAutoApproveEnabled: toggled,
      injector: s.inj,
    });
    const runs: Array<Promise<boolean>> = [];
    s.w.on('box-waiting', ({ sessionId }) => runs.push(svc.handleBox(sessionId)));
    const seen = async (pane: string) => {
      s.show(pane);
      s.inj.boxes.captured('s', pane, Date.now());
      s.w.noteStartupPane('s', pane);
      await Promise.all(runs);
    };
    return { ...s, seen, runs };
  };

  it('answers a listed tool without a call in the transcript, once per box', async () => {
    const s = setup(['Bash']);
    await s.seen(real('bash-touch-w80x24'));
    expect(s.keys).toEqual(['1']);
    await s.seen(real('edit-w80x24'));
    await s.seen(real('mcp-w80x24'));
    await s.seen(real('plan-w80x24'));
    expect(s.keys).toEqual(['1']);
    await s.seen(real('subagent-w120'));
    expect(s.keys).toEqual(['1', '1']);
  });

  it('nothing on, nothing done', async () => {
    const s = setup([]);
    await s.seen(real('bash-touch-w80x24'));
    expect(s.keys).toEqual([]);
  });

  it('switched on while a box is up: answers that one, a plan stays with the user', async () => {
    let on = false;
    const s = setup([], () => on);
    await s.seen(real('mcp-w80x24'));
    expect(s.keys).toEqual([]);
    on = true;
    s.w.checkAndEmitPendingApproval('s');
    await Promise.all(s.runs);
    expect(s.keys).toEqual(['1']);
    await s.seen(real('plan-w80x24'));
    expect(s.keys).toEqual(['1']);
  });

  it('a key nobody can tell the effect of is not sent again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = setup(['Bash']);
    s.stuck();
    for (let i = 0; i < 3; i++) {
      await s.seen(real('bash-touch-w80x24'));
      s.w.checkAndEmitPendingApproval('s');
      await Promise.all(s.runs);
    }
    expect(s.keys).toEqual(['1']);
  });
});

it('18. after an unclear outcome the card is a new one, and the prompt still waits', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const s = session();
  s.stuck();
  s.show(real('bash-touch-w80x24'));
  const sig = (await s.card())!.questions![0].promptSignature!;
  const alerts = () => s.events.filter((e) => e === 'pane-choice').length;
  expect(alerts()).toBe(1);
  expect(await s.tap({ selectedLabels: ['Yes'], expectSignature: sig })).toMatchObject({
    error: 'choice_unclear',
  });
  expect(s.w.attentionFor('s').attention).toBe('needs_you');
  const next = (await s.card())!.questions![0].promptSignature!;
  expect(next).not.toBe(sig);
  expect(alerts()).toBe(1);
});

it('19. a menu of another program in a plain shell takes text', async () => {
  const menu = 'Which cache?\n❯ 1. Redis\n  2. None';
  const s = session();
  s.show(menu);
  expect(await s.terminal('hello')).toMatchObject({ ok: false, code: 'prompt_waiting' });
  // tmux tells the pane's process: neither Claude nor Codex runs in it.
  const run = (s.inj as any).runTmux;
  (s.inj as any).runTmux = async (a: string[]) =>
    a[0] === 'display-message' ? { status: 0, stdout: `${process.pid}\n` } : run(a);
  expect(await s.terminal('hello')).toMatchObject({ ok: true });
  // Claude's own boxes stay guarded (it may run on another machine, over ssh).
  s.show(real('bash-touch-w80x24'));
  expect(await s.terminal('hello')).toMatchObject({ ok: false, code: 'prompt_waiting' });
});

it('the rows in the terminal view carry the signature send_choice asks for', async () => {
  const sent: any[] = [];
  const s = session();
  const get = async (pane: string) => {
    const h = registerTmuxHandlers({
      send: (_ws: unknown, m: unknown) => sent.push(m),
      tmux: { capturePane: async () => pane },
      injector: s.inj,
      watcher: s.w,
    } as unknown as HandlerContext);
    s.show(pane);
    await h.get_terminal_output({ ws: {} } as never, { sessionName: 's' }, 'r');
    return sent.pop().payload.choicePrompt;
  };
  for (const f of ['edit-mid-w80x24', 'fetch-w80x24', 'plan-w80x24']) {
    s.show(real(f));
    const { signature } = await get(real(f));
    const tap = { selectedLabels: ['Yes'], expectSignature: signature };
    if (f === 'plan-w80x24') tap.selectedLabels = ['Yes, manually approve edits'];
    expect(await s.tap(tap)).toMatchObject({ success: true });
  }
  expect(s.keys).toEqual(['1', '1', '2']);
  expect(await get(real('amend-yes-w80x24'))).toBeNull();
  expect(await get('$ ')).toBeNull();
});

describe('16. what the notification says', () => {
  const say = (file: string) =>
    promptNotification(
      buildPendingPrompt({ messages: [], agent: defaultAgent(), paneChoice: detect(real(file)) })!
    );
  it.each([
    ['bash-multiline-w120', /^Approve\? Bash command: touch m1 for i in 1 2; do/],
    ['bash-tall-w80x24', /^Approve\? Bash command: \(top not shown\) \.\.\. row 28/],
    ['edit-w80x24', /^Approve\? Edit file: a\.txt$/],
    ['mcp-w120', /^Approve\? Tool use: notes — Add Note Tool: \(MCP\): text: "hello world"$/],
    ['amend-yes-w80x24', /^Open terminal to answer/],
  ])('%s', (file, want) => {
    expect(say(file)).toMatch(want);
    expect(say(file)).not.toMatch(/│|ctrl\+x/);
  });
});
