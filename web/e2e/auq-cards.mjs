/** Question cards in a real browser with real layout: the answered card, the row with Next / Skip. Usage: bin/e2e-auq-cards [dir for pictures]. */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SHOWPIECES, start } from './theme-shots/app.mjs';
import { NOW } from './theme-shots/fixtures.mjs';

const dir = process.argv[2] ? resolve(process.argv[2]) : null;
if (dir) mkdirSync(dir, { recursive: true });
let bad = 0;
const check = (ok, what, got) => {
  console.log(`${ok ? 'ok  ' : 'BAD '} ${what}${ok || got === undefined ? '' : `\n       got ${JSON.stringify(got)}`}`);
  if (!ok) bad++;
};

const END = '. You can now continue with these answers in mind.';
const READ = '. Read the answers carefully \u2014 they may request clarification, changes, or that you not proceed \u2014 and follow what they actually say.';
const q = (header, question, labels, multiSelect = false) => ({ header, question, multiSelect, options: labels.map((label) => ({ label, description: `About ${label.toLowerCase()}: what you get, and what it costs.` })) });
const msg = (n, type, content, over = {}) => ({ id: `m${n}`, type, content, timestamp: NOW - 60_000 * (30 - n), ...over });
const call = (n, questions, output, over = {}) => msg(n, 'assistant', questions[0].question, { toolCalls: [{ id: `t${n}`, name: 'AskUserQuestion', input: { questions }, output, status: 'completed', ...over }] });

const place = q('Place', 'Where should the trip go?', ['Coast', 'Mountains', 'A city, by train']);
const pack = q('Packing', 'What should be on the packing list?', ['Rain coats, boots', 'Camera', 'Books', 'Board games', 'Snacks', 'First aid kit', 'Maps', 'Towels'], true);
const food = q('Food', 'Who cooks?', ['We do', 'A restaurant']);
const no = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
const chat = [
  msg(1, 'user', 'Plan the trip, and ask me what you need to know.'),
  call(2, [place, pack], `Your questions have been answered: "${place.question}"="A city, by train", "${pack.question}"="Rain coats, boots, Snacks"${END}`),
  call(3, [food], `The user answered: "${food.question}"="We cook on Friday, a restaurant on Saturday"${READ}`),
  call(4, [q('Never', 'Was this ever asked?', ['No'])], '<tool_use_error>InputValidationError: not valid</tool_use_error>', { status: 'error', isError: true }),
  call(5, [q('Budget', 'What is the most it may cost?', ['200', '500'])], `${no} To tell you how to proceed, the user said:\nFirst show me the train times.`, { status: 'error', isError: true }),
  msg(6, 'assistant', 'Here are the train times. The early one is direct.'),
];
const live = (question, state) => msg(7, 'assistant', question.question, {
  id: `live-choice-demo-${state.questionIndex}`, isWaitingForChoice: true, liveSourced: true, multiSelect: question.multiSelect,
  questions: [{ ...question, live: { signature: `sig-${state.questionIndex}`, screen: 'question', questionCount: 3, submitRow: 'Next', allowOther: true,
    tabs: ['Place', 'Packing', 'Food'].map((label, i) => ({ label, answered: i < state.questionIndex })), ...state } }],
});
const asking = live(pack, { questionIndex: 1 });
const reply = (highlights) => ({ highlights, total: highlights.length, hasMore: false });

const app = await start();
const box = (page, sel) => page.locator(sel).evaluate((el) => { const { top, bottom, left, right } = el.getBoundingClientRect(); return { top, bottom, left, right }; });
/** The row is inside the conversation and its buttons take the tap. */
const inReach = (page) => page.evaluate(() => {
  const list = document.querySelector('.msg-list-scroll').getBoundingClientRect();
  const bar = document.querySelector('.input-bar-textarea').getBoundingClientRect();
  return [...document.querySelectorAll('.live-auq-actions button')].map((b) => {
    const r = b.getBoundingClientRect();
    return r.height >= 40 && r.top >= list.top && r.bottom <= list.bottom && r.bottom <= bar.top && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
});
const allTrue = (a) => a.length > 0 && a.every(Boolean);
const scrollTo = async (page, fn) => { await page.evaluate(fn); await page.waitForTimeout(400); };

try {
  for (const size of ['390', '1280']) {
    const phone = size === '390';
    console.log(`\n== ${size} px`);
    const shot = async (page, name) => { if (dir) await page.screenshot({ path: join(dir, `${name}-${size}.png`) }); };

    let page = await app.open({ size, screen: 'chat', extra: { get_highlights: reply(chat) } });
    await page.locator('#msg-m6').waitFor();
    await page.waitForTimeout(1200);
    check(await page.getByTestId('answered-question').count() === 3, 'three answered cards, tools hidden', await page.getByTestId('answered-question').count());
    check(await page.getByText('Was this ever asked?').count() === 0, 'an invalid question is not shown');
    check(await page.getByText(place.question).count() === 1, 'the question is there once');
    check(JSON.stringify(await page.locator('.chosen .answered-auq-label').allTextContents()) === JSON.stringify(['A city, by train', 'Rain coats, boots', 'Snacks']), 'the chosen options, commas and all', await page.locator('.chosen .answered-auq-label').allTextContents());
    const wide = await page.locator('.answered-auq').evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
    check(wide, 'cards fit the width');
    await scrollTo(page, () => { document.querySelector('.msg-list-scroll').scrollTop = 0; });
    await shot(page, 'answered');
    const more = page.locator('.answered-auq-more').first();
    await more.click();
    check(await page.locator('#msg-m2 .answered-auq-option').count() === 11, 'other options open', await page.locator('#msg-m2 .answered-auq-option').count());
    await shot(page, 'answered-open');
    check(page.errors.length === 0, 'no page errors', page.errors);
    await page.context().close();

    page = await app.open({ size, screen: 'chat', extra: { get_highlights: reply([...chat, asking]), send_choice: { outcome: 'navigated' } } });
    await page.getByTestId('live-auq-card').waitFor();
    await page.waitForTimeout(1500);
    check(allTrue(await inReach(page)), 'at the end: Skip in reach', await inReach(page));
    check(await page.locator('.msg-list-scroll').getByText(pack.question).count() === 2, 'the question is in the live card once, and in the old answer');
    // The top of the card at the top of the conversation, the end below the fold.
    await scrollTo(page, () => document.querySelector('.live-auq-card').scrollIntoView({ block: 'start', behavior: 'instant' }));
    const cardEnd = (await box(page, '.live-auq-card')).bottom;
    const listEnd = (await box(page, '.msg-list-scroll')).bottom;
    if (phone) check(cardEnd > listEnd + 60, 'the card ends below the fold', { cardEnd, listEnd });
    check(allTrue(await inReach(page)), 'top of the card: Skip in reach', await inReach(page));
    const under = await page.evaluate(() => document.querySelector('.msg-list-scroll').getBoundingClientRect().bottom - document.querySelector('.live-auq-actions').getBoundingClientRect().bottom);
    if (phone) check(Math.abs(under) <= 1, 'nothing shows below the row', under);
    await shot(page, 'sticky-skip');
    await page.getByRole('checkbox', { name: /Camera/ }).click();
    check(await page.getByRole('button', { name: 'Next', exact: true }).isEnabled() && await page.getByRole('button', { name: 'Skip' }).count() === 0, 'something checked: Next');
    check(allTrue(await inReach(page)), 'Next in reach', await inReach(page));
    await shot(page, 'sticky-next');
    if (phone) {
      // Room taken by the keyboard, with the free text focused.
      const { width, height } = page.viewportSize();
      await page.setViewportSize({ width, height: height - 320 });
      await page.locator('.live-auq-other-input').focus();
      await page.locator('.live-auq-other-input').evaluate((el) => el.scrollIntoView({ block: 'nearest', behavior: 'instant' }));
      await page.waitForTimeout(500);
      const input = await box(page, '.live-auq-other-input');
      const row = await box(page, '.live-auq-actions');
      check(allTrue(await inReach(page)) && input.bottom <= row.top + 1, 'keyboard open: Next in reach, the text field not behind it', { input, row });
      await shot(page, 'sticky-keyboard');
      await page.setViewportSize({ width, height });
    }
    // Scrolled away: the round button is not on top of the row.
    await scrollTo(page, () => document.querySelector('.live-auq-card').scrollIntoView({ block: 'start', behavior: 'instant' }));
    const round = await page.locator('.scroll-to-bottom-btn').count() ? await box(page, '.scroll-to-bottom-btn') : null;
    check(!round || round.bottom <= (await box(page, '.live-auq-actions')).top + 1, 'scroll button above the row', round);

    // Answered: the card is replaced in one step.
    await page.evaluate(() => {
      window.__gap = 0;
      window.__fade = false;
      new MutationObserver(() => {
        const cards = document.querySelectorAll('.live-auq-card, #msg-m8 .answered-auq').length;
        if (cards !== 1) window.__gap++;
        const row = document.querySelector('#msg-m8 .msg-row');
        if (row && getComputedStyle(row).animationName !== 'none') window.__fade = true;
      }).observe(document.querySelector('.msg-list-scroll'), { childList: true, subtree: true });
    });
    const done = call(8, [place, pack, food], `Your questions have been answered: "${place.question}"="Coast", "${pack.question}"="Camera", "${food.question}"="We do"${END}`);
    await page.evaluate((h) => { window.__replies.get_highlights = h; }, reply([...chat, done]));
    await page.locator('#msg-m8 .answered-auq').waitFor({ timeout: 45000 }).catch(async () => console.log(await page.evaluate(() => ({ ids: [...document.querySelectorAll('.msg-list-scroll > [id]')].map((e) => e.id), last: document.querySelector('.msg-list-scroll')?.lastElementChild?.outerHTML.slice(0, 600) })), page.errors));
    await page.waitForTimeout(300);
    const swap = await page.evaluate(() => ({ gap: window.__gap, fade: window.__fade, live: document.querySelectorAll('.live-auq-card').length }));
    check(swap.gap === 0 && !swap.fade && swap.live === 0, 'live card to answered card: no gap, no fade, never both', swap);
    await shot(page, 'after-answer');
    check(page.errors.length === 0, 'no page errors', page.errors);
    await page.context().close();

    // A prompt the daemon could not read: its text, to read only.
    const text = [...Array.from({ length: 40 }, (_, i) => `   row ${i + 1} ${i % 9 ? '' : '--some-long-option=/srv/demo/a/very/long/path/that/does/not/fit '.repeat(2)}`), ' Do you want to proceed?', ' \u276f 1. Yes', '   4. No', ' \u2191 32 more lines'].join('\n');
    for (const source of ['approval', 'question']) {
      const unread = msg(7, 'assistant', 'Claude Code is waiting', { id: 'live-choice-u', isWaitingForChoice: true, liveSourced: true, questions: [{ question: 'Claude Code is waiting', header: '', options: [], multiSelect: false, autoConfirm: { signature: 'u', openTerminal: true, source, visibleText: text, topMayBeMissing: source === 'approval' } }] });
      page = await app.open({ size, screen: 'chat', extra: { get_highlights: reply([...chat, unread]) } });
      await page.getByTestId('screen-text').waitFor();
      await page.waitForTimeout(1200);
      const s = await page.getByTestId('screen-text').evaluate((el) => ({ end: el.scrollHeight - el.scrollTop - el.clientHeight, tall: el.clientHeight, more: el.scrollHeight > el.clientHeight, wide: el.scrollWidth <= el.clientWidth, right: el.getBoundingClientRect().right <= innerWidth, mono: getComputedStyle(el).fontFamily }));
      check(s.end <= 1 && s.tall <= 240 && s.more && s.wide && s.right && /mono/i.test(s.mono), `unreadable ${source}: text at its end, limited height, wrapped, monospaced`, s);
      check(await page.locator('.auto-confirm button, .auto-confirm [role=button]').count() === 0, 'nothing to press in it');
      check(await page.getByText('The top may be cut off').count() === (source === 'approval' ? 1 : 0), 'note about the top only when told');
      await shot(page, `unreadable-${source}`);
      check(page.errors.length === 0, 'no page errors', page.errors);
      await page.context().close();
    }
  }

  // Themes with a moving background: nothing shows through the row or the card.
  for (const spec of SHOWPIECES.slice(0, 2).map((s) => s.spec ?? s)) {
    const page = await app.open({ size: '390', screen: 'chat', spec, extra: { get_highlights: reply([...chat, asking]) } });
    await page.getByTestId('live-auq-card').waitFor();
    await page.waitForTimeout(1200);
    const alpha = await page.evaluate(() => ['.live-auq-actions', '.answered-auq'].map((s) => { const c = getComputedStyle(document.querySelector(s)).backgroundColor; return !/rgba|\//.test(c); }));
    check(alpha.every(Boolean), `theme ${spec.id}: solid`, alpha);
    if (dir) await page.screenshot({ path: join(dir, `theme-${spec.id}.png`) });
    await page.context().close();
  }
} finally {
  await app.stop();
}
console.log(bad ? `\n${bad} checks failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
