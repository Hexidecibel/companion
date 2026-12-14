import fs from 'fs';
import path from 'path';
import { ClaudeModelTracker, CodexModelTracker, parseSwitchOutput } from '../transcript-state';
import { ConversationAccumulator } from '../../parser';
import { CodexAccumulator } from '../../agents/codex/parse';

const FIXTURE = path.join(__dirname, 'fixtures', 'cc2.1.347-model-effort-transcript.jsonl');
const lines = (): unknown[] =>
  fs
    .readFileSync(FIXTURE, 'utf-8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));

describe('parseSwitchOutput (Claude Code 2.1.347 wording)', () => {
  it.each([
    [
      'Set model to `Sonnet 5.5` and saved as your default for new sessions',
      { modelLabel: 'Sonnet 5.5' },
    ],
    ['Set model to Haiku 5.5', { modelLabel: 'Haiku 5.5' }],
    [
      'Set effort level to high (saved as your default for new sessions): Comprehensive',
      { effort: 'high' },
    ],
    ['Effort level set to auto', { effort: 'auto' }],
  ])('%s', (text, want) => {
    expect(parseSwitchOutput(text)).toEqual(want);
  });
  it('ignores errors', () => {
    expect(parseSwitchOutput("Model 'notamodel' not found")).toBeNull();
    expect(parseSwitchOutput('Unknown option: bogus. Options: low')).toBeNull();
  });
});

describe('ClaudeModelTracker', () => {
  it('follows the real transcript: turns, switches, errors', () => {
    const t = new ClaudeModelTracker();
    const states: Array<ReturnType<ClaudeModelTracker['state']>> = [];
    for (const e of lines()) {
      t.add(e);
      states.push(t.state());
    }
    const final = t.state()!;
    // Last lines: an assistant turn on haiku/high, then /model claude-sonnet-5-5.
    expect(final.model).toBe('claude-haiku-5-5');
    expect(final.effort).toBe('high');
    expect(final.switched?.modelLabel).toBe('Sonnet 5.5');
    // First turn ran on sonnet/high after the two commands.
    const firstTurn = states.find((s) => s?.model);
    expect(firstTurn).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'high' });
    expect(firstTurn?.switched).toBeUndefined();
  });

  it('skips synthetic assistant entries', () => {
    const t = new ClaudeModelTracker();
    t.add({ type: 'assistant', effort: 'low', message: { model: 'claude-opus-5-5', content: [] } });
    t.add({ type: 'assistant', message: { model: '<synthetic>', content: [] } });
    expect(t.state()).toMatchObject({ model: 'claude-opus-5-5', effort: 'low' });
  });

  it('is exposed by ConversationAccumulator', () => {
    const acc = new ConversationAccumulator();
    acc.append(lines() as never);
    expect(acc.modelState()?.model).toBe('claude-haiku-5-5');
  });
});

describe('CodexModelTracker', () => {
  const ctx = (model: string, effort: string | null, top?: string) => ({
    timestamp: '2026-12-14T10:00:00.000Z',
    type: 'turn_context',
    payload: {
      model,
      ...(top ? { effort: top } : {}),
      collaboration_mode: { mode: 'default', settings: { model, reasoning_effort: effort } },
    },
  });

  it('reads turn_context (null effort = default)', () => {
    const t = new CodexModelTracker();
    expect(t.state()).toBeNull();
    t.add(ctx('gpt-6.1-sol', null));
    expect(t.state()).toEqual({ model: 'gpt-6.1-sol', at: Date.parse('2026-12-14T10:00:00.000Z') });
    t.add(ctx('gpt-6.2-sol', 'high'));
    expect(t.state()).toMatchObject({ model: 'gpt-6.2-sol', effort: 'high' });
    t.add(ctx('gpt-6.2-sol', null, 'low'));
    expect(t.state()?.effort).toBe('low');
  });

  it('reads thread_settings_applied and is exposed by CodexAccumulator', () => {
    const acc = new CodexAccumulator();
    acc.append([
      {
        type: 'event_msg',
        payload: {
          type: 'thread_settings_applied',
          thread_settings: {
            model: 'gpt-6.3-astra',
            collaboration_mode: { settings: { reasoning_effort: 'max' } },
          },
        },
      },
    ]);
    expect(acc.modelState()).toMatchObject({ model: 'gpt-6.3-astra', effort: 'max' });
  });
});
