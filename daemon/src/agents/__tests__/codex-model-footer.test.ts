import fs from 'fs';
import path from 'path';
import { parseCodexStatusLine } from '../codex/model-footer';

const fx = (name: string) =>
  fs.readFileSync(path.join(__dirname, 'fixtures', 'codex', name), 'utf-8');

describe('parseCodexStatusLine', () => {
  it.each([
    ['live-0175-working.txt', { label: 'GPT-6.2-Sol', effort: 'low' }],
    ['live-0175-working2.txt', { label: 'GPT-6.2-Sol', effort: 'low' }],
    ['live-0175-draft.txt', { label: 'GPT-6.2-Sol', effort: 'low' }],
    ['live-0175-self-update-running.txt', { label: 'gpt-5', effort: 'low' }],
    ['live-idle.ansi', { label: 'GPT-6.1-Sol' }],
  ])('%s', (file, want) => {
    expect(parseCodexStatusLine(fx(file))).toEqual(want);
  });

  it('returns null without a footer', () => {
    expect(parseCodexStatusLine(fx('live-0175-idle.txt'))).toBeNull();
    expect(parseCodexStatusLine('')).toBeNull();
    expect(parseCodexStatusLine('  some text · with dots')).toBeNull();
  });
});
