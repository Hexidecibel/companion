/** Active and Others in a real browser with real layout. Usage: bin/e2e-session-overview [dir for pictures]. */
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { start, web } from './theme-shots/app.mjs';
import { NOW } from './theme-shots/fixtures.mjs';

const dir = process.argv[2] ? resolve(process.argv[2]) : null;
if (dir) mkdirSync(dir, { recursive: true });
let bad = 0;
const check = (ok, what, got) => {
  console.log(`${ok ? 'ok  ' : 'BAD '} ${what}${ok || got === undefined ? '' : `\n       got ${JSON.stringify(got)}`}`);
  if (!ok) bad++;
};
const same = (a, b, what) => check(JSON.stringify(a) === JSON.stringify(b), what, a);

const MIN = 60_000;
const HOUR = 60 * MIN;
const S = (id, ago, over = {}) => ({
  id, name: id, friendlyName: id, projectPath: `/home/demo/src/acme-worktrees/${id}`, status: 'idle', lastActivity: NOW - ago,
  tmuxSessionName: id, lastMessage: 'Finished, nothing left to do.', ...over,
});
const PROMPT = { kind: 'choice', header: 'Storage', question: 'Which storage should the price list use?', signature: 'sig-1', options: [{ label: 'SQLite' }, { label: 'Postgres' }] };
const BUSY = [
  S('acme-site', 5000, { status: 'working', currentActivity: 'Editing src/pages/prices.tsx', subagentRunning: 2, subagentTotal: 2 }),
  S('acme-api', 4 * MIN, { status: 'waiting', attention: 'needs_you', waitingSince: NOW - 4 * MIN, pendingPrompt: PROMPT }),
  S('acme-docs', 50 * MIN, { status: 'waiting', attention: 'done', lastMessage: 'The install guide is rewritten. All links work.' }),
];
const ACTIVE = BUSY.map((s) => s.id);
const REST = [
  ...['billing', 'search', 'mobile', 'emails', 'admin', 'import', 'charts', 'login', 'a-very-long-branch-name-that-does-not-fit-on-one-line-of-a-phone']
    .map((n, i) => S(`acme-${n}`, (9 + i * 7) * HOUR)),
  S('orchard', 30 * HOUR, { projectPath: '/home/demo/src/orchard' }),
  S('kiln', 50 * HOUR, { projectPath: '/home/demo/src/kiln' }),
  S('lighthouse', 80 * HOUR, { projectPath: '/home/demo/src/lighthouse', inactive: true }),
];
const chat = Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, type: i % 2 ? 'assistant' : 'user', content: `Line ${i} of the talk.`, timestamp: NOW - (20 - i) * MIN }));
const replies = (sessions) => ({
  get_server_summary: { sessions, totalSessions: sessions.length, waitingCount: 2, workingCount: 1 },
  get_highlights: { highlights: chat, total: chat.length, hasMore: false },
  get_status: { isRunning: false, isWaitingForInput: false, lastActivity: NOW },
  get_tasks: { tasks: [] },
  kill_tmux_session: {},
});
const STUDIO = { id: 'studio', name: 'Studio', host: 'demo.invalid', port: 1, token: 'demo', useTls: false, enabled: true };

const app = await start();
async function open(size, { sessions = [...BUSY, ...REST], ...more } = {}) {
  // Not a screen of theme-shots: those start with Others open, this starts as a new device does.
  const page = await app.open({ size: String(size), screen: 'first-visit', ready: false, extra: replies(sessions), ...more });
  await page.locator('.mission-control, .sidebar-session').first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(300);
  return page;
}
const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));
const shot = async (page, name) => {
  if (!dir) return;
  await settled(page);
  await page.screenshot({ path: join(dir, `${name}.png`) });
};
const texts = (page, sel) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => e.textContent));
const tiles = (page, root = '.mobile-dashboard') => texts(page, `${root} .mission-tile__name`);
const quiet = (page, root = '.mobile-dashboard') => texts(page, `${root} .mission-quiet__name`);
const title = (page) => page.locator('.phone-title-name').textContent();
const others = (page, root = '.mobile-dashboard') => page.locator(`${root} .mission-others .mission-fold`);
const swipe = async (page, dx) => {
  const { x, y, width, height } = await page.locator('.session-header').boundingBox();
  await page.evaluate(({ from, to, y }) => {
    const el = document.elementFromPoint(from, y);
    const send = (type, clientX) => {
      const t = new Touch({ identifier: 1, target: el, clientX, clientY: y });
      el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] }));
    };
    send('touchstart', from);
    send('touchend', to);
  }, { from: x + width / 2 - dx / 2, to: x + width / 2 + dx / 2, y: y + height / 2 });
  await page.waitForTimeout(100);
};
/** What leaves the screen, is cut off, or is too small to hit. */
const faults = (page, root) => page.evaluate((root) => {
  const out = [];
  const el = document.querySelector(root);
  if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
  for (const b of el.querySelectorAll('button, [role=button], input')) {
    const r = b.getBoundingClientRect();
    if (!r.width) continue;
    const name = (b.getAttribute('aria-label') || b.textContent).slice(0, 30);
    if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`${name} leaves the screen: ${r.left} to ${r.right}`);
    if (b.tagName === 'BUTTON' && getComputedStyle(b).borderStyle === 'outset') out.push(`${name} has no style`);
    if (r.height < 39.5) out.push(`${name} is ${r.height} px high`);
  }
  for (const t of el.querySelectorAll('.mission-tile__time, .mission-fold__label, .mission-current')) if (t.scrollWidth > t.clientWidth + 1) out.push(`cut: ${t.textContent}`);
  return out;
}, root);
/** Android's text size setting: every text grows, boxes in px do not. */
const enlarge = (page, k) => page.evaluate((k) => {
  const all = [...document.querySelectorAll('.mobile-dashboard *, .session-header *, .mission-sheet *')];
  const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
  all.forEach((e, i) => { e.style.fontSize = `${sizes[i] * k}px`; });
}, k);

const tasks = [];
for (const [w, h] of [[390, 844], [360, 740], [320, 568]]) {
  tasks.push(async () => {
    const page = await open(w);
    same(await tiles(page), ACTIVE, `${w}x${h}: Active are the three in use`);
    same(await quiet(page), [], `${w}: Others is folded`);
    check(/Others \(12\)/.test(await others(page).textContent()), `${w}: twelve others`, await others(page).textContent());
    if (h > 600) {
      const end = await others(page).evaluate((e) => e.getBoundingClientRect().bottom);
      check(end <= h, `${w}x${h}: Active and the Others line fit on the first screen (${Math.round(end)} px)`);
    }
    same(await faults(page, '.mobile-dashboard'), [], `${w}: nothing sticks out or is too small`);
    await shot(page, `overview-${w}`);
    await others(page).tap();
    const list = await quiet(page);
    check(list.length === 12, `${w}: all twelve`, list);
    same(await texts(page, '.mission-group__name'), ['acme'], `${w}: the worktrees are one group, single projects have no header`);
    same(await faults(page, '.mobile-dashboard'), [], `${w}: open: nothing sticks out`);
    if (dir) {
      await page.setViewportSize({ width: w, height: 1300 });
      await shot(page, `overview-${w}-others`);
      await page.setViewportSize({ width: w, height: h });
    }
    for (const k of [1.3, 1.6 / 1.3]) {
      await enlarge(page, k);
      same(await faults(page, '.mobile-dashboard'), [], `${w}: larger text (x${k === 1.3 ? '1.3' : '1.6'}): nothing sticks out`);
      if (k === 1.3) await shot(page, `overview-${w}-large-text`);
    }
    same(page.errors, [], `${w}: no page errors`);
    await page.context().close();
  });
}

// --- Switching ---
tasks.push(async () => {
  const page = await open(390);
  const depth = () => page.evaluate(() => history.length);
  await page.locator('.mission-tile__name', { hasText: 'acme-site' }).tap();
  await page.locator('.session-header').waitFor();
  const before = await depth();
  await page.locator('.session-recent-btn').tap();
  same(await tiles(page, '.mission-sheet'), ACTIVE, 'sheet: the same Active list');
  same(await texts(page, '.mission-sheet [aria-current] .mission-tile__name'), ['acme-site'], 'sheet: the current one is marked');
  same(await faults(page, '.mission-sheet'), [], 'sheet: nothing sticks out');
  check(await page.locator('.mission-sheet .mission-tile__option').count() === 0, 'sheet: no answer buttons');
  await shot(page, 'sheet-390');
  await page.locator('.mission-sheet .mission-tile__name', { hasText: 'acme-docs' }).tap();
  check(await title(page) === 'acme-docs', 'two taps switch', await title(page));
  check(await page.locator('.mission-sheet').count() === 0, 'and the sheet is gone');
  await page.locator('.session-recent-btn').tap();
  await others(page, '.mission-sheet').tap();
  await page.locator('.mission-sheet .mission-search input').fill('orch');
  same(await quiet(page, '.mission-sheet'), ['orchard'], 'sheet: search in Others');
  await shot(page, 'sheet-390-search');
  await page.locator('.mission-sheet .mission-quiet__name').tap();
  check(await title(page) === 'orchard', 'a session from Others opens from the sheet');
  await page.locator('.session-recent-btn').tap();
  await page.goBack();
  check(await page.locator('.mission-sheet').count() === 0 && await title(page) === 'orchard', 'Back closes the sheet, not the chat');

  const steps = [];
  for (const dx of [-140, -140, -140, -140, 140]) { await swipe(page, dx); steps.push(await title(page)); }
  same(steps, ['acme-site', 'acme-api', 'acme-docs', 'acme-site', 'acme-docs'], 'swipe: left the next, right the previous, round at the ends');
  await swipe(page, 40);
  check(await title(page) === 'acme-docs', 'a short swipe does nothing');
  check(await depth() <= before + 1, 'switching adds no history', [before, await depth()]);
  await page.goBack();
  await page.waitForTimeout(200);
  check(await page.locator('.session-header').count() === 0 && await page.locator('.mobile-dashboard').isVisible(), 'Back lands on the overview');
  same(await tiles(page), ACTIVE, 'viewing took nothing out of Active, and moved nothing');
  same(page.errors, [], 'switching: no page errors');
  await page.context().close();
});

// --- Menu, keyboard, scroll spot ---
tasks.push(async () => {
  const page = await open(390);
  const menu = async (name, item) => {
    await page.getByRole('button', { name: `Menu for ${name}`, exact: true }).tap();
    await page.locator('.context-menu').waitFor();
    if (item === 'Pin to Active') await shot(page, 'menu-390');
    await page.locator('.context-menu-item', { hasText: item }).tap();
  };
  await menu('acme-docs', 'Done with this');
  same(await tiles(page), ['acme-site', 'acme-api'], 'Done with this: out of Active');
  await others(page).tap();
  await menu('kiln', 'Pin to Active');
  same(await tiles(page), ['acme-site', 'acme-api', 'kiln'], 'pinned: joins at the end');
  await menu('kiln', 'Move up');
  same(await tiles(page), ['acme-site', 'kiln', 'acme-api'], 'moved up');
  await page.evaluate((s) => { window.__replies.get_server_summary = s; }, replies([...BUSY.slice(0, 2), { ...BUSY[2], lastActivity: NOW + 1000 }, ...REST]).get_server_summary);
  await page.waitForFunction(() => document.querySelectorAll('.mission-tile').length === 4, null, { timeout: 30000 });
  check((await tiles(page)).includes('acme-docs'), 'something new happened: back in Active');

  await page.locator('.mobile-dashboard-content').evaluate((e) => { e.scrollTop = 220; });
  await page.waitForTimeout(100);
  const spot = await page.locator('.mobile-dashboard-content').evaluate((e) => e.scrollTop);
  await page.locator('.mission-quiet__name', { hasText: 'acme-billing' }).tap();
  await page.locator('.session-header').waitFor();
  await page.goBack();
  await page.waitForTimeout(200);
  check(spot > 0 && await page.locator('.mobile-dashboard-content').evaluate((e) => e.scrollTop) === spot, 'the scroll spot is kept', spot);

  await page.locator('.mission-tile').first().focus();
  await page.keyboard.press('ArrowDown');
  check(await page.evaluate(() => document.activeElement.querySelector('.mission-tile__name')?.textContent) === 'kiln', 'arrow key: the next row');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  check(await page.evaluate(() => !!document.activeElement.closest('.context-menu')), 'the menu opens from the keyboard and has the focus');
  await page.keyboard.press('Escape');
  check(await page.evaluate(() => document.activeElement.classList.contains('mission-more')), 'Escape: the focus is back');
  await page.locator('.mission-tile').first().focus();
  await page.keyboard.press('Enter');
  await page.locator('.session-header').waitFor();
  check(await title(page) === 'acme-site', 'Enter opens');
  await page.locator('.session-recent-btn').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check(await title(page) === 'kiln', 'the sheet works from the keyboard', await title(page));
  await page.locator('.session-recent-btn').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  check(await page.locator('.mission-sheet').count() === 0, 'Escape closes the sheet');
  same(page.errors, [], 'menu and keyboard: no page errors');
  await page.context().close();
});

// --- None active, one active, fifteen active, none at all ---
tasks.push(async () => {
  const page = await open(390, { sessions: REST });
  check(await page.getByText('Nothing active right now').isVisible(), 'none active: says so');
  await shot(page, 'none-active-390');
  await page.context().close();
  const one = await open(390, { sessions: [BUSY[0], ...REST] });
  await one.locator('.mission-tile__name').tap();
  await one.locator('.session-header').waitFor();
  await swipe(one, -140);
  check(await title(one) === 'acme-site', 'one active: a swipe does nothing');
  await one.context().close();
  const all = await open(390, { sessions: [...BUSY, ...REST].map((s, i) => ({ ...s, inactive: false, lastActivity: NOW - i * MIN })) });
  check((await tiles(all)).length === 15 && await others(all).count() === 0, 'fifteen active: all there, no Others');
  same(await faults(all, '.mobile-dashboard'), [], 'fifteen active: nothing sticks out');
  await all.context().close();
  const none = await open(390, { sessions: [] });
  check(await none.getByText('No sessions yet.').isVisible() && await none.getByRole('button', { name: 'New session', exact: true }).isVisible(), 'no sessions: a way to start one');
  await none.context().close();
});

// --- A second server that does not answer ---
tasks.push(async () => {
  const page = await open(390, { servers: [STUDIO, { ...STUDIO, id: 'barn', name: 'Barn', host: '127.0.0.1' }, { ...STUDIO, id: 'shed', name: 'Shed', port: 2, enabled: false }] });
  await page.locator('.mission-notice').waitFor({ timeout: 10000 });
  check(/Barn/.test(await page.locator('.mission-notice').textContent()), 'a server that is away is named on top', await page.locator('.mission-notice').textContent());
  await shot(page, 'server-away-390');
  await page.locator('.mission-notice__text').tap();
  await page.locator('.mission-servers__list').waitFor();
  same(await texts(page, '.mobile-server-name'), ['Studio', 'Barn', 'Shed'], 'a tap opens the servers');
  same(await faults(page, '.mobile-dashboard'), [], 'servers: nothing sticks out');
  await page.waitForTimeout(600);
  await shot(page, 'servers-390');
  await page.context().close();
});

// --- Desktop and tablet ---
for (const w of [1280, 820]) {
  tasks.push(async () => {
    const page = await open(w);
    const rows = () => page.locator('.sidebar-session').evaluateAll((els) => els.map((e) => JSON.parse(e.dataset.sessionKey)[1]));
    const all = await rows();
    same(all.slice(0, 3), ACTIVE, `${w}: Active on top of the sidebar`);
    check(all.length === 15 && new Set(all).size === 15, `${w}: every session once`, all);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}: nothing scrolls sideways`);
    await page.keyboard.down('Control');
    await page.keyboard.down('Alt');
    await page.locator('.jump-badge').first().waitFor();
    const numbers = await page.locator('.sidebar-session').evaluateAll((els) => els.map((e) => e.querySelector('.jump-badge')?.textContent ?? null));
    same(numbers.slice(0, 10), ['1', '2', '3', '4', '5', '6', '7', '8', '9', null], `${w}: numbers from the top`);
    await shot(page, `sidebar-${w}-numbers`);
    for (const n of [2, 4]) {
      await page.keyboard.press(`Digit${n}`);
      await page.waitForTimeout(150);
      const now = await page.locator('.sidebar-session.active').evaluateAll((els) => els.map((e) => JSON.parse(e.dataset.sessionKey)[1]));
      same(now, [all[n - 1]], `${w}: Mod+Alt+${n} opens the row with that number`);
      await page.keyboard.down('Control');
      await page.keyboard.down('Alt');
    }
    await page.keyboard.up('Alt');
    await page.keyboard.up('Control');
    same(await rows(), all, `${w}: opening moves nothing`);
    await page.locator('.sidebar-session').nth(1).hover();
    await shot(page, `sidebar-${w}`);
    same(page.errors, [], `${w}: no page errors`);
    await page.context().close();
  });
}

// --- Themes ---
const specs = [null, ...['styled', 'showpieces'].flatMap((f) => JSON.parse(readFileSync(join(web, `src/themes/presets/${f}.json`), 'utf8')))];
const contrast = (page) => page.evaluate(() => {
  const rgb = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ground = (el, base) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = rgb(getComputedStyle(e).backgroundColor);
      if (c[3] === 0) continue;
      layers.push(c);
      if (c[3] > 250) break;
    }
    return layers.reverse().reduce((under, c) => under.map((u, i) => u + (c[i] - u) * (c[3] / 255)), base);
  };
  const scene = !!document.documentElement.dataset.themeScene;
  const bases = scene ? [[0, 0, 0], [219, 219, 219]] : [rgb(getComputedStyle(document.documentElement).getPropertyValue('--bg-primary'))];
  return Object.fromEntries(['.mission-tile__name', '.mission-tile__live', '.mission-tile__meta', '.mission-tile__time', '.mission-fold__label', '.mission-fold__note', '.mission-group', '.mission-quiet__name', '.mission-more', '.mobile-new-btn', '.agents-nav__label'].flatMap((s) => {
    const el = document.querySelector(s);
    if (!el) return [];
    const text = lum(rgb(getComputedStyle(el).color));
    return [[s, Number(Math.min(...bases.map((b) => { const g = lum(ground(el, b)); return (Math.max(text, g) + 0.05) / (Math.min(text, g) + 0.05); })).toFixed(2))]];
  }));
});
tasks.push(...specs.map((spec) => async () => {
  const page = await open(390, { spec, storage: { companion_others_open: '1' } });
  const c = await contrast(page);
  const low = Object.entries(c).filter(([, v]) => v < 4.5);
  check(low.length === 0 && Object.keys(c).length === 11, `theme ${spec?.id ?? 'midnight'}: readable (${Math.min(...Object.values(c))}:1)`, low.length ? low : Object.keys(c));
  if (['nebula', 'borealis'].includes(spec?.id) || spec?.base === 'light') await shot(page, `theme-${spec.id}`);
  await page.context().close();
}));

try {
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let t = tasks.shift(); t; t = tasks.shift()) await t().catch((e) => check(false, 'a step broke off', String(e.stack).slice(0, 900)));
  }));
} finally {
  await app.stop();
}
console.log(bad ? `\n${bad} checks failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
