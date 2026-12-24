import * as fs from 'fs';
import * as path from 'path';
import { registerSessionHandlers } from '../handlers/session';
import { parseConversationFile } from '../parser';
import { defaultAgent } from '../agents';
import { BOX_CAPTURE_LINES } from '../constants';
import { normalizeChoice } from '../pending-prompt';
import type { HandlerContext } from '../handler-context';
import type { ConversationHighlight, ConversationMessage } from '../types';

const FX = path.join(__dirname, 'fixtures', 'cc-contract');
const pane = fs.readFileSync(path.join(FX, 'auq-cc2.1.323-multi-question-w120-s1.txt'), 'utf8');

/** The transcript as Claude Code sometimes writes it: the AUQ tool_use BEFORE it is answered. */
function pendingAuqTranscript(): ConversationMessage[] {
  const toolUse = JSON.parse(
    fs.readFileSync(path.join(FX, 'auq-cc2.1.323-multi-question-w120.jsonl'), 'utf8').split('\n')[0]
  ) as { id: string; name: string; input: Record<string, unknown> };
  const entries = [
    {
      type: 'user',
      message: { role: 'user', content: 'Ask me about dinner' },
      uuid: 'u1',
      timestamp: '2026-11-15T10:00:00.000Z',
    },
    {
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: toolUse.id, name: toolUse.name, input: toolUse.input }],
      },
      uuid: 'a1',
      timestamp: '2026-11-15T10:00:05.000Z',
    },
  ];
  return parseConversationFile(
    'pending.jsonl',
    Infinity,
    entries.map((e) => JSON.stringify(e)).join('\n')
  );
}

function makeCtx(messages: ConversationMessage[], paneText: string) {
  const sent: Array<{ payload?: { highlights: ConversationHighlight[]; total: number } }> = [];
  const ctx = {
    send: jest.fn((_ws: unknown, msg: (typeof sent)[number]) => sent.push(msg)),
    injector: { captureTmuxPane: jest.fn(() => Promise.resolve(paneText)) },
    watcher: {
      getActiveSessionId: jest.fn(() => 'sess'),
      getConversationChain: jest.fn(() => []),
      ensureConversationLoaded: jest.fn(() => false),
      getFreshMessages: jest.fn(() => messages),
      getMessages: jest.fn(() => messages),
      getRecaps: jest.fn(() => []),
      getStatus: jest.fn(() => ({ isWaitingForInput: true })),
      getTmuxSessionForConversation: jest.fn(() => null),
      getSessions: jest.fn(() => [{ name: 'sess' }]),
      noteStartupPane: jest.fn(),
      noteFooter: jest.fn(),
      agentFor: jest.fn(() => defaultAgent()),
      pendingPromptFor: jest.fn(() => null),
      followLiveChoice: jest.fn(),
    },
    pendingSentMessages: new Map(),
    PENDING_SENT_TTL: 60_000,
  };
  const handlers = registerSessionHandlers(ctx as unknown as HandlerContext);
  return { ctx, handlers, sent };
}

describe('get_highlights with a pending AskUserQuestion already in the transcript', () => {
  it('still captures the pane; the live box replaces the transcript card (one card, live)', async () => {
    const messages = pendingAuqTranscript();
    // precondition: the transcript alone yields a tappable pending AUQ
    expect(messages[messages.length - 1].questions).toHaveLength(3);

    const { ctx, handlers, sent } = makeCtx(messages, pane);
    await handlers.get_highlights({ ws: {} } as never, { sessionId: 'sess' }, 'r1');

    expect(ctx.injector.captureTmuxPane).toHaveBeenCalledWith('sess', BOX_CAPTURE_LINES, {
      ansi: true,
    });
    const { highlights, total } = sent[0].payload!;
    const waiting = highlights.filter((h) => h.isWaitingForChoice);
    expect(waiting).toHaveLength(1);
    const card = waiting[0];
    expect(card).toBe(highlights[highlights.length - 1]);
    expect(card.liveSourced).toBe(true);
    expect(card.questions).toHaveLength(1);
    expect(card.questions![0].question).toBe('Which main course?');
    expect(card.questions![0].options.map((o) => o.label)).toEqual(['Pasta', 'Curry']);
    expect(card.questions![0].live).toMatchObject({
      screen: 'question',
      questionIndex: 0,
      questionCount: 3,
    });
    // the transcript's tool call stays on the bubble
    expect(card.toolCalls?.some((t) => t.name === 'AskUserQuestion')).toBe(true);
    // replaced, not appended
    expect(total).toBe(highlights.length);
    expect(ctx.watcher.followLiveChoice).toHaveBeenCalledTimes(1);
  });

  it('keeps the transcript card when the pane shows no live AUQ box', async () => {
    const messages = pendingAuqTranscript();
    const { ctx, handlers, sent } = makeCtx(messages, 'just some shell output\n> ');
    await handlers.get_highlights({ ws: {} } as never, { sessionId: 'sess' }, 'r1');

    expect(ctx.injector.captureTmuxPane).toHaveBeenCalled();
    const last = sent[0].payload!.highlights.slice(-1)[0];
    expect(last.isWaitingForChoice).toBe(true);
    expect(last.questions).toHaveLength(3);
    expect(last.liveSourced).toBeUndefined();
    expect(ctx.watcher.followLiveChoice).not.toHaveBeenCalled();
  });

  it('a live AUQ box also takes the place of a tool approval: the screen decides', async () => {
    const messages: ConversationMessage[] = [
      {
        id: 'a1',
        type: 'assistant',
        content: 'Do you want to proceed?',
        timestamp: 1,
        isWaitingForChoice: true,
        options: [{ label: 'Yes' }, { label: 'No' }],
      } as ConversationMessage,
    ];
    const { ctx, handlers, sent } = makeCtx(messages, pane);
    await handlers.get_highlights({ ws: {} } as never, { sessionId: 'sess' }, 'r1');

    expect(ctx.injector.captureTmuxPane).toHaveBeenCalledTimes(1);
    const { highlights } = sent[0].payload!;
    expect(highlights).toHaveLength(1);
    expect(highlights[0].questions![0].live).toBeDefined();
  });
});

describe('get_highlights with a tool approval in the transcript', () => {
  const D = '╌'.repeat(60);
  const R = '─'.repeat(60);
  const rows = ['Yes', 'Yes, and always allow access to tmp/ from this project', 'No'];
  const box = [R, ' Bash command', D, ' touch a', D, ' Do you want to proceed?']
    .concat(rows.map((r, i) => ` ${i ? ' ' : '❯'} ${i + 1}. ${r}`))
    .concat(['', ' tab to amend · esc to cancel'])
    .join('\n');
  const pending = [
    {
      id: 'a1',
      type: 'assistant',
      content: 'On it.',
      timestamp: 1,
      isWaitingForChoice: true,
      options: [{ label: 'yes', description: 'Approve: Run: touch a' }, { label: 'no' }],
      toolCalls: [{ id: 't', name: 'Bash', input: { command: 'touch a' }, status: 'pending' }],
    },
  ] as unknown as ConversationMessage[];
  const get = async (messages: ConversationMessage[], paneText: string) => {
    const c = makeCtx(messages, paneText);
    const sig = { kind: 'approval', signature: 'sig' };
    c.ctx.watcher.pendingPromptFor.mockReturnValue(sig as never);
    await c.handlers.get_highlights({ ws: {} } as never, { sessionId: 'sess' }, 'r1');
    return c.sent[0].payload!;
  };

  it('shows the rows of the box on screen, same message, with its signature', async () => {
    const { highlights, total } = await get(pending, box);
    expect([highlights.length, total]).toEqual([1, 1]);
    expect(highlights[0]).toMatchObject({
      id: 'a1',
      content: 'On it.',
      liveSourced: true,
      promptSignature: normalizeChoice(defaultAgent().terminal.detectActiveChoicePrompt(box))!
        .signature,
      approval: { title: 'Bash command', command: 'touch a' },
    });
    expect(highlights[0].options!.map((o) => o.label)).toEqual(rows);
    expect(highlights[0].options![0].description).toBe('Approve: Run: touch a');
  });

  it('no box known: the guess stays, answered by label with the signature', async () => {
    const [h] = (await get(pending, '')).highlights;
    expect(h.options!.map((o) => o.label)).toEqual(['yes', 'no']);
    expect(h).toMatchObject({ promptSignature: 'sig' });
    expect(h.liveSourced).toBeUndefined();
  });

  it('a box the transcript does not know yet carries its own signature', async () => {
    const [h] = (await get([], box)).highlights;
    expect(h.questions![0].promptSignature).toMatch(/./);
  });

  it('"Run anyway?" comes along as a notice, not as a prompt', async () => {
    const banner = fs.readFileSync(
      path.join(__dirname, 'fixtures/permission-mode/run-anyway-cc2.1.357-w80.txt'),
      'utf8'
    );
    const p = await get([], banner);
    expect(p.highlights).toEqual([]);
    expect(p).toMatchObject({ runAnyway: { command: expect.stringMatching(/^git push/) } });
    expect(await get([], 'x')).not.toHaveProperty('runAnyway');
  });
});

it('get_highlights: its capture also updates the footer reading (permission mode)', async () => {
  const { ctx, handlers } = makeCtx([], 'a pane');
  await handlers.get_highlights({ ws: {} } as never, { sessionId: 'sess' }, 'r1');
  expect(ctx.injector.captureTmuxPane).toHaveBeenCalledTimes(1);
  expect(ctx.watcher.noteFooter).toHaveBeenCalledWith('sess', 'a pane');
});

describe("get_highlights with auto mode's confirmation box", () => {
  const read = (n: string) =>
    fs.readFileSync(path.join(__dirname, 'fixtures/permission-mode', `${n}.txt`), 'utf8');
  const pending = [
    {
      id: 'a1',
      type: 'assistant',
      content: 'Cleaning up.',
      timestamp: 1,
      isWaitingForChoice: true,
      options: [{ label: 'yes' }, { label: 'yes, and don’t ask again' }, { label: 'no' }],
      toolCalls: [{ id: 't', name: 'Bash', input: { command: 'rm' }, status: 'pending' }],
    },
  ] as unknown as ConversationMessage[];
  const get = async (messages: ConversationMessage[], paneText: string) => {
    const c = makeCtx(messages, paneText);
    const box = defaultAgent().terminal.detectActiveChoicePrompt(paneText)!;
    Object.assign(c.ctx.watcher, {
      onScreenChoiceFor: () => ({ ...box, autoMode: { ...box.autoMode, expiresAt: 5000 } }),
    });
    await c.handlers.get_highlights({ ws: {} } as never, { sessionId: 'sess' }, 'r1');
    return c.sent[0].payload!.highlights;
  };

  it('its rows replace the ones guessed from the transcript, text and tool call stay', async () => {
    const hl = await get(pending, read('removal-cc2.1.357-w60'));
    expect(hl).toHaveLength(1);
    expect(hl[0]).toMatchObject({ content: 'Cleaning up.', timestamp: 1, liveSourced: true });
    expect(hl[0].options).toBeUndefined();
    expect(hl[0].toolCalls).toHaveLength(1);
    const q = hl[0].questions![0];
    expect(q.options.map((o) => o.label)).toEqual(['Yes', 'No']);
    expect(q.autoConfirm).toMatchObject({
      command: expect.stringMatching(/^rm -rf/),
      expiresAt: 5000,
      signature: expect.stringMatching(/./),
    });
  });

  it('without a pending tool it is a card of its own; an unknown one has no options', async () => {
    const hl = await get([], read('removal-cc2.1.357-w60').replace('2. ', '  '));
    expect(hl).toHaveLength(1);
    expect(hl[0].content).toMatch(/Open the terminal/);
    expect(hl[0].questions![0]).toMatchObject({ options: [], autoConfirm: { openTerminal: true } });
  });
});

describe('get_highlights with messages sent from the app (pending sends)', () => {
  const long = Array.from({ length: 30 }, (_, i) => `long line ${i}`).join('\n');
  const t = (s: number) => `2026-11-15T10:00:${String(s).padStart(2, '0')}.000Z`;
  const line = (e: Record<string, unknown>) => JSON.stringify(e);
  const transcript = (queued: boolean) =>
    parseConversationFile(
      'queued.jsonl',
      Infinity,
      [
        line({
          type: 'user',
          message: { role: 'user', content: 'start' },
          uuid: 'u1',
          timestamp: t(0),
        }),
        line({
          type: 'assistant',
          message: { role: 'assistant', content: [{ type: 'text', text: 'working' }] },
          uuid: 'a1',
          timestamp: t(5),
        }),
        ...(queued
          ? [
              line({
                type: 'attachment',
                attachment: {
                  type: 'queued_command',
                  prompt: long,
                  commandMode: 'prompt',
                  origin: { kind: 'human' },
                },
                uuid: 'q1',
                timestamp: t(12),
              }),
            ]
          : []),
        line({
          type: 'assistant',
          message: { role: 'assistant', content: [{ type: 'text', text: 'later reply' }] },
          uuid: 'a2',
          timestamp: t(20),
        }),
      ].join('\n')
    );

  function run(queued: boolean) {
    const { ctx, handlers, sent } = makeCtx(transcript(queued), '');
    ctx.PENDING_SENT_TTL = Infinity; // fixed past timestamps
    ctx.pendingSentMessages.set('sess', [
      { clientMessageId: 'sent-1', content: long, sentAt: Date.parse(t(10)) },
    ]);
    return {
      ctx,
      go: () => handlers.get_highlights({ ws: {} } as never, { sessionId: 'sess' }, 'r1'),
      sent,
    };
  }

  it('a message queued while the agent was busy confirms the pending send', async () => {
    const { ctx, go, sent } = run(true);
    await go();
    const { highlights } = sent[0].payload!;
    expect(highlights.map((h) => h.id)).toEqual(['u1', 'a1', 'q1', 'a2']);
    expect(ctx.pendingSentMessages.get('sess')).toEqual([]);
  });

  it('an unconfirmed send sits at its send time, not below newer replies', async () => {
    const { go, sent } = run(false);
    await go();
    const { highlights } = sent[0].payload!;
    expect(highlights.map((h) => h.id)).toEqual(['u1', 'a1', 'sent-1', 'a2']);
  });
});
