/**
 * What the theme feature does when something is wrong: files that do not arrive
 * (a real build in a temporary folder, some requests answered with 404), an open
 * question in the morning, a crash while a scene starts, no WebGL, an old daemon next to a
 * new one. The app must stay usable and the old theme must stay.
 * Usage: bin/theme-shots --broken [dir for pictures]. Exit 1 when something is wrong.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { start, web } from './app.mjs';

const dir = process.argv[2] ? resolve(process.argv[2]) : null;
if (dir) mkdirSync(dir, { recursive: true });
const dist = mkdtempSync(join(tmpdir(), 'themes-broken-'));
const built = spawnSync(join(web, 'node_modules/.bin/vite'), ['build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], { cwd: web, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production' } });
if (built.status) process.exit(2);

const TYPES = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.svg': 'image/svg+xml' };
/** Which files are gone, as after an update of the server under an open page. */
let missing = null;
const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  const file = path.endsWith('/') ? join(dist, 'index.html') : join(dist, path.replace(/^\/web\//, ''));
  if (missing?.test(path) || !existsSync(file)) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('gone'); }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(readFileSync(file));
});
await new Promise((go) => server.listen(0, '127.0.0.1', go));
const app = await start({ url: `http://127.0.0.1:${server.address().port}/web/` });
const read = (f) => JSON.parse(readFileSync(join(web, 'src/themes/presets', f), 'utf8'));
const preset = (id) => [...read('styled.json'), ...read('showpieces.json')].find((s) => s.id === id);

let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}`); if (!ok) bad++; };
const stored = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);
const alive = async (page) => !(await page.getByText('Something went wrong').count()) && !page.errors.length;
const dialog = (page) => page.getByRole('alertdialog', { name: 'Themes could not be loaded' });
const gallery = async (page) => { await page.locator('.mobile-settings-btn:not(.mobile-new-btn)').click(); await page.getByRole('button', { name: 'All themes' }).click(); };
const card = (page, name) => page.locator('.tg-card', { hasText: name }).first();
const due = { companion_theme_daily: JSON.stringify({ on: true, from: 'all', day: '2020-01-01', salt: 5 }) };
async function part(name, run) {
  console.log(`-- ${name}`);
  try { await run(); } catch (e) { check(false, `${name}: ${String(e).split('\n')[0]}`); }
  missing = null;
  for (const c of app.browser.contexts()) await c.close();
}
const shot = async (page, name) => { if (dir) await page.screenshot({ path: join(dir, `broken-${name}.png`) }); };

try {
  for (const [name, file] of [['the gallery', /ThemeStudio-/], ['its styles', /ThemeStudio-.*css|theme-gallery-.*css/], ['the bar', /ThemeNote-/]]) {
    await part(`missing: ${name}`, async () => {
      const page = await app.open({});
      await page.locator('.mobile-settings-btn:not(.mobile-new-btn)').click();
      await page.getByRole('button', { name: 'All themes' }).waitFor();
      missing = file;
      await page.getByRole('button', { name: 'All themes' }).click();
      const said = await Promise.race([dialog(page).waitFor().then(() => 'dialog'), page.locator('.tg-card').first().waitFor().then(() => 'gallery')]);
      if (said === 'gallery') { check(await alive(page), 'the styles were there already with Settings: it opens'); return; }
      await shot(page, name.replace(/\W+/g, '-'));
      check(await alive(page) && await dialog(page).getByRole('button', { name: 'Reload' }).isVisible(), 'a sentence and Reload, the app lives');
      await dialog(page).getByRole('button', { name: 'Cancel' }).click();
      missing = null;
      check(await stored(page, 'companion_theme') === 'midnight', 'the old theme stays');
    });
  }

  await part('missing: the Theme part of Settings', async () => {
    missing = /ThemeSection-|theme-gallery-.*css/;
    const page = await app.open({ screen: 'list' });
    await page.locator('.mobile-settings-btn:not(.mobile-new-btn)').click();
    await page.getByText(/Themes could not be loaded/).first().waitFor();
    check(await alive(page) && await page.getByText('Text Size').isVisible(), 'the rest of Settings works');
    await shot(page, 'settings');
  });

  await part('missing: the compiler', async () => {
    missing = /compile-/;
    const page = await app.open({ spec: preset('nebula') });
    check(await alive(page) && await stored(page, 'companion_theme') === 'nebula', 'starts in Midnight, the choice is kept');
    await gallery(page);
    await card(page, 'Blueprint').click();
    await dialog(page).waitFor();
    check(await alive(page), 'a tap on a card says so');
  });

  await part('missing: a scene, and the fonts', async () => {
    missing = /blackhole-|layer-/;
    const scene = await app.open({ spec: preset('event-horizon') ?? read('showpieces.json')[0] });
    check(await alive(scene) && await scene.locator('html.theme-custom').count() === 1, 'the theme without its scene');
    missing = /woff2/;
    const page = await app.open({ spec: { ...preset('paper') }, screen: 'chat' });
    await page.waitForTimeout(600);
    const box = await page.locator('.msg-bubble-user').first().evaluate((e) => ({ font: getComputedStyle(e).fontFamily, w: e.scrollWidth <= e.clientWidth + 1, h: e.getBoundingClientRect().height }));
    check(await alive(page) && box.w && box.h > 20 && /Georgia/.test(box.font), 'without font files the text is there, in a system font');
    await shot(page, 'no-font');
  });

  await part('new look every day, one file missing', async () => {
    missing = /ThemeNote-/;
    const page = await app.open({ storage: due });
    await page.waitForTimeout(1500);
    check(await alive(page) && await stored(page, 'companion_theme') === 'midnight', 'nothing happens');
  });

  for (const screen of ['approval', 'question', 'plan']) {
    await part(`back in the morning, ${screen} open`, async () => {
      const page = await app.open({ screen });
      const places = () => page.evaluate(() => [...document.querySelectorAll('.msg-approval-prompt button, .question-block button, .prompt-guard button, .plan-card button')].map((b) => Math.round(b.getBoundingClientRect().y)).join());
      await page.waitForTimeout(900);
      const before = await places();
      await page.evaluate((d) => { localStorage.setItem('companion_theme_daily', d); localStorage.setItem('companion_last_seen', '1'); document.dispatchEvent(new Event('visibilitychange')); }, due.companion_theme_daily);
      await page.waitForTimeout(1200);
      const [after, theme, bar] = [await places(), await stored(page, 'companion_theme'), await page.locator('.tb').count()];
      check(before.length > 0 && after === before && theme === 'midnight' && !bar, `theme and buttons stay where they are${after === before ? '' : ` (${before} -> ${after}, ${theme}, bar ${bar})`}`);
    });
  }

  await part('crash while a scene starts', async () => {
    const page = await app.open({ spec: preset('borealis') ?? read('showpieces.json')[1] });
    // What a killed page leaves behind.
    const note = await page.evaluate(() => localStorage.getItem('companion_scene_start'));
    check(!!note, 'a note while it starts');
    await page.waitForFunction(() => !localStorage.getItem('companion_scene_start'), null, { timeout: 20000 });
    check(true, 'gone after some good seconds');
    await page.evaluate(() => localStorage.setItem('companion_scene_start', '1 x'));
    await page.reload();
    await page.getByText('Living background stopped').first().waitFor({ timeout: 15000 });
    check(!(await page.locator('.scene-canvas').count()) && await page.locator('html.theme-custom').count() === 1, 'the next start: still picture, theme kept, said');
    await shot(page, 'after-crash');
    await page.reload();
    await page.waitForTimeout(3500);
    check(!(await page.getByText('Living background stopped').count()), 'said once');
    await page.locator('.mobile-settings-btn:not(.mobile-new-btn)').click();
    await page.getByRole('button', { name: 'Turn on' }).click();
    await page.locator('.scene-canvas').waitFor({ state: 'attached', timeout: 15000 });
    check(true, 'Settings turns it on again');
  });

  await part('an old daemon alone, then next to a new one', async () => {
    const server = (id, name, host) => ({ id, name, host, port: 1, token: 'demo', useTls: false, enabled: true, sshUser: 'demo' });
    const old = server('old', 'Attic', 'old.demo.invalid');
    const page = await app.open({ servers: [old] });
    await gallery(page);
    await page.getByRole('button', { name: 'Make one', exact: true }).click();
    await page.locator('#tg-sent', { hasText: /^(?!Asking).*Attic/ }).waitFor();
    check(await alive(page) && await page.getByRole('button', { name: 'Make three' }).isDisabled(), `says: ${(await page.locator('#tg-sent').innerText()).slice(0, 90)}`);
    const two = await app.open({ servers: [old, server('new', 'Studio', 'demo.invalid')] });
    await gallery(two);
    await two.getByRole('button', { name: 'Make one', exact: true }).click();
    await two.getByText(/Your words are sent to Anthropic/).waitFor();
    check(/on Studio/.test(await two.locator('#tg-sent').innerText()), 'the server that can do it is chosen by itself');
    await two.getByRole('textbox', { name: 'Describe it' }).fill('Rainy Tokyo at night');
    await two.getByRole('button', { name: 'Make three' }).click();
    await two.getByRole('group', { name: 'Your three themes' }).waitFor();
    check(await alive(two), 'three themes');
    await shot(two, 'two-servers');
  });
} finally {
  await app.stop();
  server.close();
  rmSync(dist, { recursive: true, force: true });
}
console.log(bad ? `${bad} wrong` : 'all right');
process.exit(bad ? 1 : 0);
