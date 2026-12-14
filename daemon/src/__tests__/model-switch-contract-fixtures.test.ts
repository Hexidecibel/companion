/**
 * Claude Code /model and /effort as seen on the pane (real captures,
 * fixtures/cc-contract/{model,effort}-cc*.txt + .expected.json). Format drift is
 * caught live by `bin/test-cc-contract --only model_switch,effort_switch`.
 */
import fs from 'fs';
import path from 'path';
import { parseClaudeSwitchConfirm, readClaudeSwitchResult } from '../agents/claude/model-switch';
import { claudeTerminal } from '../agents/claude/terminal';

const DIR = path.join(__dirname, 'fixtures', 'cc-contract');
const cases = fs
  .readdirSync(DIR)
  .filter((f) => /^(model|effort)-cc.*\.expected\.json$/.test(f))
  .map((f) => f.replace(/\.expected\.json$/, ''));

describe('Claude /model + /effort pane contract', () => {
  it('has fixtures', () => {
    expect(cases.length).toBeGreaterThanOrEqual(8);
  });

  it.each(cases)('%s', (name) => {
    const pane = fs.readFileSync(path.join(DIR, `${name}.txt`), 'utf-8');
    const want = JSON.parse(fs.readFileSync(path.join(DIR, `${name}.expected.json`), 'utf-8'));
    expect(parseClaudeSwitchConfirm(pane)).toEqual(want.confirm);
    if (want.confirm) {
      // The box is a choice box for the injector's guard: nothing is typed over it.
      expect(claudeTerminal.detectActiveChoicePrompt(pane)).not.toBeNull();
    } else {
      expect(readClaudeSwitchResult(pane, want.command)).toEqual(want.result);
    }
  });

  it('no answer yet = null', () => {
    expect(readClaudeSwitchResult('❯ /model opus\n', '/model opus')).toBeNull();
  });
});
