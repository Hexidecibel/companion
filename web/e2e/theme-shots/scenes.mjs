/**
 * The living backgrounds (src/themes/scenes) in the real app. Usage:
 *   bin/theme-shots --scenes check                    every limit: hidden, still, slow, lost, taps, one canvas ...
 *   bin/theme-shots --scenes strip <theme> <out.png>  frames as drawn, and the app over them, on one picture
 *   bin/theme-shots --scenes measure                  per scene: brightest pixel, flashes, time per frame
 *   bin/theme-shots --scenes perf                     a long chat scrolling with the processor slowed 4x, every theme or one (about 3 minutes)
 *   bin/theme-shots --scenes hidden                   processor time while the page is hidden
 *   bin/theme-shots --scenes clip <theme> <out.mp4>   8 seconds of the real app
 *   bin/theme-shots --scenes raw <theme> <out.png> [query for dev/scene-lab.html]
 * Speed is that of this machine's processor when no graphics chip can be reached: the first line says what draws.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fixtures } from './fixtures.mjs';
import { GL, SHOWPIECES, findWindowed, pin, start } from './app.mjs';

const [what = 'check', name, outArg, query = ''] = process.argv.slice(2);
const out = outArg && resolve(outArg);
const STYLED = JSON.parse(readFileSync(new URL('../../src/themes/presets/styled.json', import.meta.url), 'utf8'));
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

/** Processor seconds used so far by the browser and its helpers (Linux). */
function cpu(root) {
  const all = readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map((d) => { try { const t = readFileSync(`/proc/${d}/stat`, 'utf8'); const f = t.slice(t.lastIndexOf(')') + 2).split(' '); return { pid: +d, up: +f[1], used: (+f[11] + +f[12]) / 100, name: t }; } catch { return null; } }).filter(Boolean);
  const mine = new Set([root]);
  for (let i = 0; i < 6; i++) for (const p of all) if (mine.has(p.up)) mine.add(p.pid);
  return all.filter((p) => mine.has(p.pid)).reduce((n, p) => n + p.used, 0);
}

const jobs = {
  async measure() {
    for (const s of SHOWPIECES) {
      const page = await app.browser.newPage();
      await page.goto(`${app.base}dev/scene-lab.html?theme=${s.id}&times=0`);
      await page.locator('body[data-ready]').waitFor({ timeout: 60000 });
      const r = await page.evaluate(() => {
        let most = 0;
        // As bright as it gets: Claude works and a turn ends, tilted and scrolled, also just before the clock wraps.
        for (const seed of [lab.seed, 11, 12345]) for (const t of [0, 1, 3, 7, 13, 29, 61, 600, 3601, 7199]) for (const shift of [[0, 0], [1, -1]]) {
          lab.draw(seed, t, [390, 844], 0.5, 1.3, shift);
          const p = lab.pixels();
          for (let i = 0; i < p.length; i++) if (i % 4 < 3 && p[i] > most) most = p[i];
        }
        // Flashes (WCAG 2.3.1): pairs of opposite changes of 10% in relative light, in tiles of 1/8 by 1/16 of the screen, 10 s.
        const N = 128, seen = Array.from({ length: N }, () => ({ low: 1, high: 0, dir: 0, turns: [] }));
        let flashes = 0;
        for (let f = 0; f < 300; f++) {
          lab.draw(lab.seed, f / 30, [128, 256], 0.5);
          const p = lab.pixels(), sum = new Float32Array(N);
          for (let i = 0; i < p.length; i += 4) { const x = (i / 4) % 64, y = Math.floor(i / 256); const l = (v) => (v / 255) ** 2.2; sum[(y >> 3) * 8 + (x >> 3)] += (0.2126 * l(p[i]) + 0.7152 * l(p[i + 1]) + 0.0722 * l(p[i + 2])) / 64; }
          sum.forEach((v, k) => {
            const s = seen[k];
            s.low = Math.min(s.low, v); s.high = Math.max(s.high, v);
            if (s.dir <= 0 && v - s.low >= 0.1) { s.dir = 1; s.high = v; s.low = v; s.turns.push(f); }
            else if (s.dir >= 0 && s.high - v >= 0.1) { s.dir = -1; s.low = v; s.high = v; s.turns.push(f); }
            flashes = Math.max(flashes, s.turns.filter((t) => t > f - 30).length / 2);
          });
        }
        const time = (scale) => { lab.draw(1, 5, [390, 844], scale); lab.pixels(); const a = performance.now(); for (let i = 0; i < 12; i++) { lab.draw(1, 5 + i / 30, [390, 844], scale); lab.pixels(); } return (performance.now() - a) / 12; };
        return { most, flashes, ms: time(1.39) - time(0.05) };
      });
      check(r.most <= Math.ceil(255 * 0.86), `${s.name}: brightest channel ${r.most} (limit ${Math.ceil(255 * 0.86)})`);
      check(r.flashes < 3, `${s.name}: at most ${r.flashes} flashes in a second (3 are allowed)`);
      console.log(`     ${s.name}: ${r.ms.toFixed(1)} ms a frame at 640,000 pixels, ${((r.ms * 1e6) / 636000).toFixed(0)} ns a pixel`);
      await page.close();
    }
  },

  async perf() {
    // The chat of the pictures 25 times over: about as long as a day of work.
    const once = fixtures('chat', null).replies.get_highlights;
    const highlights = Array.from({ length: 25 }, (_, n) => once.highlights.map((m) => ({ ...m, id: `${n}-${m.id}` }))).flat();
    const long = { ...once, highlights, total: highlights.length };
    console.log(`${highlights.length} messages, 390 px, Flair full, processor slowed 4x`);
    const scroll = async (options, slow) => {
      const page = await app.open({ screen: 'chat', ...options, extra: { get_highlights: long } });
      if (options.spec?.scene) await ready(page);
      await page.waitForTimeout(3500);
      const cdp = await page.context().newCDPSession(page);
      if (slow) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const r = await page.evaluate(async () => {
        const el = document.querySelector('.msg-list-scroll'), gaps = [];
        let last = await new Promise(requestAnimationFrame);
        const a = window.__scene?.frames ?? 0;
        for (let i = 0; i < 240; i++) {
          el.scrollTop += i < 180 ? -60 : 60;
          el.dispatchEvent(new Event('scroll'));
          const t = await new Promise(requestAnimationFrame);
          gaps.push(t - last); last = t;
        }
        gaps.sort((x, y) => x - y);
        return { tall: el.scrollHeight, mid: gaps[120], p95: gaps[228], max: gaps[239], late: gaps.filter((g) => g > 34).length, drawn: (window.__scene?.frames ?? 0) - a };
      });
      await page.context().close();
      return `median ${r.mid.toFixed(1)} ms, 95% under ${r.p95.toFixed(1)}, longest ${r.max.toFixed(0)}, ${r.late} of 240 over 34 ms, ${r.drawn} scene frames, ${r.tall} px tall`;
    };
    console.log(`Midnight, 4x slower:                ${await scroll({ theme: 'midnight' }, true)}`);
    for (const s of STYLED.filter((s) => !name || s.id === name)) console.log(`${s.name}: ${await scroll({ spec: s }, true)}`);
    for (const s of SHOWPIECES.filter((s) => !name || s.id === name)) {
      console.log(`${s.name}, moving, but held while scrolling on a slow device:  ${await scroll({ spec: s }, true)}`);
      console.log(`${s.name}, still (no graphics chip):  ${await scroll({ spec: s, storage: { companion_scene_software: '0' } }, true)}`);
    }
  },

  /**
   * A tab that is truly hidden: another one is in front of it. Playwright always keeps its pages visible, so
   * it only sets the page up and lets go; the rest is said to the browser directly. Needs a display (xvfb-run).
   */
  async hidden() {
    const wait = (ms) => new Promise((go) => setTimeout(go, ms));
    for (const options of [{ theme: 'midnight' }, ...(name ? [spec] : SHOWPIECES).map((s) => ({ spec: s }))]) {
      const dir = mkdtempSync(join(tmpdir(), 'hidden-'));
      const chrome = spawn(findWindowed(), ['--no-sandbox', '--no-first-run', `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--window-size=500,900', ...GL, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
      try {
        const at = await new Promise((go) => { let text = ''; chrome.stderr.on('data', (d) => { text += d; const m = text.match(/127\.0\.0\.1:(\d+)/); if (m) go(`http://127.0.0.1:${m[1]}`); }); });
        const own = await start({ attach: at });
        await own.open(options);
        await wait(2500);
        await own.browser.close(); // only lets go
        const target = (await (await fetch(`${at}/json/list`)).json()).find((t) => t.url.includes('/web/'));
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((go) => { ws.onopen = go; });
        let id = 0;
        const ask = (expression) => new Promise((go) => { const n = ++id; const hear = (e) => { const m = JSON.parse(e.data); if (m.id === n) { ws.removeEventListener('message', hear); go(m.result.result.value); } }; ws.addEventListener('message', hear); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression } })); });
        const used = async (ms) => { const a = cpu(chrome.pid); await wait(ms); return ((cpu(chrome.pid) - a) / ms) * 1e5; };
        await fetch(`${at}/json/activate/${target.id}`);
        await wait(1000);
        const [seen, before] = [await used(4000), await ask('document.visibilityState')];
        await fetch(`${at}/json/new?about:blank`, { method: 'PUT' });
        await wait(2500);
        const state = await ask('document.visibilityState'), f = await ask('window.__scene?.frames ?? 0');
        const hidden = await used(6000);
        const drawn = (await ask('window.__scene?.frames ?? 0')) - f;
        check(before === 'visible' && state === 'hidden' && drawn === 0 && hidden < 5, `${options.spec?.name ?? 'Midnight'}: ${seen.toFixed(0)}% of one core while ${before}, ${hidden.toFixed(1)}% while ${state}, ${drawn} frames`);
        ws.close();
        await own.server.close();
      } finally {
        try { process.kill(-chrome.pid); } catch { /* gone */ }
        await wait(300);
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    }
  },

  /** The scene is stepped by hand, so the film runs at full speed whatever draws it. */
  async clip() {
    const dir = mkdtempSync(join(tmpdir(), 'clip-'));
    try {
      const film = async (screen, from, n) => {
        const page = await app.open({ spec, screen });
        await pin(page, from / 20);
        await page.waitForTimeout(screen === 'chat' ? 2600 : 900);
        for (let i = 0; i < n; i++) {
          await page.evaluate((t) => { window.__scene.pin(t); return new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))); }, (from + i) / 20);
          await page.screenshot({ path: join(dir, `${String(from + i).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92 });
        }
        await page.context().close();
      };
      await Promise.all([film('list', 0, 50), film('chat', 50, 60), film('empty', 110, 50)]);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '20', '-i', join(dir, '%04d.jpg'), '-pix_fmt', 'yuv420p', '-crf', '20', out]);
      console.log(out);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },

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
      await page.waitForTimeout(700); // the one still frame
      const still = await during(page, 1500);
      check(still === 0 && (await page.locator('.scene-canvas').count()) === 1, `reduced motion: one still frame (${still.toFixed(1)} a second after it)`);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.emulateMedia({ forcedColors: 'active' });
      await page.waitForTimeout(100);
      check((await page.locator('.scene-canvas').count()) === 0, 'forced colours: no scene');
      await page.emulateMedia({ forcedColors: 'none' });
      await page.waitForTimeout(500);
      await page.waitForTimeout(10500);
      const idle = await during(page, 4000);
      check(idle > 5 && idle <= 15.5, `idle for 10 s: at most 15 frames a second (${idle.toFixed(1)})`);
      await page.locator('.mission-tile__name', { hasText: 'orchard' }).first().tap();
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
      await page.waitForFunction(() => +getComputedStyle(document.querySelector('.scene-canvas')).opacity === 0, null, { timeout: 5000 }).catch(() => undefined);
      const lost = await page.evaluate(() => ({ on: 'sceneOn' in document.documentElement.dataset, canvas: +getComputedStyle(document.querySelector('.scene-canvas')).opacity, glow: getComputedStyle(document.body, '::before').content }));
      check(!lost.on && lost.canvas === 0 && lost.glow !== 'none', `lost context: the still gradient shows (${JSON.stringify(lost)})`);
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
      const s = await page.evaluate(() => ({ n: document.querySelectorAll('canvas').length, on: 'sceneOn' in document.documentElement.dataset, image: getComputedStyle(document.body).backgroundImage + getComputedStyle(document.body, '::before').backgroundImage }));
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
      await page.locator('.mobile-settings-btn:not(.mobile-new-btn)').click();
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
