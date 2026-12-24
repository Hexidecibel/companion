/**
 * The living backgrounds (src/themes/scenes) in the real app. Usage:
 *   bin/theme-shots --scenes check                    every limit: hidden, still, slow, lost, taps, one canvas ...
 *   bin/theme-shots --scenes strip <theme> <out.png>  frames as drawn, and the app over them, on one picture
 *   bin/theme-shots --scenes raw <theme> <out.png> [query for dev/scene-lab.html]
 * Speed is that of this machine's processor when no graphics chip can be reached: the first line says what draws.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SHOWPIECES, pin, start } from './app.mjs';

const [what = 'check', name, outArg, query = ''] = process.argv.slice(2);
const out = outArg && resolve(outArg);
const app = await start();
const spec = SHOWPIECES.find((s) => s.id === name) ?? SHOWPIECES[0];
let bad = 0;
const check = (ok, text) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${text}`); if (!ok) bad++; };
const frames = (page) => page.evaluate(() => window.__scene.frames);
const during = async (page, ms, work = () => page.waitForTimeout(ms)) => { const a = await frames(page); const t = Date.now(); await work(); return ((await frames(page)) - a) / ((Date.now() - t) / 1000); };
const ready = (page) => page.waitForFunction(() => window.__scene?.state.ready, null, { timeout: 60000 });

async function raw(path, params) {
  const page = await app.browser.newPage({ viewport: { width: 4000, height: 900 } });
  page.on('console', (m) => { if (/shader/i.test(m.text())) console.error(m.text()); });
  const failed = new Promise((_, no) => page.on('pageerror', no));
  await page.goto(`${app.base}dev/scene-lab.html?theme=${spec.id}&${params}`);
  await Promise.race([failed, page.locator('body[data-ready]').waitFor({ timeout: 60000 })]);
  const box = await page.evaluate(() => { const r = [...document.querySelectorAll('.row')].map((x) => [x.lastElementChild.getBoundingClientRect().right, x.getBoundingClientRect().bottom]); return [Math.max(...r.map((x) => x[0])), Math.max(...r.map((x) => x[1]))]; });
  await page.setViewportSize({ width: Math.ceil(box[0]) + 4, height: Math.ceil(box[1]) });
  await page.screenshot({ path });
  await page.close();
}

const jobs = {
  raw: () => raw(out, query),

  async strip() {
    const dir = mkdtempSync(join(tmpdir(), 'scene-'));
    try {
      const at = (n) => join(dir, n);
      const seeds = `${spec.seed},${spec.seed + 1}`;
      const shots = [[390, 'list', 0], [390, 'chat', 5], [390, 'empty', 10], [390, 'empty', 20], [1280, 'list', 2], [1280, 'chat', 10]];
      await Promise.all([
        raw(at('tall.png'), `seeds=${seeds}&zoom=.5`),
        raw(at('wide.png'), 'size=1280x800&scale=.5&zoom=.3&times=0,5,20'),
        ...shots.map(async ([size, screen, t], i) => {
          const page = await app.open({ size, screen, spec });
          if (screen === 'chat') await page.waitForFunction(() => [...document.querySelectorAll('p')].some((x) => /marked stale/.test(x.textContent) && x.checkVisibility({ checkOpacity: true })));
          await pin(page, t);
          await page.waitForTimeout(500);
          await page.screenshot({ path: at(`app${i}.png`) });
          await page.context().close();
        }),
      ]);
      const im = (...a) => execFileSync('convert', a);
      const row = (files, height, to) => im(...files.map(at), '-resize', `x${height}`, '-bordercolor', 'black', '-border', '4', '+append', at(to));
      row(['app0.png', 'app1.png', 'app2.png', 'app3.png'], 844, 'r1.png');
      row(['app4.png', 'app5.png'], 500, 'r2.png');
      im(...['tall.png', 'wide.png', 'r1.png', 'r2.png'].map(at), '-resize', '1600x', '-append', out);
      console.log(out);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },

  async check() {
    const what = await (async () => {
      const page = await app.browser.newPage();
      const s = await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl'); return g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL); });
      await page.close();
      return s;
    })();
    console.log(`drawn by: ${what}`);
    const hide = (page, v) => page.evaluate((to) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => to }); document.dispatchEvent(new Event('visibilitychange')); }, v);

    await Promise.all([(async () => {
      const page = await app.open({ spec });
      await ready(page);
      await page.waitForTimeout(1200);
      check(await page.evaluate(() => 'sceneOn' in document.documentElement.dataset && +getComputedStyle(document.querySelector('.scene-canvas')).opacity === 1), 'the scene is on');
      const moving = await during(page, 3000);
      check(moving > 8 && moving <= 31, `moves, at most 30 frames a second (${moving.toFixed(1)})`);
      const hits = await page.evaluate(() => {
        let n = 0;
        for (let y = 5; y < innerHeight; y += 20) for (let x = 5; x < innerWidth; x += 20) if (document.elementFromPoint(x, y)?.tagName === 'CANVAS') n++;
        return n;
      });
      check(hits === 0, 'no tap anywhere lands on the canvas');
      await hide(page, 'hidden');
      check((await during(page, 2000)) === 0, 'hidden page: no frames');
      await hide(page, 'visible');
      check((await during(page, 1500)) > 5, 'visible again: moves');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForTimeout(100);
      check((await during(page, 1500)) === 0 && (await page.locator('.scene-canvas').count()) === 1, 'reduced motion: one still frame');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.emulateMedia({ forcedColors: 'active' });
      await page.waitForTimeout(100);
      check((await page.locator('.scene-canvas').count()) === 0, 'forced colours: no scene');
      await page.emulateMedia({ forcedColors: 'none' });
      await page.waitForTimeout(500);
      await page.waitForTimeout(10500);
      const idle = await during(page, 4000);
      check(idle > 5 && idle <= 15.5, `idle for 10 s: at most 15 frames a second (${idle.toFixed(1)})`);
      await page.locator('.mobile-session-item', { hasText: 'orchard' }).first().tap();
      await page.locator('.session-header').waitFor();
      check(page.errors.length === 0, 'a session opens with a tap; no errors');
      await page.context().close();
    })(), (async () => {
      const page = await app.open({ spec, screen: 'chat' });
      await ready(page);
      await page.evaluate(() => {
        const c = document.querySelector('.scene-canvas');
        window.ext = c.getContext('webgl').getExtension('WEBGL_lose_context');
        window.ext.loseContext();
      });
      await page.waitForTimeout(900);
      const lost = await page.evaluate(() => ({ on: 'sceneOn' in document.documentElement.dataset, canvas: +getComputedStyle(document.querySelector('.scene-canvas')).opacity, glow: getComputedStyle(document.body, '::before').content }));
      check(!lost.on && lost.canvas === 0 && lost.glow !== 'none', 'lost context: the still gradient shows');
      await page.evaluate(() => window.ext.restoreContext());
      await page.waitForFunction(() => 'sceneOn' in document.documentElement.dataset);
      check((await page.locator('.scene-canvas').count()) === 1 && (await during(page, 1500)) > 4, 'context back: the scene is back');
      check(page.errors.length === 0, 'no errors');
      // A phone with little memory
      await page.evaluate(() => { Object.defineProperty(navigator, 'deviceMemory', { configurable: true, get: () => 2 }); });
      await page.locator('.input-bar-textarea').click();
      const typing = await during(page, 0, () => page.keyboard.type('the quick brown fox jumps over the lazy dog', { delay: 40 }));
      check(typing < 1.5, `slow device: stands still while typing (${typing.toFixed(1)} frames a second)`);
      await page.waitForTimeout(900);
      const scrolling = await during(page, 0, async () => {
        for (let i = 0; i < 40; i++) { await page.evaluate((d) => { document.querySelector('.msg-list-scroll').scrollTop += d; }, i % 20 < 10 ? -30 : 30); await page.waitForTimeout(40); }
      });
      check(scrolling < 1.5, `slow device: stands still while scrolling (${scrolling.toFixed(1)})`);
      await page.waitForTimeout(900);
      check((await during(page, 1500)) > 4, 'and goes on afterwards');
      await page.context().close();
    })(), (async () => {
      const page = await app.open({ spec, init: () => { HTMLCanvasElement.prototype.getContext = () => null; } });
      await page.waitForTimeout(1500);
      const s = await page.evaluate(() => ({ n: document.querySelectorAll('canvas').length, on: 'sceneOn' in document.documentElement.dataset, image: getComputedStyle(document.body).backgroundImage }));
      check(s.n === 0 && !s.on && s.image.includes('gradient') && page.errors.length === 0, 'no WebGL: a still gradient, no canvas, no error');
      await page.context().close();
    })(), (async () => {
      const page = await app.open({ spec, flair: 'off' });
      await ready(page);
      await page.waitForTimeout(1200);
      check((await during(page, 1500)) === 0 && (await page.locator('html[data-scene-on]').count()) === 1, 'Flair off: one still frame');
      await page.context().close();
    })(), (async () => {
      // Flipping through themes with the bar, faster than they load
      const page = await app.open({ theme: 'ocean', init: () => {
        window.most = 0;
        new MutationObserver(() => { window.most = Math.max(window.most, document.querySelectorAll('.scene-canvas').length); }).observe(document, { childList: true, subtree: true });
      } });
      await page.locator('.mobile-settings-btn').click();
      await page.getByRole('button', { name: 'All themes' }).click();
      await page.locator('.tg-card', { hasText: spec.name }).first().click();
      await page.locator('.tb').waitFor();
      await ready(page);
      await page.waitForTimeout(1200);
      const place = await page.evaluate(() => {
        const [c, b] = ['.scene-canvas', '.tb'].map((s) => document.querySelector(s).getBoundingClientRect());
        return { full: c.width === innerWidth && c.height >= innerHeight, bar: document.elementFromPoint(b.left + 60, b.top + 12)?.closest('.tb') !== null };
      });
      check(place.full && place.bar && (await during(page, 1500)) > 4, 'trying: the scene fills the window behind the app, the bar is in front of it');
      for (let i = 0; i < 12; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(i % 3 ? 25 : 200); }
      for (let i = 0; i < 10; i++) { await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(i % 3 ? 25 : 200); }
      await page.waitForTimeout(500);
      check((await page.evaluate(() => window.most)) === 1, 'never more than one canvas while flipping fast');
      await page.getByRole('button', { name: 'Back to mine' }).click();
      await page.waitForTimeout(500);
      check((await page.locator('canvas').count()) === 0 && (await page.locator('html.theme-ocean').count()) === 1 && page.errors.length === 0, 'Back to mine: Ocean again, no canvas left');
      await page.context().close();
    })()]);
  },
};
try { await jobs[what](); } finally { await app.stop(); }
process.exit(bad ? 1 : 0);
