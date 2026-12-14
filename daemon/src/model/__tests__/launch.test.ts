import { claudeCommand } from '../../agents/claude/terminal';
import { codexCommand } from '../../agents/codex/terminal';
import { launchLineFor } from '../../session-spawn';

describe('launch lines with model / effort', () => {
  it('Claude: --model / --effort, auto = no flag', () => {
    expect(claudeCommand()).toBe('claude');
    expect(claudeCommand('bypassPermissions')).toBe('claude --permission-mode bypassPermissions');
    expect(claudeCommand('bypassPermissions', { model: 'sonnet', effort: 'high' })).toBe(
      'claude --permission-mode bypassPermissions --model sonnet --effort high'
    );
    expect(claudeCommand(undefined, { model: 'claude-opus-5-5[1m]', effort: 'auto' })).toBe(
      'claude --model claude-opus-5-5[1m]'
    );
  });

  it('Codex: -m / -c model_reasoning_effort', () => {
    expect(codexCommand(undefined, { model: 'gpt-6.2-sol', effort: 'xhigh' })).toBe(
      'codex -m gpt-6.2-sol -c model_reasoning_effort=xhigh'
    );
    expect(codexCommand('bypassPermissions', { effort: 'ultra' })).toBe(
      'codex --dangerously-bypass-approvals-and-sandbox -c model_reasoning_effort=ultra'
    );
  });

  it.each(['sonnet; rm -rf ~', '$(whoami)', 'a b', '`id`', 'x\ny', "o'pus", '--dangerous'])(
    'drops unsafe model %j',
    (bad) => {
      expect(claudeCommand(undefined, { model: bad, effort: bad })).toBe('claude');
      expect(codexCommand(undefined, { model: bad, effort: bad })).toBe('codex');
      expect(launchLineFor('claude', undefined, undefined, { model: bad })).toBe('claude');
    }
  );
});
