/**
 * Uses the theme gallery like a person would, on the real app with made-up data:
 * trying, Next, back, reload, Keep, Undo, approvals while trying, filters, keyboard;
 * then measures it on a CPU slowed four times and after 500+ cards.
 * Usage: bin/theme-shots --gallery [dir for pictures]. Exit 1 when something is wrong.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtures } from './fixtures.mjs';
import { installMock } from './page-mock.mjs';

const dir = process.argv[2] ? resolve(process.argv[2]) : null;
if (dir) mkdirSync(dir, { recursive: true });
const web = join(dirname(fileURLToPath(import.meta.url)), '../..');
process.chdir(web);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { createServer } = await import('vite');
const server = await createServer({ root: web, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null, proxy: {} } });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}/web/`;
const chrome = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => existsSync(p));
const browser = await chromium.launch({ ...(chrome ? { executablePath: chrome } : {}), args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}`); if (!ok) bad++; };

async function open(size, screen = 'list', storage = {}) {
  const mobile = size[0] < 800;
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: mobile, isMobile: mobile, locale: 'en-US' });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.addInitScript(installMock, { keep: true, host: 'demo.invalid', replies: fixtures(screen, {}).replies, storage: {
    companion_servers: JSON.stringify([{ id: 'studio', name: 'Studio', host: 'demo.invalid', port: 1, token: 'demo', useTls: false, enabled: true, sshUser: 'demo' }]),
    companion_theme: 'ocean', companion_flair: 'full', ...storage } });
  await page.goto(base);
  await page.getByText('lighthouse').first().waitFor({ timeout: 60000 });
  return { page, mobile };
}
const settings = ({ page, mobile }) => page.locator(mobile ? '.mobile-settings-btn:not(.mobile-new-btn)' : '.sidebar-settings-btn').click();
const gallery = async (a) => { await settings(a); await a.page.getByRole('button', { name: 'All themes' }).click(); await a.page.locator('.tg-card').first().waitFor(); };
const shot = async (page, name) => { if (dir) { await page.waitForTimeout(400); await page.screenshot({ path: join(dir, `${name}.png`) }); } };
const classes = (page) => page.evaluate(() => document.documentElement.className);
const barName = (page) => page.locator('.tb-name').innerText();
const saved = (page) => page.evaluate(() => localStorage.getItem('companion_theme'));
/** Is this element really reachable: visible, inside the window and not under something else? */
const reachable = (page, sel) => page.locator(sel).first().evaluate((el) => {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return r.top >= 0 && r.bottom <= innerHeight && !!hit && (el.contains(hit) || hit.contains(el));
});

try {
  for (const size of [[390, 844], [1280, 800]]) {
    console.log(`-- ${size[0]} px`);
    const a = await open(size);
    const { page } = a;
    await gallery(a);
    await shot(page, `gallery-${size[0]}`);
    await page.locator('.tg-card', { hasText: 'Synthwave' }).click();
    await page.locator('.tb').waitFor();
    check((await classes(page)).includes('theme-custom') && (await saved(page)) === 'ocean', 'a card shows the theme on the whole app and saves nothing');
    check(await page.getByText('lighthouse').first().isVisible(), 'the app stands behind it, not Settings');
    await shot(page, `trying-${size[0]}`);
    const names = [await barName(page)];
    for (let i = 0; i < 3; i++) {
      const was = await barName(page);
      await page.keyboard.press(i ? 'ArrowRight' : 'Enter');
      await page.waitForFunction((n) => document.querySelector('.tb-name')?.textContent !== n, was);
      names.push(await barName(page));
    }
    check(new Set(names).size === 4, `Next goes on: ${names.join(', ')}`);
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction((n) => document.querySelector('.tb-name')?.textContent === n, names[2]);
    check(true, 'the left arrow goes back one');
    await page.getByRole('button', { name: 'More like this' }).click();
    await page.waitForFunction((n) => document.querySelector('.tb-name')?.textContent !== n, names[2]);
    check(true, `More like this: ${await barName(page)}`);
    await page.reload();
    await page.getByText('lighthouse').first().waitFor();
    check((await classes(page)).includes('theme-ocean') && !(await page.locator('.tb').count()), 'a reload brings the old theme back');

    await gallery(a);
    await page.locator('.tg-card', { hasText: 'Noir' }).click();
    await page.locator('.tb').waitFor();
    await page.getByRole('button', { name: 'Back to mine' }).click();
    await page.locator('.tg:not(.tg--away)').waitFor();
    check((await classes(page)).includes('theme-ocean') && !(await classes(page)).includes('theme-custom'), 'Back to mine restores it');
    check(await page.evaluate(() => document.activeElement?.textContent?.includes('Noir') ?? false), 'and the focus is on the card again');
    await page.keyboard.press('ArrowRight');
    check(await page.evaluate(() => document.activeElement?.textContent?.includes('Nebula') ?? false), 'arrow keys move between cards');

    // An endless one, kept and undone.
    await page.locator('.tg-scroll').evaluate((el) => { el.scrollTop = 1e6; });
    await page.waitForTimeout(500);
    await shot(page, `endless-${size[0]}`);
    await page.getByRole('button', { name: 'Surprise me' }).click();
    await page.locator('.tb').waitFor();
    const name = await barName(page);
    await page.getByRole('button', { name: 'Keep' }).click();
    await page.locator('.tb', { hasText: 'Kept' }).waitFor();
    check((await saved(page)).startsWith('c-') && (await page.evaluate(() => JSON.parse(localStorage.getItem('companion_themes_kept')).length)) === 1, `Keep saves ${name} with its full spec`);
    await shot(page, `kept-${size[0]}`);
    await page.reload();
    await page.getByText('lighthouse').first().waitFor();
    check((await classes(page)).includes('theme-custom'), 'and it is there after a reload');
    await gallery(a);
    check(await page.locator('.tg h3', { hasText: 'Yours' }).isVisible(), 'and stands under Yours');
    await shot(page, `yours-${size[0]}`);
    await page.getByRole('button', { name: `Remove ${name}` }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    check(await page.getByRole('button', { name: `Remove ${name}` }).isVisible(), 'Remove can be undone');
    for (const f of ['Neon', 'Light', 'Dark']) await page.getByRole('button', { name: f, exact: true }).click();
    await page.waitForTimeout(300);
    const on = await page.locator('.tg-chip--on').allInnerTexts();
    check(!on.includes('Light') && on.includes('Dark'), `filters that exclude each other: ${on.join(' + ')}`);
    await shot(page, `filter-${size[0]}`);
    await page.keyboard.press('Escape');
    check(!(await page.locator('.tg').count()), 'Escape closes the gallery');
    check(!page.errors.length, `no page errors ${page.errors.join(' | ')}`);
    await page.context().close();
  }

  for (const [screen, needs] of [['approval', '.msg-approval-prompt button'], ['question', 'text=Ferry dock']]) {
    for (const size of [[390, 844], [390, 560], [1280, 800]]) {
      const a = await open(size, screen);
      const { page, mobile } = a;
      await gallery(a);
      await page.locator('.tg-card', { hasText: 'Blueprint' }).click();
      await page.locator('.tb').waitFor();
      if (mobile) await page.locator('.mission-tile__name', { hasText: 'orchard' }).first().click();
      else await page.locator('.sidebar [class*="session"]', { hasText: 'orchard' }).last().click();
      await page.locator(needs).first().waitFor();
      await page.waitForTimeout(700);
      const box = '.input-bar textarea';
      const field = (await page.locator(box).count()) ? await reachable(page, box) : null;
      check(await reachable(page, needs), `${screen} at ${size.join('x')} while trying: can be answered`);
      check(field !== false, `${screen} at ${size.join('x')}: message field ${field === null ? 'not shown by the app' : 'free'}`);
      check(await reachable(page, '.tb-buttons button:last-child'), `${screen} at ${size.join('x')}: Keep can be reached`);
      await shot(page, `trying-${screen}-${size.join('x')}`);
      await page.context().close();
    }
  }

  console.log('-- speed and memory, 390 px, CPU four times slower');
  const a = await open([390, 844]);
  const { page } = a;
  const cdp = await page.context().newCDPSession(page);
  await gallery(a);
  await page.waitForTimeout(1500);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const run = (screens) => page.evaluate(async (n) => {
    const el = document.querySelector('.tg-scroll');
    const long = [];
    const po = new PerformanceObserver((l) => long.push(...l.getEntries().map((e) => e.duration)));
    po.observe({ type: 'longtask' });
    const frames = [];
    let last = performance.now();
    const end = el.scrollTop + n * el.clientHeight;
    while (el.scrollTop < end) {
      await new Promise(requestAnimationFrame);
      const t = performance.now();
      frames.push(t - last);
      // A steady fast flick: 2,500 px a second, however long the frame took.
      el.scrollTop += Math.min(120, 2.5 * (t - last));
      last = t;
    }
    po.disconnect();
    frames.sort((x, y) => x - y);
    return { frames: frames.length, median: frames[frames.length >> 1], p95: frames[Math.floor(frames.length * 0.95)], worst: frames.at(-1), long: long.length, longest: Math.max(0, ...long) };
  }, screens);
  const memory = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return { heap: (await page.evaluate(() => performance.memory.usedJSHeapSize)) / 1e6, nodes: await page.evaluate(() => document.querySelectorAll('.tg *').length), cards: await page.evaluate(() => document.querySelectorAll('.tc').length) };
  };
  const speed = await run(12);
  console.log(`flick: ${speed.frames} frames, median ${speed.median.toFixed(1)} ms, 95% ${speed.p95.toFixed(1)} ms, worst ${speed.worst.toFixed(0)} ms, long tasks ${speed.long} (longest ${speed.longest.toFixed(0)} ms)`);
  check(speed.p95 < 34 && speed.longest < 120, 'no jank');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const seen = () => page.evaluate(() => Math.max(...[...document.querySelectorAll('.tg-card')].map((c) => +c.dataset.index)));
  const walk = async (to) => { while ((await seen()) < to) { await page.locator('.tg-scroll').evaluate((el) => { el.scrollTop += 1500; }); await page.waitForTimeout(90); } await page.waitForTimeout(600); };
  await walk(150);
  const m1 = await memory();
  await walk(700);
  const m2 = await memory();
  await walk(1250);
  const m3 = await memory();
  for (const [n, m] of [[150, m1], [700, m2], [1250, m3]]) console.log(`after ${n} cards: ${m.heap.toFixed(1)} MB heap, ${m.nodes} elements, ${m.cards} pictures`);
  check(m3.heap - m1.heap < 3 && m3.nodes < m1.nodes * 1.5, 'memory stays flat');
} finally {
  await browser.close();
  await server.close();
}
console.log(bad ? `${bad} wrong` : 'all good');
process.exit(bad ? 1 : 0);
