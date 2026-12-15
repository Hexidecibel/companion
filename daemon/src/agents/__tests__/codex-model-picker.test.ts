import fs from 'fs';
import path from 'path';
import {
  codexModelCommand,
  codexModelResults,
  newCodexModelResults,
  parseCodexModelPicker,
  switchCodexModel,
  type CodexModelIO,
} from '../codex/model-picker';
import { parseCodexStatusLine } from '../codex/model-footer';

const DIR = path.join(__dirname, 'fixtures', 'codex');
const fx = (name: string) => fs.readFileSync(path.join(DIR, name), 'utf-8');
const FIXTURES = fs
  .readdirSync(DIR)
  .filter((n) => /^live-017\d-model-picker-.*\.txt$/.test(n))
  .sort();

describe('model-picker fixtures', () => {
  it('has the live captures', () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(20);
  });

  it.each(FIXTURES)('%s', (file) => {
    const pane = fx(file);
    const want = JSON.parse(fx(file.replace(/\.txt$/, '.expected.json')));
    expect({
      picker: parseCodexModelPicker(pane),
      results: codexModelResults(pane),
      footer: parseCodexStatusLine(pane),
    }).toEqual(JSON.parse(JSON.stringify(want)));
  });

  it('reads the menu screens', () => {
    const models = parseCodexModelPicker(fx('live-0175-model-picker-models.txt'))!;
    expect(models.screen).toBe('model');
    expect(models.sessionKey).toBe(false);
    expect(models.rows.some((r) => r.current)).toBe(true);
    const reasoning = parseCodexModelPicker(fx('live-0175-model-picker-reasoning.txt'))!;
    expect(reasoning.screen).toBe('reasoning');
    expect(reasoning.forModel).toBe('GPT-6.2-Sol');
    expect(reasoning.sessionKey).toBe(true);
    expect(reasoning.rows[reasoning.rows.length - 1].more).toBe(true);
    expect(parseCodexModelPicker(fx('live-0175-model-picker-advanced.txt'))!.screen).toBe(
      'advanced'
    );
  });

  it('reads results and errors', () => {
    const r = codexModelResults(fx('live-0177-model-picker-inline-bad-effort.txt'));
    expect(r[r.length - 1]).toEqual({
      kind: 'error',
      text: "Reasoning level 'ultra' is unavailable for gpt-6-luna. Available: low, medium, high, xhigh, max.",
    });
    const ok = codexModelResults(fx('live-0175-model-picker-inline-reasoning.txt'));
    expect(ok[ok.length - 1]).toMatchObject({
      kind: 'changed',
      model: 'gpt-6.2-sol',
      effort: 'high',
      sessionOnly: true,
    });
    // The menu's Enter saves a default: no "for this session only".
    const saved = codexModelResults(fx('live-0175-model-picker-default-saved.txt'));
    expect(saved[saved.length - 1]).toMatchObject({ model: 'gpt-6-luna', sessionOnly: false });
  });

  it('the menu footer is not a status line', () => {
    expect(parseCodexStatusLine(fx('live-0175-model-picker-reasoning.txt'))).toBeNull();
  });
});

describe('codexModelCommand', () => {
  it('builds the inline command', () => {
    expect(codexModelCommand({ model: 'gpt-6-luna', effort: 'high' })).toBe(
      '/model gpt-6-luna --reasoning=high'
    );
    expect(codexModelCommand({ model: 'gpt-6-luna' })).toBe('/model gpt-6-luna');
    expect(codexModelCommand({ effort: 'low' })).toBe('/model --reasoning=low');
  });
  it('rejects invalid input', () => {
    expect(codexModelCommand({})).toBeNull();
    expect(codexModelCommand({ effort: 'auto' })).toBeNull();
    expect(codexModelCommand({ effort: 'bogus' })).toBeNull();
    expect(codexModelCommand({ model: 'x; rm -rf /' })).toBeNull();
  });
});

describe('newCodexModelResults', () => {
  const a = { kind: 'error' as const, text: 'a' };
  const b = { kind: 'error' as const, text: 'b' };
  it('returns the appended lines', () => {
    expect(newCodexModelResults([a], [a, b])).toEqual([b]);
    expect(newCodexModelResults([a], [a])).toEqual([]);
    expect(newCodexModelResults([a], [b])).toEqual([b]);
  });
});

// ---------------------------------------------------------------------------

const IDLE = fx('live-0177-model-picker-inline-paste.txt');
const changed = (base: string, line: string) => `${base}\n\n${line}\n`;

function fakeIO(
  panes: (string | null)[],
  opts: { send?: Awaited<ReturnType<CodexModelIO['send']>> } = {}
) {
  const sent: string[] = [];
  const keys: string[] = [];
  let i = 0;
  const io: CodexModelIO = {
    capture: async () => panes[Math.min(i++, panes.length - 1)],
    send: async (t) => {
      sent.push(t);
      return opts.send ?? { ok: true };
    },
    pressKey: async (k) => {
      keys.push(k);
    },
    sleep: async () => {},
  };
  return { io, sent, keys };
}

describe('switchCodexModel', () => {
  it('ok on the "Model changed" line', async () => {
    const { io, sent } = fakeIO([
      IDLE,
      changed(IDLE, '• Model changed to gpt-6.2-sol max for this session only'),
    ]);
    const r = await switchCodexModel(io, {
      model: 'gpt-6.2-sol',
      effort: 'max',
      label: 'GPT-6.2-Sol',
    });
    expect(sent).toEqual(['/model gpt-6.2-sol --reasoning=max']);
    expect(r).toMatchObject({ ok: true, model: 'gpt-6.2-sol', effort: 'max' });
  });

  it('rejected carries Codex text', async () => {
    const { io } = fakeIO([
      IDLE,
      changed(IDLE, "■ Model 'bogus-x' is unavailable. Use /model to see available models."),
    ]);
    const r = await switchCodexModel(io, { model: 'bogus-x' });
    expect(r).toMatchObject({
      ok: false,
      error: 'rejected',
      message: "Model 'bogus-x' is unavailable. Use /model to see available models.",
    });
  });

  it('a different "changed" line is not_verified', async () => {
    const { io } = fakeIO([
      IDLE,
      changed(IDLE, '• Model changed to gpt-6-luna low for this session only'),
    ]);
    const r = await switchCodexModel(io, { model: 'gpt-6-luna', effort: 'high' });
    expect(r).toMatchObject({ ok: false, error: 'not_verified' });
  });

  it('refuses while the menu is open', async () => {
    const { io, sent } = fakeIO([fx('live-0175-model-picker-models.txt')]);
    const r = await switchCodexModel(io, { effort: 'low' });
    expect(r.error).toBe('picker_open');
    expect(sent).toEqual([]);
  });

  it('backs out with Esc when the menu opens instead', async () => {
    const menu = fx('live-0175-model-picker-reasoning.txt');
    const { io, keys } = fakeIO([IDLE, menu, menu, IDLE]);
    const r = await switchCodexModel(io, { effort: 'low' });
    expect(r.error).toBe('picker_opened');
    expect(keys).toEqual(['Escape', 'Escape']);
  });

  it('send refused passes the reason', async () => {
    const { io } = fakeIO([IDLE], {
      send: { ok: false, reason: 'draft', message: 'Draft in the box' },
    });
    const r = await switchCodexModel(io, { effort: 'low' });
    expect(r).toMatchObject({ ok: false, error: 'send_refused', sendReason: 'draft' });
  });

  it('no pane', async () => {
    const { io } = fakeIO([null]);
    expect((await switchCodexModel(io, { effort: 'low' })).error).toBe('no_pane');
  });

  it('times out as not_verified', async () => {
    const { io } = fakeIO([IDLE]);
    const r = await switchCodexModel(
      io,
      { model: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
      { timeoutMs: 1000 }
    );
    expect(r.error).toBe('not_verified');
  });

  it('the rollout confirms', async () => {
    const { io } = fakeIO([IDLE]);
    io.transcriptConfirms = () => true;
    const r = await switchCodexModel(io, { model: 'gpt-6.2-sol' });
    expect(r).toMatchObject({ ok: true, model: 'gpt-6.2-sol' });
  });

  it('the footer confirms after a few looks', async () => {
    // IDLE footer: GPT-6-Luna high, no result line beyond the existing one.
    const { io } = fakeIO([IDLE]);
    const r = await switchCodexModel(io, {
      model: 'gpt-6-luna',
      effort: 'high',
      label: 'GPT-6-Luna',
    });
    expect(r).toMatchObject({ ok: true, trace: expect.arrayContaining(['ok (footer)']) });
  });
});
