import { registerInputHandlers } from '../handlers/input';
import type { HandlerContext } from '../handler-context';
import { choiceSignature, normalizeChoice } from '../pending-prompt';
import { BOX_CAPTURE_LINES } from '../constants';

const THREE = [{ label: 'Yes' }, { label: 'Always' }, { label: 'No' }];

function makeCtx(
  opts: {
    pane?: string;
    /** Rows of the box on screen; null = none. */
    onScreen?: Array<{ label: string }> | null;
    fallbackSig?: string | null;
    autoMode?: object;
  } = {}
) {
  const sent: Array<Record<string, unknown>> = [];
  const rows = opts.onScreen === undefined ? THREE : opts.onScreen;
  const box = rows && {
    question: 'Do you want to proceed?',
    options: rows,
    ...(opts.autoMode ? { autoMode: opts.autoMode } : {}),
  };
  const sig = box ? normalizeChoice(box as never)!.signature : '';
  const ctx = {
    send: jest.fn((_ws: unknown, msg: Record<string, unknown>) => sent.push(msg)),
    injector: {
      checkSessionExists: jest.fn(async () => true),
      sendChoiceDetailed: jest.fn(async () => ({ ok: true })),
      sendInputDetailed: jest.fn(async () => ({ ok: true })),
      captureTmuxPane: jest.fn(async () => opts.pane ?? 'pane text'),
      getActiveSession: jest.fn(() => 'active-one'),
    },
    watcher: {
      getActiveSessionId: jest.fn(() => 'active-one'),
      noteStartupPane: jest.fn(),
      clearPaneChoice: jest.fn(),
      onScreenChoiceFor: jest.fn(() => box),
      transcriptPromptSignatureFor: jest.fn(() => opts.fallbackSig ?? null),
    },
    escalation: { acknowledgeSession: jest.fn() },
    tmux: { listSessions: jest.fn(async () => []) },
    pendingSentMessages: new Map(),
    tmuxSessionConfigs: new Map(),
  };
  const handlers = registerInputHandlers(ctx as unknown as HandlerContext);
  const client = { ws: {} } as never;
  return { ctx, handlers, client, sent, sig };
}

const choice = (extra: Record<string, unknown> = {}) => ({
  selectedIndices: [0],
  optionCount: 3,
  multiSelect: false,
  tmuxSessionName: 'target-sess',
  ...extra,
});

describe('send_choice', () => {
  it('matching expectSignature: sends, acks the TARGET session', async () => {
    const { ctx, handlers, client, sent, sig } = makeCtx();
    await handlers.send_choice(client, choice({ expectSignature: sig }), 'r1');
    expect(ctx.injector.captureTmuxPane).toHaveBeenCalledWith('target-sess', BOX_CAPTURE_LINES, {
      ansi: true,
    });
    expect(ctx.watcher.noteStartupPane).toHaveBeenCalledWith('target-sess', 'pane text');
    expect(ctx.injector.sendChoiceDetailed).toHaveBeenCalledWith(
      [0],
      3,
      false,
      undefined,
      'target-sess',
      { answerTrust: true, expectBox: sig }
    );
    expect(sent).toEqual([
      { type: 'choice_sent', success: true, error: undefined, requestId: 'r1' },
    ]);
    expect(ctx.escalation.acknowledgeSession).toHaveBeenCalledWith('target-sess');
    expect(ctx.escalation.acknowledgeSession).not.toHaveBeenCalledWith('active-one');
    expect(ctx.watcher.clearPaneChoice).toHaveBeenCalledWith('target-sess');
  });

  it('stale expectSignature: nothing injected, stale_prompt reply', async () => {
    const { ctx, handlers, client, sent } = makeCtx();
    await handlers.send_choice(client, choice({ expectSignature: 'sig-1' }), 'r2');
    expect(ctx.injector.sendChoiceDetailed).not.toHaveBeenCalled();
    expect(sent).toEqual([
      {
        type: 'choice_sent',
        success: false,
        error: 'stale_prompt',
        payload: { message: expect.stringMatching(/^Not answered: the prompt .* Nothing/) },
        requestId: 'r2',
      },
    ]);
  });

  it('prompt gone or screen unreadable: stale_prompt (fails closed)', async () => {
    for (const o of [{ onScreen: null }, { pane: '' }]) {
      const { ctx, handlers, client, sent, sig } = makeCtx(o);
      await handlers.send_choice(client, choice({ expectSignature: sig || 'sig-1' }), 'r3');
      expect(ctx.injector.sendChoiceDetailed).not.toHaveBeenCalled();
      expect(sent[0]).toMatchObject({ success: false, error: 'stale_prompt' });
    }
  });

  it('an app that does not say which prompt it shows: refused, told what to do', async () => {
    for (const extra of [{}, { selectedLabels: ['No'] }, { otherText: 'no, stop' }]) {
      const { ctx, handlers, client, sent } = makeCtx();
      await handlers.send_choice(client, choice(extra), 'r4');
      expect(ctx.injector.sendChoiceDetailed).not.toHaveBeenCalled();
      expect(sent[0]).toMatchObject({
        error: 'stale_prompt',
        payload: { message: expect.stringMatching(/Update or reload the app/) },
      });
    }
  });

  it('the start-up trust prompt still takes an answer without one', async () => {
    const { ctx, handlers, client } = makeCtx();
    await handlers.send_choice(client, choice({ promptKind: 'trust' }), 'r5');
    expect(ctx.injector.sendChoiceDetailed).toHaveBeenCalledWith(
      [0],
      3,
      false,
      undefined,
      'target-sess',
      { answerTrust: true, promptKind: 'trust' }
    );
  });
});

describe('send_choice on an AskUserQuestion box', () => {
  it('hands the signature of the box on screen to the injector', async () => {
    const { ctx, handlers, client } = makeCtx();
    const box = {
      question: 'Which lunch?',
      options: [{ label: 'Ramen' }, { label: 'Salad' }],
      multiSelect: false,
      auq: { screen: 'question' },
    };
    ctx.watcher.onScreenChoiceFor.mockReturnValue(box as never);
    await handlers.send_choice(client, choice({ expectSignature: choiceSignature(box) }), 'r1');
    expect(ctx.injector.sendChoiceDetailed).toHaveBeenCalledWith(
      [0],
      2,
      false,
      undefined,
      'target-sess',
      expect.objectContaining({ expectAuq: choiceSignature(box) })
    );
  });
});

describe('send_choice selectedLabels', () => {
  const FOUR = [
    { label: 'Yes' },
    { label: 'Yes, always allow' },
    { label: 'Yes, and switch to auto mode' },
    { label: 'No' },
  ];

  it('"no" resolves to the on-screen No (index 3 of 4), not the tapped index', async () => {
    const { ctx, handlers, client, sent, sig } = makeCtx({ onScreen: FOUR });
    await handlers.send_choice(
      client,
      choice({
        selectedIndices: [2],
        optionCount: 3,
        selectedLabels: ['no'],
        expectSignature: sig,
      }),
      'l1'
    );
    expect(ctx.injector.sendChoiceDetailed).toHaveBeenCalledWith(
      [3],
      4,
      false,
      undefined,
      'target-sess',
      expect.anything()
    );
    expect(sent[0]).toMatchObject({ success: true });
  });

  it('unknown label: stale_prompt, nothing injected (no positional fallback)', async () => {
    const { ctx, handlers, client, sent, sig } = makeCtx({ onScreen: FOUR });
    await handlers.send_choice(
      client,
      choice({ selectedLabels: ['maybe later'], expectSignature: sig }),
      'l2'
    );
    expect(ctx.injector.sendChoiceDetailed).not.toHaveBeenCalled();
    expect(sent[0]).toMatchObject({ success: false, error: 'stale_prompt' });
  });

  it('a label no row has is refused and named, never mapped to another row', async () => {
    const rows = [{ label: 'Yes' }, { label: 'Yes, and switch to auto mode' }, { label: 'No' }];
    const { ctx, handlers, client, sent, sig } = makeCtx({ onScreen: rows });
    const always = "yes, and don't ask again for this session";
    await handlers.send_choice(
      client,
      choice({ selectedIndices: [1], selectedLabels: [always], expectSignature: sig }),
      'l7'
    );
    expect(ctx.injector.sendChoiceDetailed).not.toHaveBeenCalled();
    expect(sent[0]).toMatchObject({
      error: 'stale_prompt',
      payload: { message: expect.stringContaining(`"${always}" is not one of the choices`) },
    });
  });

  it('a card made before the transcript named the tool: the bare box signature counts', async () => {
    const { ctx, handlers, client } = makeCtx({ onScreen: FOUR });
    const bare = normalizeChoice({ question: 'Do you want to proceed?', options: FOUR })!.signature;
    const send = (sig: string) =>
      handlers.send_choice(client, choice({ selectedLabels: ['No'], expectSignature: sig }), 'l8');
    await send('older-box');
    expect(ctx.injector.sendChoiceDetailed).not.toHaveBeenCalled();
    await send(bare);
    expect(ctx.injector.sendChoiceDetailed).toHaveBeenCalledTimes(1);
    // The injector checks again that this box is up, right before the key.
    const calls = ctx.injector.sendChoiceDetailed.mock.calls as unknown[][];
    expect(calls[0][5]).toMatchObject({ expectBox: bare });
  });

  it('labels but no box on screen: stale_prompt', async () => {
    const { ctx, handlers, client, sent } = makeCtx({ onScreen: null });
    await handlers.send_choice(
      client,
      choice({ selectedLabels: ['no'], expectSignature: 'sig-1' }),
      'l3'
    );
    expect(ctx.injector.sendChoiceDetailed).not.toHaveBeenCalled();
    expect(sent[0]).toMatchObject({ error: 'stale_prompt' });
  });

  it('tile saw the transcript fallback: accepted by label only, resolved on screen', async () => {
    const { ctx, handlers, client } = makeCtx({
      fallbackSig: 'transcript-sig',
      onScreen: FOUR,
    });
    await handlers.send_choice(
      client,
      choice({ selectedIndices: [2], selectedLabels: ['no'], expectSignature: 'transcript-sig' }),
      'l4'
    );
    expect(ctx.injector.sendChoiceDetailed).toHaveBeenCalledWith(
      [3],
      4,
      false,
      undefined,
      'target-sess',
      expect.anything()
    );

    // The same stale signature WITHOUT labels is refused (indices may not match the screen).
    const b = makeCtx({ fallbackSig: 'transcript-sig', onScreen: FOUR });
    await b.handlers.send_choice(b.client, choice({ expectSignature: 'transcript-sig' }), 'l5');
    expect(b.ctx.injector.sendChoiceDetailed).not.toHaveBeenCalled();
    expect(b.sent[0]).toMatchObject({ error: 'stale_prompt' });
  });
});

describe('send_input', () => {
  it('acks the TARGET session, not the active one', async () => {
    const { ctx, handlers, client } = makeCtx();
    await handlers.send_input(client, { input: 'hi', tmuxSessionName: 'target-sess' }, 'r5');
    expect(ctx.escalation.acknowledgeSession).toHaveBeenCalledWith('target-sess');
    expect(ctx.escalation.acknowledgeSession).not.toHaveBeenCalledWith('active-one');
  });
});

describe("send_choice on auto mode's confirmation box", () => {
  const box = {
    onScreen: [{ label: 'Yes' }, { label: 'No' }],
    autoMode: { kind: 'confirm', command: 'rm -rf x' },
    fallbackSig: 'transcript',
  };

  it('answers by label and ties the key to this box', async () => {
    const { ctx, handlers, client, sig } = makeCtx(box);
    const c = choice({ selectedLabels: ['No'], expectSignature: sig });
    await handlers.send_choice(client, c, 'a1');
    expect(ctx.injector.sendChoiceDetailed).toHaveBeenCalledWith(
      [1],
      2,
      false,
      undefined,
      'target-sess',
      expect.objectContaining({ expectBox: expect.any(String) })
    );
  });

  it.each([
    ['no signature', { selectedLabels: ['No'] }],
    ['no label', { expectSignature: 'live' }],
    ['the transcript prompt', { selectedLabels: ['No'], expectSignature: 'transcript' }],
    ['another box', { selectedLabels: ['No'], expectSignature: 'old' }],
  ])('refused as stale: %s', async (_n, extra) => {
    const { ctx, handlers, client, sent, sig } = makeCtx(box);
    const e = 'expectSignature' in extra && extra.expectSignature === 'live' ? sig : undefined;
    await handlers.send_choice(
      client,
      choice({ ...extra, ...(e ? { expectSignature: e } : {}) }),
      'a2'
    );
    expect(ctx.injector.sendChoiceDetailed).not.toHaveBeenCalled();
    expect(sent[0]).toMatchObject({ success: false, error: 'stale_prompt' });
  });
});

describe('cancel_input', () => {
  it('Stop that pressed nothing is reported, with the reason', async () => {
    const { ctx, handlers, client, sent } = makeCtx();
    const cancelInputDetailed = jest.fn(async () => ({
      ok: false,
      code: 'prompt_waiting',
      message: 'Not stopped: ...',
    }));
    Object.assign(ctx.injector, { cancelInputDetailed, cancelInput: jest.fn(async () => false) });
    const p = { clientMessageId: 'm', tmuxSessionName: 'target-sess' };
    await handlers.cancel_input(client, p, 'c1');
    expect(sent[0]).toMatchObject({
      type: 'cancel_input',
      success: false,
      error: 'prompt_waiting',
      payload: { message: 'Not stopped: ...' },
    });
    cancelInputDetailed.mockResolvedValue({ ok: true } as never);
    await handlers.cancel_input(client, p, 'c2');
    expect(sent[1]).toMatchObject({ success: true });
  });
});

it('send_feedback: its digit is not pressed while a box is up', async () => {
  const { ctx, handlers, client, sent } = makeCtx();
  const sendKeypress = jest.fn();
  Object.assign(ctx.injector, { sendKeypress });
  Object.assign(ctx, { broadcast: jest.fn() });
  let box: object | null = { question: 'q', options: [] };
  Object.assign(ctx.watcher, {
    clearFeedbackPrompt: jest.fn(),
    agentFor: () => ({ terminal: { detectActiveChoicePrompt: () => box } }),
  });
  await handlers.send_feedback(client, { key: '1', sessionId: 's' }, 'f1');
  expect(sendKeypress).not.toHaveBeenCalled();
  expect(sent[0]).toMatchObject({ success: false });
  box = null;
  await handlers.send_feedback(client, { key: '1', sessionId: 's' }, 'f2');
  expect(sendKeypress).toHaveBeenCalledWith('1', 's');
});

it('refuses to deliver to a reused tmux session', async () => {
  const { ctx, handlers, client, sent } = makeCtx();
  Object.assign(ctx.watcher, { getConversationIdsForSession: () => ['old', 'new'] });
  await handlers.send_input(
    client,
    { input: 'hello', tmuxSessionName: 'target', expectedThreadId: 'old' },
    'r'
  );
  expect(sent[0].error).toBe('thread_changed');
  expect(ctx.injector.sendInputDetailed).not.toHaveBeenCalled();
});
