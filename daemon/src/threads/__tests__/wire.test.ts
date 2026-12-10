/**
 * Startup prompt of a new Codex thread: wait for the composer, skip the
 * update prompt (Esc, never Enter), relaunch once after a self-update exit,
 * and never report a refused send as sent.
 */
import * as fs from 'fs';
import * as path from 'path';
import { deliverStartupPrompt } from '../wire';

const FIX = path.join(__dirname, '..', '..', 'agents', '__tests__', 'fixtures', 'codex');
const read = (n: string) => fs.readFileSync(path.join(FIX, n), 'utf-8');
const IDLE = read('live-0175-idle.txt');
const UPDATE = read('live-0175-update-prompt.txt');
const EXITED = read('live-0175-self-update-exit.txt');
const TRUST = read('live-trust.txt');

type Sent = { ok: true } | { ok: false; reason: string; code: string; message: string };

function fakeCtx(panes: () => string, sent: Sent = { ok: true }) {
  const keys: string[] = [];
  const typed: string[] = [];
  const inputs: string[] = [];
  const ctx = {
    injector: {
      capturePaneContent: jest.fn(async () => panes()),
      sendKeypress: jest.fn(async (k: string) => {
        keys.push(k);
      }),
      sendInputDetailed: jest.fn(async (t: string) => {
        inputs.push(t);
        return sent;
      }),
    },
    tmux: {
      sendKeys: jest.fn(async (_s: string, t: string) => {
        typed.push(t);
        return true;
      }),
    },
  };
  return { ctx, keys, typed, inputs };
}

const req = { sessionName: 'cdx-1', prompt: 'do the thing' };
const fast = { pollMs: 1, skipRetryMs: 0, timeoutMs: 400 };

describe('deliverStartupPrompt (Codex thread spawn)', () => {
  it('sends the prompt once the 0.175 composer is up', async () => {
    const f = fakeCtx(() => IDLE);
    expect(await deliverStartupPrompt(f.ctx as never, req, 'codex', fast)).toEqual({
      ok: true,
      promptSent: true,
    });
    expect(f.inputs).toEqual(['do the thing']);
    expect(f.keys).toEqual([]);
  });

  it('skips the update prompt with Esc (never Enter), then sends', async () => {
    let pane = UPDATE;
    const f = fakeCtx(() => pane);
    f.ctx.injector.sendKeypress.mockImplementation(async (k: string) => {
      f.keys.push(k);
      if (k === 'Escape') pane = IDLE;
    });
    const r = await deliverStartupPrompt(f.ctx as never, req, 'codex', fast);
    expect(r).toEqual({ ok: true, promptSent: true });
    expect(f.keys).toEqual(['Escape']);
  });

  it('relaunches Codex once after it updated itself and quit', async () => {
    let pane = EXITED;
    const f = fakeCtx(() => pane);
    f.ctx.injector.sendKeypress.mockImplementation(async (k: string) => {
      f.keys.push(k);
      if (k === 'Enter') pane = `${EXITED} codex\n\n${IDLE}`;
    });
    const r = await deliverStartupPrompt(f.ctx as never, req, 'codex --some-flag', fast);
    expect(r).toEqual({ ok: true, promptSent: true });
    expect(f.typed).toEqual(['codex --some-flag']);
    expect(f.keys).toEqual(['Enter']);
  });

  it('relaunches only once; a second exit is reported, the prompt not sent', async () => {
    const f = fakeCtx(() => EXITED);
    const r = await deliverStartupPrompt(f.ctx as never, req, 'codex', fast);
    expect(f.typed).toEqual(['codex']);
    expect(r).toMatchObject({ ok: true, promptSent: false });
    expect(f.inputs).toEqual([]);
  });

  it('never answers the trust prompt', async () => {
    const f = fakeCtx(() => TRUST);
    const r = await deliverStartupPrompt(f.ctx as never, req, 'codex', fast);
    expect(r).toMatchObject({ ok: true, promptSent: false });
    expect(r.ok && r.note).toMatch(/trust prompt/);
    expect(f.keys).toEqual([]);
    expect(f.inputs).toEqual([]);
  });

  it('a refused send is reported as not sent', async () => {
    const f = fakeCtx(() => IDLE, {
      ok: false,
      reason: 'draft',
      code: 'prompt_has_draft',
      message: 'Not sent: the prompt has an unsent draft in the terminal.',
    });
    const r = await deliverStartupPrompt(f.ctx as never, req, 'codex', fast);
    expect(r).toMatchObject({ ok: true, promptSent: false });
    expect(r.ok && r.note).toMatch(/unsent draft/);
  });
});
