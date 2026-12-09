import { registerThreadHandlers } from '../threads';
import { ThreadError } from '../../threads/service';
import type { HandlerContext, AuthenticatedClient } from '../../handler-context';

function makeCtx(capError: string | null, threads: unknown = {}) {
  const sent: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const ctx = {
    config: { listeners: [{ port: 9877, tls: false }] },
    send: (_ws: unknown, r: Record<string, unknown>) => sent.push(r),
    requireRemoteCapability: jest.fn(() => capError),
    rateLimiter: { check: jest.fn(() => null) },
    auditLog: { append: (e: Record<string, unknown>) => audits.push(e) },
    threads,
  } as unknown as HandlerContext;
  return { ctx, sent, audits };
}

const client = {
  id: 'c1',
  ws: {},
  isLocal: true,
  listenerPort: 9877,
} as unknown as AuthenticatedClient;

describe('thread handlers', () => {
  it('refuses threads_create without the dispatch capability and audits it', async () => {
    const createThread = jest.fn();
    const { ctx, sent, audits } = makeCtx('capability_disabled', { createThread });
    await registerThreadHandlers(ctx).threads_create(
      client,
      { prompt: 'x', commandRoot: '/tmp' },
      'r1'
    );
    expect(createThread).not.toHaveBeenCalled();
    expect(ctx.requireRemoteCapability).toHaveBeenCalledWith(client, 'dispatch');
    expect(sent[0]).toMatchObject({
      type: 'thread_created',
      success: false,
      error: 'capability_disabled',
      requestId: 'r1',
    });
    expect(audits[0]).toMatchObject({
      action: 'threads_create',
      result: { ok: false, error: 'capability_disabled' },
    });
  });

  it('rate limits threads_create', async () => {
    const createThread = jest.fn();
    const { ctx, sent } = makeCtx(null, { createThread });
    // eslint-disable-next-line @typescript-eslint/unbound-method -- jest mock, no this
    const rlCheck = ctx.rateLimiter.check as jest.Mock;
    rlCheck.mockReturnValue(5000);
    await registerThreadHandlers(ctx).threads_create(client, { prompt: 'x' }, 'r');
    expect(rlCheck).toHaveBeenCalledWith('c1', 'thread_create');
    expect(createThread).not.toHaveBeenCalled();
    expect(sent[0]).toMatchObject({ error: 'rate_limited', payload: { retryAfterMs: 5000 } });
  });

  it('passes sanitized input to the service and returns its result', async () => {
    const out = { result: 'created', thread: { sessionName: 's', threadId: 't' } };
    const createThread = jest.fn(async () => out);
    const { ctx, sent } = makeCtx(null, { createThread });
    await registerThreadHandlers(ctx).threads_create(
      client,
      {
        prompt: 'go',
        commandRoot: '/w',
        title: 'T',
        waitMs: 'x',
        permissionMode: 'weird',
        caller: { pid: 7 },
      },
      'r'
    );
    expect(createThread).toHaveBeenCalledWith({
      prompt: 'go',
      commandRoot: '/w',
      title: 'T',
      caller: { pid: 7 },
    });
    expect(sent[0]).toMatchObject({ type: 'thread_created', success: true, payload: out });
  });

  it('maps service errors to codes', async () => {
    const listThreads = jest.fn(async () => {
      throw new ThreadError('unknown_project', 'No project matches "x"');
    });
    const { ctx, sent } = makeCtx(null, { listThreads });
    await registerThreadHandlers(ctx).threads_list(client, { project: 'x' }, 'r');
    expect(sent[0]).toMatchObject({
      type: 'threads',
      success: false,
      error: 'unknown_project',
      payload: { detail: 'No project matches "x"' },
    });
  });

  it('answers threads_unavailable without a service', async () => {
    const { ctx, sent } = makeCtx(null, null);
    await registerThreadHandlers(ctx).threads_list_projects(client, {}, 'r');
    expect(sent[0]).toMatchObject({ success: false, error: 'threads_unavailable' });
  });
});
