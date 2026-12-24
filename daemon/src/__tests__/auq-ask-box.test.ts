/**
 * The AskUserQuestion box as Claude Code draws it by 2.1.355: what is told
 * apart (live box, quoted box, unreadable box) and how the driver answers it.
 * The exact parse of every real capture is in auq-contract-fixtures.test.ts.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parseClaudeAuqBox } from '../agents/claude/auq-box';
import { driveClaudeAuq, type AuqIO } from '../agents/claude/auq-driver';
import { detectActiveChoicePrompt } from '../agents/claude/terminal';
import type { KeyStep } from '../agents/types';
import { normalizeChoice } from '../pending-prompt';

const DIR = path.join(__dirname, 'fixtures', 'cc-contract');
const fx = (name: string): string => fs.readFileSync(path.join(DIR, `auq-${name}.txt`), 'utf8');

const SINGLE = fx('cc2.1.357-single-w120-s1');
const MULTI = fx('cc2.1.357-multi-w120-s1');
const MQ1 = fx('cc2.1.357-multi-question-w120-s1');
const MQ2 = fx('cc2.1.357-multi-question-w120-s2');
const MQ3 = fx('cc2.1.357-multi-question-w120-s3');
const REVIEW = fx('cc2.1.357-multi-question-w120-s4');
const QUOTED = fx('cc2.1.357-quoted-box-w120-s1');
const SCROLLED = fx('cc2.1.357-scrolled-w60-s1');
const NEXT = fx('cc2.1.358-next-focused-w60-s1');
const RULE = '─'.repeat(120);
const GONE = `● OK\n\n${RULE}\n❯ \n${RULE}\n  ⏵⏵ bypass permissions on (shift+tab to cycle)`;

/** The box alone, colours dropped. */
// eslint-disable-next-line no-control-regex
const plain = (pane: string): string => pane.replace(/\x1b\[[0-9;]*m/g, '');
const boxOf = (pane: string): string => plain(pane).slice(plain(pane).lastIndexOf(RULE));

const cursorTo = (pane: string, line: RegExp): string =>
  plain(pane)
    .split('\n')
    .map((l) => l.replace(/^ {2}❯/, '   '))
    .map((l) => (line.test(l) ? `  ❯${l.slice(3)}` : l))
    .join('\n');
const check = (pane: string, n: number): string =>
  plain(pane).replace(new RegExp(`^(  . ${n}\\. )\\[( |✔)\\]`, 'm'), (_m, a, c) =>
    c === ' ' ? `${a}[✔]` : `${a}[ ]`
  );
const footer = (pane: string, f: string): string =>
  pane.replace(/ {2}↑\/↓ to navigate.*esc to cancel/, `  ${f}`);

function fakeIO(
  start: string | null,
  on: (screen: string, key: string) => string | null | undefined = () => undefined
) {
  let screen = start;
  const keys: string[] = [];
  const io: AuqIO = {
    capture: async () => screen,
    send: async (steps: KeyStep[]) => {
      for (const s of steps) {
        if (s.type === 'delay') continue;
        const k = s.type === 'key' ? s.key : `text:${(s as { text: string }).text}`;
        keys.push(k);
        const next = on(screen ?? '', k);
        if (next !== undefined) screen = next;
      }
      return true;
    },
    sleep: async () => {},
  };
  return { io, keys, set: (s: string | null) => (screen = s) };
}

describe('Ask box: what is a live question', () => {
  it('a plain capture (no colours) reads the same', () => {
    const view = (p: string) => {
      const b = parseClaudeAuqBox(p)!;
      return { q: b.question, o: b.options, other: b.auq.other };
    };
    expect(view(plain(SINGLE))).toEqual(view(SINGLE));
    expect(view(plain(MULTI))).toEqual(view(MULTI));
  });

  it('a box quoted in the conversation is not a question', () => {
    const quoted = boxOf(SINGLE)
      .split('\n')
      .map((l) => `  ${l}`)
      .join('\n');
    expect(detectActiveChoicePrompt(`● It looks like this:\n${quoted}\n\n${GONE}`)).toBeNull();
    // Not even one that starts in column 0: the prompt box is below it.
    expect(parseClaudeAuqBox(`${boxOf(SINGLE)}\n${GONE}`)).toBeNull();
  });

  it('a quoted box above another live dialog is not that dialog', () => {
    const quoted = boxOf(SINGLE)
      .split('\n')
      .map((l) => `  ${l}`)
      .join('\n');
    const dialog = `${RULE}\n  Bash command\n\n  rm -r build\n\n  Do you want to proceed?\n  ❯ 1. Yes\n    2. No\n\n  Esc to cancel · Tab to amend`;
    expect(parseClaudeAuqBox(`● Like:\n${quoted}\n\n${dialog}`)).toBeNull();
  });

  it('lists, rules and footers in the question and options do not move the numbers', () => {
    const b = parseClaudeAuqBox(QUOTED)!;
    expect(b.options.map((o) => o.label)).toEqual([
      '1. Do it now\ufffd 2. Not a row',
      '❯ 2. Later [ ] ✔',
      'Type something else',
    ]);
    expect(b.auq.other).toEqual({ number: 4 });
  });
});

describe('Ask box: unreadable means no options', () => {
  const unreadable = (pane: string) => {
    const b = detectActiveChoicePrompt(pane);
    expect(b?.auq?.unreadable).toBe(true);
    expect(b!.options).toEqual([]);
    expect(normalizeChoice(b)).toBeNull();
  };

  it('options scrolled out on a short terminal', () => {
    unreadable(SCROLLED);
    // Also with the top of the box outside the capture.
    unreadable(SCROLLED.split('\n').slice(-12).join('\n'));
  });
  it('a row number missing', () => unreadable(SINGLE.replace(/2\. /g, '5. ')));
  it('a line where the layout has none', () => {
    unreadable(plain(SINGLE).replace('  ↑/↓ to nav', '  Something new\n\n  ↑/↓ to nav'));
  });
  it('a footer that names other keys than the rows', () => {
    unreadable(footer(plain(SINGLE), '↑/↓ to navigate · space to toggle · esc to cancel'));
  });
  it('a half drawn box', () => {
    unreadable(plain(MULTI).replace(/\n {7}Submit\n/, '\n'));
  });
});

describe('driveClaudeAuq on the Ask box', () => {
  it('single select: one digit', async () => {
    const { io, keys } = fakeIO(SINGLE, (_s, k) => (k === '2' ? GONE : undefined));
    expect(await driveClaudeAuq(io, { selectedIndices: [1] })).toMatchObject({
      ok: true,
      outcome: 'answered',
    });
    expect(keys).toEqual(['2']);
  });

  it('unreadable, or no capture: nothing is pressed and the message says so', async () => {
    for (const screen of [SCROLLED, null]) {
      const { io, keys } = fakeIO(screen);
      const r = await driveClaudeAuq(io, { selectedIndices: [0] });
      expect(r).toMatchObject({ ok: false, error: 'unsupported' });
      expect(r.message).toMatch(/Nothing was pressed/);
      expect(keys).toEqual([]);
    }
  });

  it('another question than the one answered: nothing is pressed', async () => {
    const expectSig = normalizeChoice(parseClaudeAuqBox(MQ1))!.signature;
    const other = fakeIO(MQ2);
    expect(
      await driveClaudeAuq(other.io, { selectedIndices: [1], expect: expectSig })
    ).toMatchObject({ ok: false, error: 'prompt_gone' });
    expect(other.keys).toEqual([]);
    const same = fakeIO(MQ1, () => MQ2);
    expect(
      await driveClaudeAuq(same.io, { selectedIndices: [1], expect: expectSig })
    ).toMatchObject({ ok: true, outcome: 'next_question' });
  });

  it('an unreadable screen after the answer is not taken for "answered"', async () => {
    const { io } = fakeIO(SINGLE, () => SCROLLED);
    expect(await driveClaudeAuq(io, { selectedIndices: [1] })).toMatchObject({
      ok: false,
      error: 'choice_unclear',
    });
  });

  const oneMulti = (s: string, k: string): string | undefined => {
    if (/^[1-4]$/.test(k)) return check(s, Number(k));
    if (k === 'Right')
      return footer(
        cursorTo(s, /^ {7}Submit$/),
        '↑/↓ to navigate · enter to confirm · esc to cancel'
      );
    if (k === 'Enter' && /❯ {4}Submit/.test(s)) return GONE;
    return undefined;
  };

  it('one-question multi-select: Right to Submit, Enter sends it (no review)', async () => {
    const { io, keys } = fakeIO(MULTI, oneMulti);
    const r = await driveClaudeAuq(io, { selectedIndices: [0, 2], submit: true });
    expect(r).toMatchObject({ ok: true, outcome: 'submitted' });
    expect(keys).toEqual(['1', '3', 'Right', 'Enter']);
  });

  it('... and gets no key without the explicit Submit', async () => {
    const { io, keys } = fakeIO(MULTI, oneMulti);
    const r = await driveClaudeAuq(io, { selectedIndices: [0] });
    expect(r).toMatchObject({ ok: false, error: 'unsupported' });
    expect(keys).toEqual([]);
  });

  it('Enter is not pressed when the cursor did not get to Submit', async () => {
    const { io, keys } = fakeIO(MULTI, (s, k) => (k === 'Right' ? undefined : oneMulti(s, k)));
    const r = await driveClaudeAuq(io, { selectedIndices: [0], submit: true });
    expect(r).toMatchObject({ ok: false, error: 'choice_not_applied' });
    expect(keys).toEqual(['1', 'Right']);
  });

  it('box answered in the terminal between two toggles: the rest is not typed', async () => {
    const { io, keys } = fakeIO(MULTI, () => GONE);
    const r = await driveClaudeAuq(io, { selectedIndices: [0, 1, 2], submit: true });
    expect(r).toMatchObject({ ok: false, error: 'choice_not_applied' });
    expect(keys).toEqual(['1']);
  });

  it('cursor on the Next row (digits do nothing there): goes back to the options first', async () => {
    const onOther = footer(
      cursorTo(NEXT, /^ {4}3\./),
      'enter to confirm · ctrl+g to edit in Vim · esc to cancel'
    );
    const onSoup = footer(
      cursorTo(NEXT, /^ {4}2\./),
      '←/→ to switch · space to toggle · esc to cancel'
    );
    const start = plain(NEXT);
    const { io, keys } = fakeIO(start, (s, k) => {
      if (k === 'Up') return s === start ? onOther : onSoup;
      if (/^[123]$/.test(k) && s !== start && s !== onOther) return check(s, Number(k));
      if (k === 'Right') return REVIEW;
      return undefined;
    });
    const r = await driveClaudeAuq(io, { selectedIndices: [1] });
    expect(keys).toEqual(['Up', 'Up', '1', '2', '3', 'Right']);
    expect(r).toMatchObject({ ok: true, outcome: 'review' });
  });

  it('typed answer: clears a wrapped old text line by line, no line break is typed', async () => {
    const field = '↑/↓ to navigate · enter to submit · ctrl+g to edit in Vim · esc to cancel';
    const withText = (t: string) =>
      footer(cursorTo(SINGLE, /^ {4}4\./), field).replace('Type something else', t);
    const texts = [`${'long words '.repeat(9)}\n       second line`, 'long words'];
    let left = 0;
    const { io, keys } = fakeIO(withText(texts[0]), (_s, k) => {
      if (k === 'C-k') return withText(texts[++left] ?? 'Type something else');
      if (k.startsWith('text:')) return withText(k.slice(5));
      if (k === 'Enter') return GONE;
      return undefined;
    });
    const r = await driveClaudeAuq(io, { selectedIndices: [], otherText: 'two\n1 lines' });
    expect(r).toMatchObject({ ok: true, outcome: 'answered' });
    expect(keys).toEqual(['C-u', 'C-k', 'C-u', 'C-k', 'text:two 1 lines', 'Enter']);
  });

  it('review: Submit, Cancel and Back', async () => {
    const submit = fakeIO(REVIEW, () => GONE);
    expect(await driveClaudeAuq(submit.io, { selectedIndices: [0] })).toMatchObject({
      outcome: 'submitted',
    });
    expect(submit.keys).toEqual(['1']);
    const cancel = fakeIO(REVIEW, () => GONE);
    await driveClaudeAuq(cancel.io, { selectedIndices: [1] });
    expect(cancel.keys).toEqual(['2']);
    const back = fakeIO(REVIEW, () => MQ3);
    expect(await driveClaudeAuq(back.io, { selectedIndices: [], navigate: 'back' })).toMatchObject({
      outcome: 'navigated',
    });
    expect(back.keys).toEqual(['Left']);
  });
});

describe('plan mode: "Planning: <file>" above the title', () => {
  const planning = (pane: string): string => {
    const at = pane.lastIndexOf('\n', pane.search(/ {2}(?:\x1b\[[0-9;]*m)*Ask/)) + 1; // eslint-disable-line no-control-regex
    return `${pane.slice(0, at)}  Planning: /home/u/.claude/plans/a-long-na\n  me.md\n\n${pane.slice(at)}`;
  };

  it('reads the real box', () => {
    const pane = fs.readFileSync(
      path.join(__dirname, 'fixtures', 'auq-plan-mode-w80x24.txt'),
      'utf8'
    );
    expect(detectActiveChoicePrompt(pane)).toMatchObject({
      question: 'Pick a colour',
      options: [{ label: 'Red' }, { label: 'Blue' }],
      auq: { screen: 'question', layout: 'ask' },
    });
    expect(detectActiveChoicePrompt(pane)?.auq?.unreadable).toBeUndefined();
  });

  it.each([
    ['single', SINGLE],
    ['multi', MULTI],
    ['tabs', MQ2],
    ['review', REVIEW],
    ['quoted box', QUOTED],
    ['next', NEXT],
  ])('%s: the same box as without that line', (_n, pane) => {
    const plan = planning(pane);
    expect(plan).toContain('Planning:');
    expect(detectActiveChoicePrompt(plan)).toEqual(detectActiveChoicePrompt(pane));
  });

  it('is unreadable, not misread, when no title follows', () => {
    const pane = planning(plain(SINGLE)).replace(/^ {2}Ask · .*$/m, '  Something else');
    expect(parseClaudeAuqBox(pane)?.options ?? []).toEqual([]);
  });
});
