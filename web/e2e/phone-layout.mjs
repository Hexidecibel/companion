/** The chat on a phone in a real browser with real layout. Usage: bin/e2e-phone-layout [dir for pictures] [--before <git ref>]. */
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { start, web } from './theme-shots/app.mjs';
import { fixtures, NOW } from './theme-shots/fixtures.mjs';
import { comparePngs } from './theme-shots/png.mjs';
import { freeze } from './theme-shots/page-mock.mjs';

const dir = process.argv[2] ? resolve(process.argv[2]) : null;
if (dir) mkdirSync(dir, { recursive: true });
const before = process.env.PHONE_LAYOUT_BEFORE;
let bad = 0;
const check = (ok, what, got) => {
  console.log(`${ok ? 'ok  ' : 'BAD '} ${what}${ok || got === undefined ? '' : `\n       got ${JSON.stringify(got)}`}`);
  if (!ok) bad++;
};

const LONG_TITLE = 'Move the harbour timetable to the new tide tables and tell every skipper about it';
const msg = (n, type, content, over = {}) => ({ id: `m${n}`, type, content, timestamp: NOW - 60_000 * (30 - n), ...over });
const talk = Array.from({ length: 12 }, (_, i) => msg(i + 1, i % 3 ? 'assistant' : 'user', i % 3 ? `Pier ${i}: the boats are counted, the ropes are dry and the lamp on the north side is lit again.` : `What about pier ${i}?`));
const run = { id: 't1', name: 'Bash', input: { command: 'npm run tides -- --harbour north --week 38' }, status: 'running' };
const review = { sessionId: 'orchard', version: 3, unreviewedFiles: 12, unreviewedTurns: 2, unreviewedAdditions: 74, unreviewedDeletions: 66, totalFiles: 14, totalTurns: 5, riskLevel: 'medium', topRisks: [], lastChangeAt: NOW - 60_000, computedAt: NOW - 1000, live: false, reviewedThrough: NOW - 3_600_000, mode: 'git' };

/** The answers of the fake daemon for one kind of session. */
function session({ state = 'working', codex = false, agents = true, unreviewed = true, title = 'orchard', plan = false, other = {} } = {}) {
  const base = fixtures('chat').replies;
  const last = plan
    ? [msg(20, 'assistant', 'The plan is ready.', { toolCalls: [{ id: 'p1', name: 'ExitPlanMode', input: { plan: '# Tide tables\n\n1. Load\n2. Compare' }, status: 'pending' }] })]
    : state === 'working' ? [msg(28, 'user', 'And the tides?'), msg(29, 'assistant', 'I am loading the tide tables now, one harbour after the other.', { toolCalls: [run] })]
      : state === 'thinking' ? [msg(28, 'user', 'And the tides?')]
        : state === 'waiting' ? [msg(28, 'user', 'And the tides?'), msg(29, 'assistant', 'Both tables are loaded.\n\nShould the old table stay online until the first of the month?')]
          : [];
  const highlights = [...talk, ...last];
  const running = state === 'working' || state === 'thinking';
  const sessions = base.get_server_summary.sessions.map((s) => {
    if (s.id !== 'orchard') return s;
    const { pendingPrompt: _p, waitingSince: _w, attention: _a, model: _m, permissionMode: _pm, ...rest } = s;
    return { ...rest, friendlyName: title, status: running ? 'working' : state === 'idle' ? 'idle' : 'waiting',
      model: codex ? { id: 'gpt-x', label: 'GPT-12.5-Cartographer-Max', effort: 'xhigh', source: 'transcript' } : { id: 'claude-opus', label: 'Opus 5.5', effort: 'high', source: 'transcript' },
      ...(codex ? { agent: 'codex', profileId: 'work', profileLabel: 'Harbour office', auth: { source: 'login' } } : { permissionMode: { mode: 'acceptEdits', source: 'pane' } }) };
  });
  const mine = sessions.find((s) => s.id === 'orchard');
  return {
    get_server_summary: { ...base.get_server_summary, sessions },
    // Without these answers the app takes the daemon for an old one and hides the buttons.
    get_model_options: { agent: codex ? 'codex' : 'claude', models: [{ id: mine.model.id, label: mine.model.label, efforts: ['high', 'xhigh'] }], current: mine.model, canSwitch: true },
    get_permission_mode: { current: mine.permissionMode ?? null, options: [{ mode: 'default' }, { mode: 'acceptEdits' }, { mode: 'plan' }], canSwitch: !codex },
    get_highlights: { highlights, total: highlights.length, hasMore: false, turn: state === 'idle' ? undefined : { startedAt: NOW - 114_000, endedAt: NOW - 1000, tools: 4, files: 2 } },
    get_status: { isRunning: running, isWaitingForInput: state === 'waiting' || plan, lastActivity: NOW, ...(running ? { currentActivity: 'Working...' } : {}) },
    get_tasks: { tasks: [], sessionId: 'orchard' },
    review_summary_list: { summaries: unreviewed ? [review] : [] },
    review_mark_reviewed: { checkpoint: {}, summary: { ...review, unreviewedFiles: 0, unreviewedTurns: 0, unreviewedAdditions: 0, unreviewedDeletions: 0, version: 4 } },
    send_terminal_keys: {},
    subagent_list: agents ? base.subagent_list : { ...base.subagent_list, agents: [], running: 0, total: 0 },
    ...other,
  };
}

const app = await start();
const old = before ? await start({ root: before }) : null;

async function chat(where, size, opts, open = {}) {
  const page = await where.open({ size: String(size), screen: 'list', extra: session(opts), ...open });
  await page.locator('.mobile-session-item, .sidebar [class*="session"]', { hasText: opts?.title ?? 'orchard' }).last().click();
  await page.locator('.session-header').waitFor();
  await page.locator('.msg-bubble').last().waitFor();
  if (opts?.agents !== false && size <= 768 && where === app) await page.getByText(/^Agents \d/).waitFor();
  await page.waitForTimeout(500);
  await settled(page);
  return page;
}
/** No animation is still moving anything. */
const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));
/**
 * The browser has drawn twice. Told by an observer: the fixed clock of these pages makes
 * requestAnimationFrame a timer that says nothing about drawing.
 */
const painted = (page) => page.evaluate(async () => {
  for (let i = 0; i < 2; i++) await new Promise((done) => { const ro = new ResizeObserver(() => { ro.disconnect(); setTimeout(done); }); ro.observe(document.body); });
});
const shot = async (page, name) => { if (dir) await page.screenshot({ path: join(dir, `${name}.png`) }); };
const enlarge = (page, scale) => page.evaluate((k) => {
  const all = [...document.querySelectorAll('.session-header *, .phone-row *, .header-overflow-menu, .header-overflow-menu *')].filter((e) => !e.dataset.big);
  const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
  all.forEach((e, i) => { e.dataset.big = '1'; e.style.fontSize = `${sizes[i] * k}px`; });
}, scale);

/** What sticks out, is cut off or is too small to hit. */
const faults = (page) => page.evaluate(() => {
  const out = [];
  const seen = (e) => { const s = getComputedStyle(e); return e.getClientRects().length > 0 && s.visibility !== 'hidden'; };
  for (const sel of ['.session-header', '.phone-row']) {
    const bar = document.querySelector(sel);
    if (bar.scrollWidth > bar.clientWidth) out.push(`${sel} scrolls sideways: ${bar.scrollWidth} > ${bar.clientWidth}`);
    const boxes = [];
    for (const b of bar.querySelectorAll('button')) {
      if (!seen(b)) continue;
      const r = b.getBoundingClientRect();
      const name = b.textContent.slice(0, 20);
      if (r.left < 0 || r.right > innerWidth + 0.5) out.push(`${name} leaves the screen: ${r.left} to ${r.right}`);
      if (r.height < 43.9) out.push(`${name} is ${r.height} px high`);
      if (r.width < 35.9) out.push(`${name} is ${r.width} px wide`);
      for (const [n, o] of boxes) if (r.left < o.right - 0.5 && o.left < r.right - 0.5 && r.top < o.bottom - 0.5 && o.top < r.bottom - 0.5) out.push(`${name} is on top of ${n}`);
      boxes.push([name, r]);
    }
  }
  // Short texts of the row are never cut.
  for (const b of document.querySelectorAll('.phone-row > button')) {
    if (seen(b) && b.scrollWidth > b.clientWidth + 1) out.push(`cut: ${b.textContent}`);
  }
  if (document.querySelector('.phone-row-model button') && document.querySelector('.phone-row-model button').getBoundingClientRect().width < 44) out.push('model chip too narrow');
  if (document.documentElement.scrollWidth > innerWidth) out.push('page scrolls sideways');
  return out;
});
const box = (page, sel) => page.locator(sel).first().evaluate((el) => { const { top, bottom, left, right, height } = el.getBoundingClientRect(); return { top, bottom, left, right, height }; });
const tap = (page, sel) => page.locator(sel).first().tap();
const typing = (page) => page.evaluate(() => document.activeElement?.matches('.input-bar-textarea') ?? false);
const rowShown = (page) => page.locator('.phone-row').isVisible();
const menuFits = (page) => page.locator('.header-overflow-menu').evaluate((el) => {
  const r = el.getBoundingClientRect();
  const row = document.querySelector('.session-header-tools-btn').getBoundingClientRect();
  return { inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= row.top, wide: el.scrollWidth <= el.clientWidth, r: [r.left, r.top, r.right, r.bottom, row.top] };
});
/** Distance of the end of the last message to the end of the list. */
const lastGap = (page) => page.evaluate(() => {
  const list = document.querySelector('.msg-list-scroll');
  return Math.round(list.getBoundingClientRect().bottom - [...list.querySelectorAll('.msg-bubble')].pop().getBoundingClientRect().bottom);
});

try {
  // --- Widths, states, text sizes ---
  const cases = [320, 360, 390, 430].flatMap((w) => [
    [w, 'claude-working', {}], [w, 'codex-thinking', { state: 'thinking', codex: true, title: LONG_TITLE }],
    [w, 'claude-waiting', { state: 'waiting', title: LONG_TITLE }], [w, 'idle', { state: 'idle', agents: false, unreviewed: false }],
  ]);
  const heights = new Set();
  const tasks = cases.map(([w, name, opts]) => async () => {
      const page = await chat(app, w, opts);
      heights.add((await box(page, '.session-header')).height);
      const f = await faults(page);
      check(f.length === 0, `${w} px, ${name}: fits, every button 44 px high`, f);
      check((await box(page, '.phone-row')).height < 60, `${w} px, ${name}: one line of buttons`, await box(page, '.phone-row'));
      check(await page.locator('.rv-strip, .rv-strip-rail, .session-subbar-mobile, .dispatch-mobile-bar').count() === 0, `${w} px, ${name}: no other bars`);
      const line = await page.locator('.phone-title-btn').innerText();
      if (name === 'codex-thinking') check(/Thinking/.test(line) && await page.locator('.phone-title-activity').evaluate((e) => e.scrollWidth <= e.clientWidth), `${w} px: "Thinking" is not cut`, line);
      if (name === 'claude-waiting') check(/Waiting on you/.test(line), `${w} px: says it waits`, line);
      if (name === 'idle') check(!/Thinking|Running/.test(line), `${w} px: idle`, line);
      await shot(page, `${name}-${w}`);
      await page.locator('.session-header-tools-btn').click();
      await settled(page);
      let m = await menuFits(page);
      check(m.inside && m.wide, `${w} px, ${name}: Tools opens upwards, on screen`, m);
      if (w === 390) await shot(page, `${name}-tools`);
      await page.keyboard.press('Escape');
      for (const scale of [1.3, 1.6]) {
        await page.evaluate(() => document.querySelectorAll('[data-big]').forEach((e) => { delete e.dataset.big; e.style.fontSize = ''; }));
        await enlarge(page, scale);
        await page.waitForTimeout(100);
        const g = await faults(page);
        check(g.length === 0, `${w} px, ${name}, text x${scale}: fits`, g);
        if (scale === 1.3) await shot(page, `${name}-${w}-large-text`);
      }
      await page.locator('.session-header-tools-btn').click();
      await enlarge(page, 1.6);
      await page.evaluate(() => window.dispatchEvent(new Event('resize')));
      await settled(page);
      m = await menuFits(page);
      check(m.inside && m.wide, `${w} px, ${name}, text x1.6: Tools on screen`, m);
      check(page.errors.length === 0, `${w} px, ${name}: no page errors`, page.errors);
      await page.context().close();
  });

  // --- Buttons ---
  tasks.push(async () => {
  const page = await chat(app, 390, { title: LONG_TITLE });
  await tap(page, '.phone-title-btn');
  check((await page.locator('.phone-details').innerText()).includes(LONG_TITLE), 'a tap on the title shows all of it');
  await shot(page, 'details');
  await page.touchscreen.tap(200, 500);
  check(await page.locator('.phone-details').count() === 0, 'a tap elsewhere closes it');
  const places = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.phone-row > *')].map((b) => [b.textContent.replace(/\d+/, ''), Math.round(b.getBoundingClientRect().left)])));
  const was = await places();
  await tap(page, '.phone-row-stop');
  await page.evaluate((s) => { Object.assign(window.__replies, s); }, session({ state: 'waiting', title: LONG_TITLE }));
  await page.locator('.phone-row-stop-off').waitFor({ state: 'attached', timeout: 45000 });
  const now = await places();
  check(JSON.stringify(was) === JSON.stringify(now), 'Stop goes: the other buttons stay where they are', { was, now });
  await page.getByText(/^Agents \d/).tap();
  await page.locator('.dispatch-mobile-overlay').waitFor();
  await shot(page, 'agents');
  await page.locator('.dispatch-back-btn').tap();
  await tap(page, '.phone-row-model button');
  await page.locator('.model-sheet').waitFor();
  await page.waitForTimeout(300);
  await page.locator('.model-sheet .modal-close, .modal-close').first().tap();
  await page.locator('.model-sheet').waitFor({ state: 'detached' });
  check(await page.locator('.phone-row-model button').isVisible(), 'the model button is still there after its sheet');
  await tap(page, '.session-header-tools-btn');
  await page.getByRole('menuitem', { name: /Permissions/ }).tap();
  await page.locator('.model-sheet').waitFor();
  await page.locator('.modal-close').tap();
  await tap(page, '.session-header-tools-btn');
  await page.getByRole('menuitem', { name: 'Mark reviewed' }).tap();
  const toast = await box(page, '.rv-toast');
  check(toast.bottom <= (await box(page, '.phone-row')).top, 'the Undo message is not on the buttons', toast);
  check(await page.locator('.session-header-tools-btn .rv-header-badge').count() === 0, 'marked reviewed: no count left');
  check(!(await typing(page)), 'no button opened the keyboard');

  // --- Terminal ---
  await page.locator('.phone-row').getByText('Terminal').tap();
  await page.locator('.terminal-output').first().waitFor();
  await shot(page, 'terminal');
  await page.locator('.input-bar-textarea').tap();
  await page.setViewportSize({ width: 390, height: 500 });
  await page.waitForTimeout(500);
  check(await rowShown(page) && await typing(page), 'terminal, keyboard open: the row stays');
  check(await page.locator('.input-bar-esc-btn').isVisible(), 'terminal keys are there');
  await shot(page, 'terminal-keyboard');
  await page.locator('.phone-row').getByText('Terminal').tap();
  await page.locator('.msg-bubble').last().waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  check(page.errors.length === 0, 'no page errors', page.errors);
  await page.context().close();

  });

  // --- Keyboard ---
  tasks.push(async () => {
  const page = await chat(app, 390, {});
  const gap = await lastGap(page);
  // Every painted frame while the row goes: the last message stays right above the message box.
  await page.evaluate(() => {
    window.__gaps = new Set();
    const list = document.querySelector('.msg-list-scroll');
    // Called right before the browser paints a new size, after the app's own observer.
    new ResizeObserver(() => window.__gaps.add(Math.round(list.getBoundingClientRect().bottom - [...list.querySelectorAll('.msg-bubble')].pop().getBoundingClientRect().bottom))).observe(list);
  });
  await page.locator('.input-bar-textarea').tap();
  check(await typing(page) && await rowShown(page), 'focus alone (a hardware keyboard): the row stays');
  const keyboard = async (height, width = 390) => {
    // Until the browser has told the page: on a busy machine that can take longer than any fixed time.
    await page.evaluate(() => { window.__told = new Promise((done) => window.visualViewport.addEventListener('resize', done, { once: true })); });
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.__told);
    await painted(page);
    await page.waitForTimeout(250);
  };
  await keyboard(500);
  check(!(await rowShown(page)) && await typing(page), 'keyboard open: the row is gone, the message box has the focus');
  check(await lastGap(page) === gap, 'keyboard open: the last message is where it was', [await lastGap(page), gap]);
  await shot(page, 'keyboard-open');
  await page.locator('.input-bar-textarea').fill('Two\nlines');
  await painted(page);
  check(await lastGap(page) === gap, 'a taller message box pushes the chat up', [await lastGap(page), gap]);
  // A scroll event in the very frame in which the list gets smaller comes before the app hears of the new size.
  await page.locator('.input-bar-textarea').fill('');
  await painted(page);
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    document.querySelector('.msg-list-scroll').scrollTop -= 1;
    document.querySelector('.input-bar').style.paddingTop = '80px';
  });
  await painted(page);
  check(Math.abs(await lastGap(page) - gap) <= 1, 'scrolling while the list gets smaller: it still follows', [await lastGap(page), gap]);
  await page.evaluate(() => { document.querySelector('.input-bar').style.paddingTop = ''; });
  await painted(page);
  await keyboard(844);
  check(await rowShown(page) && await typing(page), 'keyboard closed with the focus still in the box: the row is back');
  check(await lastGap(page) === gap, 'keyboard closed: the last message is where it was', [await lastGap(page), gap]);
  await shot(page, 'keyboard-closed-focused');
  await keyboard(500);
  check(!(await rowShown(page)), 'opened again: gone again');
  await keyboard(844);
  const gaps = await page.evaluate(() => [...window.__gaps]);
  check(gaps.every((g) => Math.abs(g - gap) <= 1), 'no frame in which the chat jumped', gaps);
  await page.evaluate(() => document.activeElement.blur());
  await keyboard(480);
  await page.waitForTimeout(500);
  check(await rowShown(page), 'split screen: the row stays');
  await page.locator('.input-bar-textarea').tap();
  check(await rowShown(page), 'split screen with the focus in the box: the row stays');
  await keyboard(300);
  check(!(await rowShown(page)), 'split screen, keyboard open: gone');
  await keyboard(480);
  await keyboard(390, 700);
  check(await rowShown(page), 'turned: the row is there');
  await keyboard(844);
  // Further up in the chat the top line stays.
  await page.evaluate(() => { document.activeElement.blur(); document.querySelector('.msg-list-scroll').scrollTop = 40; });
  await page.waitForTimeout(600);
  const top = () => page.evaluate(() => Math.round(document.querySelector('#msg-m3').getBoundingClientRect().top));
  const t0 = await top();
  await page.locator('.input-bar-textarea').tap();
  await keyboard(500);
  check(await top() === t0, 'reading further up: nothing moves', [t0, await top()]);
  check(await page.locator('.scroll-to-bottom-btn').isVisible(), 'the round button is there');
  check(page.errors.length === 0, 'no page errors', page.errors);
  await page.context().close();

  });

  // Safari: only the visual viewport shrinks, the page keeps its size.
  tasks.push(async () => {
  const page = await chat(app, 390, {}, { init: () => { const vv = window.visualViewport; let h = null; const get = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height').get; Object.defineProperty(vv, 'height', { get: () => h ?? get.call(vv) }); window.__keyboard = (v) => { h = v; vv.dispatchEvent(new Event('resize')); }; } });
  await page.locator('.input-bar-textarea').tap();
  await page.evaluate(() => window.__keyboard(480));
  await page.waitForTimeout(300);
  check(!(await rowShown(page)) && (await box(page, '.input-bar')).bottom <= 481, 'Safari: the row is gone, the message box is above the keyboard', await box(page, '.input-bar'));
  await page.evaluate(() => window.__keyboard(null));
  await page.waitForTimeout(300);
  check(await rowShown(page), 'Safari: back');
  await page.context().close();

  });

  // --- A plan, a feedback question, the copy button ---
  tasks.push(async () => {
  const page = await chat(app, 360, { state: 'waiting', plan: true, other: { get_status: { isRunning: false, isWaitingForInput: true, lastActivity: NOW, feedbackPrompt: { question: 'How is the assistant doing this session?', options: [{ key: '1', label: 'Bad' }, { key: '2', label: 'Fine' }, { key: '3', label: 'Good' }, { key: '0', label: 'Dismiss' }] } } } });
  check(await page.locator('.phone-row .header-overflow-dot').isVisible(), 'a plan waits: a dot on Tools');
  check(await page.locator('.phone-notices .feedback-prompt-btn').count() === 4 && (await box(page, '.phone-notices')).right <= 360, 'the feedback question has its own bar');
  await tap(page, '.session-header-tools-btn');
  await shot(page, 'plan-feedback');
  await page.context().close();
  });
  tasks.push(async () => {
  const first = ['Short.', 'The quick brown fox jumps over the lazy dog and then sleeps on the pier until the evening ferry comes back.', '```sh\nnpm run tides\n```\n\nThen look.', '# A heading that is long enough to reach the corner', '| A | B |\n|---|---|\n| 1 | 2 |', '- a list that starts at once and is long enough to wrap around', '- [ ] a task that starts at once and is long enough to wrap around the corner'];
  const page = await chat(app, 390, { other: { get_highlights: { highlights: first.map((t, i) => msg(i + 1, i === 1 ? 'user' : 'assistant', t)), total: first.length, hasMore: false } } });
  const covered = await page.evaluate(() => [...document.querySelectorAll('.msg-bubble')].flatMap((b) => {
    const c = b.querySelector('.msg-copy-btn').getBoundingClientRect();
    const out = [];
    const walk = document.createTreeWalker(b.querySelector('.msg-markdown, .msg-content'), NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const r = document.createRange();
      r.selectNodeContents(walk.currentNode);
      for (const t of r.getClientRects()) if (t.width && t.right > c.left && t.left < c.right && t.top < c.bottom - 3 && t.bottom > c.top) out.push(walk.currentNode.data.slice(0, 20));
    }
    return out;
  }));
  check(covered.length === 0, 'the copy button covers no text', covered);
  check((await box(page, '#msg-m1 .msg-markdown')).height < 30, 'a short message stays on one line', await box(page, '#msg-m1 .msg-markdown'));
  check(await page.locator('.msg-bubble-assistant').first().evaluate((b) => parseFloat(getComputedStyle(b.querySelector('.msg-markdown')).paddingLeft)) === 0, 'bubbles have their padding once');
  await shot(page, 'copy-button');
  await page.context().close();

  });

  // --- Themes: text in the bars ---
  const specs = [null, ...['styled', 'showpieces'].flatMap((f) => JSON.parse(readFileSync(join(web, `src/themes/presets/${f}.json`), 'utf8')))];
  const contrast = (page) => page.evaluate(() => {
    const rgb = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
    const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    /** What is painted below, mixed over the darkest and the brightest a moving background gets. */
    const ground = (el, base) => {
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        const flat = s.backgroundImage !== 'none' ? s.backgroundImage.match(/(rgba?|color|oklch|oklab)\([^()]*\)|#[0-9a-f]+/g)?.[0] : null;
        const c = rgb(flat ?? s.backgroundColor);
        if (c[3] === 0) continue;
        layers.push(c);
        if (c[3] > 250) break;
      }
      return layers.reverse().reduce((under, c) => under.map((u, i) => u + (c[i] - u) * (c[3] / 255)), base);
    };
    const scene = !!document.documentElement.dataset.themeScene;
    return Object.fromEntries(['.phone-title-name', '.phone-title-activity', '.phone-title-elapsed', '.phone-title-labels .session-agent-label', '.phone-row-stop', '.phone-row .session-header-btn', '.phone-row-model .session-model-chip', '.mobile-back-btn'].flatMap((s) => {
      const el = document.querySelector(s);
      if (!el) return [];
      const text = lum(rgb(getComputedStyle(el).color));
      const worst = Math.min(...(scene ? [[0, 0, 0], [219, 219, 219]] : [rgb(getComputedStyle(document.documentElement).getPropertyValue('--bg-primary'))]).map((b) => { const g = lum(ground(el, b)); return (Math.max(text, g) + 0.05) / (Math.min(text, g) + 0.05); }));
      return [[s, Number(worst.toFixed(2))]];
    }));
  });
  tasks.push(...specs.map((spec) => async () => {
    const page = await chat(app, 390, { codex: true, title: LONG_TITLE }, { spec });
    const c = await contrast(page);
    // Red on red in the classic themes is as it always was (Cancel).
    const low = Object.entries(c).filter(([s, v]) => v < (!spec && s === '.phone-row-stop' ? 3 : 4.5));
    check(low.length === 0, `theme ${spec?.id ?? 'midnight'}: text in both bars is readable (${Math.min(...Object.values(c))}:1)`, low);
    await shot(page, `theme-${spec?.id ?? 'midnight'}`);
    await page.context().close();
  }));

  // --- Compared with an earlier version ---
  if (old) {
    tasks.push(async () => {
    const listHeight = async (page) => Math.round((await box(page, '.msg-list-scroll')).height);
    const [a, b] = await Promise.all([old, app].map((where) => chat(where, 390, { codex: true })));
    await Promise.all([shot(a, 'before-390'), shot(b, 'after-390')]);
    const closed = [await listHeight(a), await listHeight(b)];
    for (const p of [a, b]) { await p.locator('.input-bar-textarea').tap(); await p.setViewportSize({ width: 390, height: 500 }); await p.waitForTimeout(400); }
    await Promise.all([shot(a, 'before-390-keyboard'), shot(b, 'after-390-keyboard')]);
    const typed = [await listHeight(a), await listHeight(b)];
    console.log(`     chat height at 390x844: ${closed[0]} -> ${closed[1]} px; with a keyboard of 344 px: ${typed[0]} -> ${typed[1]} px`);
    check(closed[1] > closed[0] && typed[1] > typed[0], 'more room for the chat', { closed, typed });
    await a.context().close();
    await b.context().close();
    });
    for (const size of [820, 1024, 1280]) for (const opts of [{}, { state: 'waiting', codex: true }]) {
      tasks.push(async () => {
        // Without animations. The moving light and the orb are still rounded differently now and then, also between
        // two runs of one version (up to 5 of 255 levels in a few dozen pixels); bin/theme-shots --ref compares exactly.
        const pics = await Promise.all([old, app].map(async (where) => {
          const p = await chat(where, size, opts);
          await p.locator('.agents-nav__badge').first().waitFor();
          await p.mouse.move(0, 0);
          await p.evaluate(() => document.activeElement?.blur());
          await p.waitForTimeout(300);
          await p.evaluate(freeze);
          await p.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
          await painted(p);
          const pic = await p.screenshot(dir ? { path: join(dir, `${where === old ? 'before' : 'after'}-${size}-${opts.state ?? 'working'}.png`) } : {});
          await p.context().close();
          return pic;
        }));
        const { changed, maxDelta, box: where } = comparePngs(...pics);
        check(maxDelta <= 5 && changed <= 300, `${size} px, ${opts.state ?? 'working'}: the same picture as before (${changed} pixels differ, by ${maxDelta} of 255 at most)`, where);
      });
    }
  }

  // The long ones first, five at a time.
  const queue = [...tasks.slice(cases.length), ...tasks.slice(0, cases.length)];
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let t = queue.shift(); t; t = queue.shift()) await t().catch(async (e) => {
      check(false, 'a step broke off', String(e.stack).slice(0, 900));
      if (dir) for (const [i, c] of app.browser.contexts().entries()) await c.pages()[0]?.screenshot({ path: join(dir, `broken-${i}.png`) }).catch(() => {});
    });
  }));
  check(heights.size === 1, 'the header is equally high in every state', [...heights]);
} finally {
  await app.stop();
  await old?.stop();
}
console.log(bad ? `\n${bad} checks failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
