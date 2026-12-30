/** The real app with made-up data in a browser, for the scripts that use it like a person (scenes.mjs). */
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtures, NOW } from './fixtures.mjs';
import { installMock } from './page-mock.mjs';
import { SCREENS, SIZES } from './screens.mjs';

export const web = join(dirname(fileURLToPath(import.meta.url)), '../..');
export const SHOWPIECES = JSON.parse(readFileSync(join(web, 'src/themes/presets/showpieces.json'), 'utf8'));

/** Playwright's own Chromium: same build for every run. */
export function findShell() {
  const base = join(homedir(), '.cache/ms-playwright');
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => d.startsWith('chromium_headless_shell-')).sort() : [];
  return process.env.CHROME || dirs.reverse().map((d) => join(base, d, 'chrome-headless-shell-linux64/chrome-headless-shell')).find(existsSync);
}

/** The full browser: only that one has tabs, so only there a page can really be hidden. */
export function findWindowed() {
  const base = join(homedir(), '.cache/ms-playwright');
  return readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse().map((d) => join(base, d, 'chrome-linux64/chrome')).find(existsSync);
}

/**
 * The browser puts the page together through OpenGL, as on a phone. Without a graphics chip it can reach,
 * Mesa draws on the processor (llvmpipe). Without these switches Chromium stacks the layers in its old
 * software way, which leaves out parts of a WebGL canvas under see-through bars.
 */
export const GL = ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
/**
 * `url`: an app that is served already (a real build), instead of the development server.
 * `root`: another checkout's web/ (with a link to these node_modules), to compare with.
 */
export async function start({ args = [], attach = null, url = null, root = web } = {}) {
  process.chdir(root);
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
  const { createServer } = await import('vite');
  const server = url ? null : await createServer({ root, logLevel: 'error', ...(root === web ? {} : { cacheDir: join(root, '.vite') }), server: { port: 0, host: '127.0.0.1', hmr: false, watch: null, proxy: {}, ...(root === web ? {} : { fs: { strict: false } }) } });
  await server?.listen();
  const base = url ?? `http://127.0.0.1:${server.httpServer.address().port}/web/`;
  const browser = attach ? await chromium.connectOverCDP(attach) : await chromium.launch({ executablePath: findShell(), args: ['--no-sandbox', '--force-color-profile=srgb', ...GL, ...args] });

  async function open({ size = 390, screen = 'list', spec = null, theme = 'midnight', flair = 'full', dpr = 1, storage = {}, init = null, context: more = {}, servers = null, extra = {}, ready = true }) {
    const { height, mobile, touch } = SIZES[size];
    const context = attach ? browser.contexts()[0] : await browser.newContext({ viewport: { width: Number(size), height }, deviceScaleFactor: dpr, hasTouch: mobile || !!touch, isMobile: mobile, locale: 'en-US', ...more });
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    await page.clock.setFixedTime(NOW);
    if (init) await page.addInitScript(init);
    await page.addInitScript(installMock, { keep: true, host: 'demo.invalid', replies: { ...fixtures(screen, null).replies, ...extra }, storage: {
      companion_servers: JSON.stringify(servers ?? [{ id: 'studio', name: 'Studio', host: 'demo.invalid', port: 1, token: 'demo', useTls: false, enabled: true, sshUser: 'demo' }]),
      companion_theme: spec?.id ?? theme, ...(spec ? { companion_theme_spec: JSON.stringify(spec) } : {}), companion_flair: flair, companion_scene_software: '1',
      ...SCREENS[screen]?.storage, ...storage } });
    await page.goto(base);
    if (!ready) return page;
    await page.getByText('lighthouse').first().waitFor({ timeout: 60000 });
    await SCREENS[screen]?.open?.(page, SIZES[size]);
    return page;
  }
  return { open, browser, server, base, stop: async () => { await browser.close(); await server?.close(); } };
}

/** Holds the scene at one second and waits until it is on screen. */
export async function pin(page, time) {
  await page.waitForFunction(() => window.__scene?.state.ready, null, { timeout: 60000 });
  await page.evaluate((t) => window.__scene.pin(t), time);
  await page.locator('html[data-scene-on]').waitFor({ state: 'attached' });
}
