/**
 * Theme screenshots. Usage: see bin/theme-shots --help.
 *
 * Serves web/ with a Vite dev server on a free port, opens every screen with
 * made-up data (fixtures.mjs) through a fake WebSocket (page-mock.mjs), with
 * time, randomness and animations held still, and optionally compares the
 * pictures with a reference folder, pixel by pixel.
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { fixtures, NOW } from './fixtures.mjs';
import { GL } from './app.mjs';
import { auditClipped, auditContrast } from './audit.mjs';
import { freeze, installMock } from './page-mock.mjs';
import { SCREENS, SIZES } from './screens.mjs';
import { comparePngs } from './png.mjs';

const HELP = `bin/theme-shots [options]

  --out <dir>       where the pictures go (default: <state>/shots)
  --ref [dir]       compare with this folder afterwards (default dir: <state>/ref); exit 1 on a changed pixel
  --compare-only    only compare --out with --ref, take no pictures
  --screen a,b      ${Object.keys(SCREENS).join(', ')}
  --theme a,b       theme ids (default: the six classic ones)
  --spec a.json,b   compiled themes instead: files with one ThemeSpec or a list (src/themes/spec.ts).
                    e2e/theme-shots/samples.json has six; --theme then picks from them by id
  --audit           also measure the contrast of all visible text as painted, and look for text that is
                    cut off; failures in <out>/audit.txt and exit 1
  --state a,b       with --audit: measure again with every button and link in this state: hover, active, focus
  --textures [dir]  (alone) paint every texture, compare it with what the contrast tests assume, and try
                    the theme lab (web/dev/theme-lab.html; picture in dir)
  --flair a,b       off, subtle, full (default: off,full)
  --size a,b        ${Object.keys(SIZES).join(', ')} (px wide)
  --time a,b        for themes with a scene: the second it stands still at (default: the scene's own still moment)
  --work            as bright as a scene gets: Claude works and a turn has just ended
  --font a,b        font scale, e.g. 0.85,1.3 (default 1; S 0.85, M 1, L 1.15, XL 1.3)
  --storage k=v     extra localStorage entry (repeatable), e.g. a saved custom theme
  --root <web dir>  serve another checkout's web/ (needs its node_modules)
  --workers <n>     pages at a time (default 4)
  --full-height     (default) tall windows for long screens; --no-full-height = real device height

State folder: ${join('~', '.local/state/companion-themes2')} (THEME_SHOTS_DIR overrides). File names:
<screen>-<size>-<theme>-<flair>[-font<scale>].png`;

const { values: opt } = parseArgs({
  allowNegative: true,
  options: {
    out: { type: 'string' }, ref: { type: 'string' }, 'compare-only': { type: 'boolean' },
    screen: { type: 'string' }, theme: { type: 'string' }, spec: { type: 'string' }, audit: { type: 'boolean' }, state: { type: 'string' }, flair: { type: 'string' }, size: { type: 'string' },
    font: { type: 'string' }, time: { type: 'string' }, work: { type: 'boolean' }, storage: { type: 'string', multiple: true }, root: { type: 'string' },
    workers: { type: 'string' }, 'full-height': { type: 'boolean', default: true }, help: { type: 'boolean' },
  },
});
if (opt.help) { console.log(HELP); process.exit(0); }

const STATE = process.env.THEME_SHOTS_DIR || join(homedir(), '.local/state/companion-themes2');
const OUT = resolve(opt.out || join(STATE, 'shots'));
const REF = opt.ref === undefined ? null : resolve(opt.ref || join(STATE, 'ref'));
const list = (v, all) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : all);
const HOST = 'demo.invalid';
const SESSION = 'orchard';

const SPECS = new Map(list(opt.spec, []).flatMap((f) => JSON.parse(readFileSync(resolve(f), 'utf8'))).map((s) => [s.id, s]));

const jobs = [];
for (const screen of list(opt.screen, Object.keys(SCREENS).filter((s) => !SCREENS[s].extra))) {
  if (!SCREENS[screen]) throw new Error(`unknown screen: ${screen}`);
  for (const size of list(opt.size, Object.keys(SIZES).filter((s) => !SIZES[s].extra))) {
    if (!SIZES[size]) throw new Error(`unknown size: ${size}`);
    if (SCREENS[screen].sizes && !SCREENS[screen].sizes.includes(size)) continue;
    for (const theme of list(opt.theme, SPECS.size ? [...SPECS.keys(), ...(opt.audit ? ['midnight'] : [])] : ['midnight', 'ocean', 'forest', 'warm', 'rose', 'graphite'])) {
      for (const flair of list(opt.flair, ['off', 'full'])) {
        for (const font of list(opt.font, ['1'])) {
          for (const time of list(opt.time, [''])) {
            jobs.push({ screen, size, theme, flair, font, time, name: `${screen}-${size}-${theme}-${flair}${font === '1' ? '' : `-font${font}`}${time && `-t${time}`}.png` });
          }
        }
      }
    }
  }
}

function findChromium() {
  if (process.env.CHROME) return process.env.CHROME;
  const base = join(homedir(), '.cache/ms-playwright');
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => d.startsWith('chromium_headless_shell-')).sort() : [];
  for (const d of dirs.reverse()) {
    for (const p of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) {
      if (existsSync(join(base, d, p))) return join(base, d, p);
    }
  }
  return undefined; // playwright's own default
}

const audits = [];
/** Cut-off text per picture. */
const clipped = new Map();

async function shoot(browser, base, review, job) {
  const spec = SCREENS[job.screen];
  const size = SIZES[job.size];
  const height = (opt['full-height'] && spec.heights?.[job.size]) || size.height;
  const context = await browser.newContext({
    viewport: { width: Number(job.size), height }, deviceScaleFactor: 1, hasTouch: size.mobile || !!size.touch, isMobile: size.mobile,
    locale: 'en-US', timezoneId: 'UTC', colorScheme: 'dark', reducedMotion: 'no-preference',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const lost = [];
  page.on('requestfailed', (r) => lost.push(`${r.url()} ${r.failure()?.errorText}`));
  try {
    await page.clock.setFixedTime(NOW);
    const storage = {
      companion_servers: JSON.stringify([{ id: 'studio', name: 'Studio', host: HOST, port: 1, token: 'demo', useTls: false, enabled: true, sshUser: 'demo' }]),
      companion_theme: job.theme,
      ...(SPECS.has(job.theme) ? { companion_theme_spec: JSON.stringify(SPECS.get(job.theme)) } : {}),
      companion_flair: job.flair,
      companion_font_scale: job.font,
      companion_scene_software: '1',
      ...spec.storage,
      ...(spec.file ? { companion_open_files: JSON.stringify({ [`studio:${SESSION}`]: [{ path: spec.file }] }) } : {}),
      ...Object.fromEntries((opt.storage ?? []).map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)])),
    };
    await page.addInitScript(installMock, { storage, replies: fixtures(job.screen, review).replies, host: HOST });
    await page.goto(`${base}${spec.query ?? ''}`, { waitUntil: 'load' });
    if (!spec.query) await page.getByText('lighthouse').first().waitFor({ timeout: 30000 });
    if (SPECS.has(job.theme)) await page.locator('html.theme-custom').waitFor({ state: 'attached', timeout: 15000 });
    await spec.open?.(page, size);
    for (const sel of [...spec.ready, ...(spec[`ready${job.size}`] ?? [])]) await page.locator(sel).first().waitFor({ state: 'visible', timeout: 15000 });
    await page.mouse.move(0, 0);
    await page.evaluate(async () => {
      document.activeElement?.blur?.();
      await document.fonts.ready;
    });
    if (await page.locator('html[data-theme-scene]').count()) {
      await page.waitForFunction(() => window.__scene?.state.ready, null, { timeout: 30000 });
      await page.evaluate(([t, work]) => {
        const layer = window.__scene;
        if (work) Object.assign(layer, { work: 1, pulse: 1.2 });
        layer.pin(t === '' ? layer.shader.still : Number(t));
      }, [job.time, !!opt.work]);
      await page.locator('html[data-scene-on]').waitFor({ state: 'attached' });
    }
    // Settled = four pictures in a row are the same.
    let last = null;
    let same = 0;
    for (let i = 0; i < 30 && same < 3; i++) {
      await page.evaluate(freeze);
      const shot = await page.screenshot({ caret: 'hide', animations: 'allow' });
      same = last?.equals(shot) ? same + 1 : 0;
      last = shot;
      if (same < 3) await page.waitForTimeout(150);
    }
    if (same < 3) throw new Error('the page never came to rest');
    if (errors.length) throw new Error(`page errors: ${errors.join(' | ')}`);
    writeFileSync(join(OUT, job.name), last);
    if (opt.audit) clipped.set(job.name.replace('.png', ''), { ...job, list: await page.evaluate(auditClipped) });
    if (opt.audit && SPECS.has(job.theme)) audits.push(...(await page.evaluate(auditContrast)).map((x) => ({ job: job.name.replace('.png', ''), ...x })));
    if (opt.audit && SPECS.has(job.theme) && opt.state) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('DOM.enable');
      await cdp.send('CSS.enable');
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'button:not(:disabled), a, [role=button], [role=menuitem], summary, .mobile-session-item, .session-item' });
      for (const state of list(opt.state, [])) {
        const forcedPseudoClasses = { hover: ['hover'], active: ['hover', 'active'], focus: ['focus', 'focus-visible'] }[state];
        for (const nodeId of nodeIds) await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses });
        await page.evaluate(freeze);
        await page.waitForTimeout(100);
        await page.evaluate(freeze);
        audits.push(...(await page.evaluate(auditContrast)).map((x) => ({ job: `${job.name.replace('.png', '')}:${state}`, ...x })));
        writeFileSync(join(OUT, job.name.replace('.png', `-${state}.png`)), await page.screenshot({ caret: 'hide' }));
      }
    }
    return await page.evaluate(() => [...window.__unhandled]);
  } catch (e) {
    await page.screenshot({ path: join(OUT, `FAILED-${job.name}`) }).catch(() => {});
    if (lost.length) e.message += ` (not loaded: ${lost.slice(0, 3).join(', ')})`;
    throw e;
  } finally {
    await context.close();
  }
}

async function takeAll() {
  mkdirSync(OUT, { recursive: true });
  const root = resolve(opt.root || join(dirname(fileURLToPath(import.meta.url)), '../..'));
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
  const vite = await import(pathToFileURL(join(root, 'node_modules/vite/dist/node/index.js')).href);
  const cacheDir = mkdtempSync(join(tmpdir(), 'theme-shots-'));
  let server;
  let browser;
  try {
    server = await vite.createServer({
      root, configFile: join(root, 'vite.config.ts'), cacheDir, logLevel: 'error', clearScreen: false,
      server: { port: 9571, host: '127.0.0.1', hmr: false, ws: false, watch: null, proxy: {} },
      // Shown in Settings: must not change from run to run.
      define: { __APP_VERSION__: '"1.0.0"', __BUILD_TIME__: JSON.stringify(new Date(NOW).toISOString()) },
      optimizeDeps: { entries: ['index.html', 'src/components/**/*.tsx'] },
    });
    await server.listen();
    const base = `http://127.0.0.1:${server.httpServer.address().port}/web/`;
    const fx = await server.ssrLoadModule('/src/components/review/__fixtures__/reviewFixtures.ts');
    const own = { sessionId: SESSION };
    const get = (view) => ({ ...fx.fxGet(view, own), summary: fx.fxSummary(own) });
    const review = {
      summary: fx.fxSummary(own), get: { turns: get('turns'), files: get('files') },
      edits: { edits: [fx.fxEdits[0]], missing: [] },
    };
    browser = await chromium.launch({ executablePath: findChromium(), args: [
      '--no-sandbox', '--force-color-profile=srgb', '--font-render-hinting=none',
      // The same pixels every time: one raster thread, no partial repaint, no CPU-specific paths, no GPU.
      '--num-raster-threads=1', '--disable-partial-raster', '--disable-skia-runtime-opts',
      ...([...SPECS.values()].some((x) => x.scene) ? GL : ['--disable-gpu']),
      '--disable-lcd-text', '--disable-low-res-tiling', '--disable-checker-imaging', '--disable-image-animation-resync',
      '--disable-threaded-animation', '--disable-threaded-scrolling',
    ] });
    const queue = [...jobs];
    const unhandled = new Set();
    const failed = [];
    const run = async (job) => {
      if (job.again) console.log(`again: ${job.name}`);
      try {
        (await shoot(browser, base, review, job)).forEach((t) => unhandled.add(t));
        rmSync(join(OUT, `FAILED-${job.name}`), { force: true });
      } catch (e) {
        // Once more: a busy machine now and then drops a request, which leaves a blank page.
        if (!job.again) return run({ ...job, again: true });
        failed.push(job.name);
        console.error(`FAILED ${job.name}: ${String(e.message ?? e).split('\n').slice(0, 4).join(' ')}`);
      }
    };
    await run(queue.shift()); // alone: Vite compiles everything once
    await Promise.all(Array.from({ length: Number(opt.workers || 4) }, async () => {
      while (queue.length) await run(queue.shift());
    }));
    if (unhandled.size) console.log(`requests without a fixture: ${[...unhandled].sort().join(', ')}`);
    return failed;
  } finally {
    await browser?.close();
    await server?.close();
    rmSync(cacheDir, { recursive: true, force: true });
  }
}

function compareAll() {
  let bad = 0;
  let pixels = 0;
  for (const { name } of jobs) {
    if (!existsSync(join(REF, name)) || !existsSync(join(OUT, name))) {
      console.log(`${name}: missing in ${existsSync(join(OUT, name)) ? 'ref' : 'out'}`);
      bad++;
      continue;
    }
    const r = comparePngs(readFileSync(join(REF, name)), readFileSync(join(OUT, name)));
    if (!r.changed) continue;
    bad++;
    pixels += r.changed;
    if (r.diff) writeFileSync(join(OUT, `DIFF-${name}`), r.diff);
    console.log(`${name}: ${r.changed} px changed, max ${r.maxDelta}/255${r.sizeChanged ? ' (size changed)' : `, box ${r.box}`}`);
  }
  console.log(`compared ${jobs.length} pictures: ${bad} differ, ${pixels} changed pixels`);
  return bad;
}

const t0 = Date.now();
let failed = [];
if (!opt['compare-only']) {
  failed = await takeAll();
  console.log(`${jobs.length - failed.length}/${jobs.length} pictures in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${OUT}`);
}
if (opt.audit) {
  const seen = new Map();
  for (const a of audits) {
    const k = `${a.job.replace(/^.*?-\d+-/, '')} ${a.where}`;
    if (!seen.has(k) || a.ratio < seen.get(k).ratio) seen.set(k, a);
  }
  const lines = [...seen.values()].sort((a, b) => a.ratio - b.ratio)
    .map((a) => `${a.ratio.toFixed(2)}  ${a.job}  ${a.where}  "${a.text}"  ${a.color}${a.opacity < 1 ? ` at ${a.opacity}` : ''} on ${a.backs.join(' / ')}`);
  writeFileSync(join(OUT, 'audit.txt'), `${lines.join('\n')}\n`);
  console.log(`contrast: ${lines.length} kinds of text below their minimum${lines.length ? ` -> ${join(OUT, 'audit.txt')}` : ''}`);
  if (lines.length) failed.push('audit');
  // Text that is cut off in this theme but not in Midnight (add midnight to --theme) at the same size.
  const base = new Map([...clipped.values()].filter((c) => c.theme === 'midnight').map((c) => [[c.screen, c.size, c.font, c.flair].join(), c.list]));
  const cut = [...clipped].flatMap(([name, c]) => c.list.filter((x) => c.theme !== 'midnight' && !base.get([c.screen, c.size, c.font, c.flair].join())?.includes(x)).map((x) => `${name}  ${x}`));
  writeFileSync(join(OUT, 'clipped.txt'), `${cut.join('\n')}\n`);
  console.log(`cut-off text: ${cut.length}${base.size ? ' more than in Midnight' : ' (no Midnight to compare with)'}${cut.length ? ` -> ${join(OUT, 'clipped.txt')}` : ''}`);
  if (cut.length && base.size) failed.push('clipped');
}
const bad = REF ? compareAll() : 0;
process.exit(failed.length || bad ? 1 : 0);
