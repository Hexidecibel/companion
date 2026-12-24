import { claudeCommand, classifyStartupPane } from '../../agents/claude/terminal';
import { parsePaneFooter } from '../../background-work';
import { ClaudePermissionModeTracker } from '../../model/transcript-state';
import { ConversationAccumulator, detectActiveChoicePrompt, parseJsonlLines } from '../../parser';
import { readPane } from '../../stuck/normalize';
import {
  footerMode,
  paneShowsWork,
  parseLaunchPermissionMode,
  PERMISSION_MODES,
  transcriptMode,
} from '../modes';

const RULE = '─'.repeat(80);
const box = (footer: string, prompt = '❯ ') => ['● Done.', RULE, prompt, RULE, footer].join('\n');

/** Real footers, Claude Code 2.1.357. */
const FOOTERS = [
  ['  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents', 'auto'],
  ['  ⏸ manual mode on · ? for shortcuts', 'manual'],
  ['  ⏸ manual mode on', 'manual'],
  ['  ⏵⏵ accept edits on (shift+tab to cycle)', 'acceptEdits'],
  ['  ⏸ plan mode on (shift+tab to cycle)', 'plan'],
  ['  ⏵⏵ bypass permissions on (shift+tab to cycle) · 2 shells', 'bypassPermissions'],
] as const;

it('a footer drawn by a command (indented) is none', () => {
  const pane = [RULE, '❯ ', RULE, '  ⏵⏵ bypass permissions on'].map((l) => ` ${l}`);
  expect(parsePaneFooter(['● x', ...pane].join('\n'))).toBeNull();
});

describe('footer modes', () => {
  it.each(FOOTERS)('%s', (footer, mode) => {
    expect(footerMode(footer)).toBe(mode);
    expect(parsePaneFooter(box(footer))?.mode).toBe(mode);
    expect(classifyStartupPane(footer)).toBe('ready');
    expect(readPane(box(footer, '❯\u00a0typed text')).alive).toBe(true);
  });

  it('knows no mode it was not taught, and ignores conversation text', () => {
    expect(footerMode('  ⏵⏵ dont ask on (shift+tab to cycle)')).toBeUndefined();
    expect(parsePaneFooter('⏵⏵ auto mode on\n' + box('  ? for shortcuts'))?.mode).toBeUndefined();
  });

  it.each(FOOTERS)('a box above "%s" is stale scrollback', (footer) => {
    const pane = ['Do you want to proceed?', '❯ 1. Yes', '  2. No', '', RULE, '❯\u00a0draft', RULE];
    expect(detectActiveChoicePrompt(pane.slice(0, 3).join('\n'))).not.toBeNull();
    expect(detectActiveChoicePrompt([...pane, footer].join('\n'))).toBeNull();
  });
});

describe('paneShowsWork', () => {
  it('a running turn, not a finished one', () => {
    expect(paneShowsWork(box('  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt'))).toBe(
      true
    );
    expect(paneShowsWork('✻ Crunching… (4s · ↓ 99 tokens)\n' + box('  ⏸ plan mode on'))).toBe(true);
    expect(paneShowsWork('✻ Cogitated for 14s · done 7:00 PM\n' + box('  ⏸ plan mode on'))).toBe(
      false
    );
  });
});

describe('launch', () => {
  it('emits only allowlisted modes', () => {
    for (const m of PERMISSION_MODES) {
      expect(claudeCommand(m)).toBe(`claude --permission-mode ${m}`);
    }
    for (const bad of ['default', 'dontAsk', 'auto; rm -rf ~', '$(id)', '', 'toString']) {
      expect(claudeCommand(bad as never)).toBe('claude');
    }
  });

  it('parses a request value', () => {
    expect(parseLaunchPermissionMode(undefined, 'claude')).toEqual({});
    expect(parseLaunchPermissionMode('default', 'codex')).toEqual({ mode: 'default' });
    expect(parseLaunchPermissionMode('auto', 'claude')).toEqual({ mode: 'auto' });
    expect(parseLaunchPermissionMode('auto', 'codex')).toHaveProperty('error');
    expect(parseLaunchPermissionMode('auto; id', 'claude')).toHaveProperty('error');
    expect(parseLaunchPermissionMode(['auto'], 'claude')).toHaveProperty('error');
  });
});

describe('transcript', () => {
  it('default = manual, unknown values keep the last known mode', () => {
    expect(transcriptMode('default')).toBe('manual');
    const t = new ClaudePermissionModeTracker();
    expect(t.state()).toBeNull();
    t.add({ type: 'permission-mode', permissionMode: 'bypassPermissions', sessionId: 'x' });
    t.add({ type: 'user', permissionMode: 'auto', message: { content: 'hi' } });
    expect(t.state()).toEqual({ mode: 'auto', seq: 2 });
    t.add({ type: 'permission-mode', permissionMode: 'dontAsk' });
    t.add({ type: 'user', permissionMode: 'plan', isSidechain: true });
    t.add({ type: 'user', message: { content: 'no mode' } });
    expect(t.state()).toEqual({ mode: 'auto', seq: 2 });
  });

  it('knows when: its own time, else that of the entry before', () => {
    const t = new ClaudePermissionModeTracker();
    const T = '2026-12-23T10:00:00.000Z';
    t.add({ type: 'assistant', timestamp: T });
    t.add({ type: 'permission-mode', permissionMode: 'plan' });
    expect(t.state()).toEqual({ mode: 'plan', seq: 1, at: Date.parse(T) });
    t.add({ type: 'user', permissionMode: 'plan', timestamp: '2026-12-23T10:00:05.000Z' });
    expect(t.state()!.at).toBe(Date.parse(T) + 5000);
  });

  it('reaches the accumulator', () => {
    const acc = new ConversationAccumulator();
    acc.append(
      parseJsonlLines('{"type":"permission-mode","permissionMode":"default","sessionId":"s"}')
    );
    expect(acc.permissionModeState()).toEqual({ mode: 'manual', seq: 1 });
  });
});
