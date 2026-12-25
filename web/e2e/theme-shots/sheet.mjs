/**
 * Contact sheets of themes, for judging taste. Usage:
 *   bin/theme-shots --sheet <out.png> [--presets | --like <preset>] [--seed 1] [--count 120] [--per 30] [--cols 5] [--filter neon,dark] [--width 1250]
 *   bin/theme-shots --sheet <out.png> --described <answers.json>   (from daemon/scripts/theme-probe.js)
 * Writes <out>-1.png, <out>-2.png ... (--per themes each, big enough to judge) and all of them together in <out>.png.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  presets: { type: 'boolean' }, like: { type: 'string' }, seed: { type: 'string', default: '1' }, count: { type: 'string', default: '120' }, per: { type: 'string', default: '30' },
  cols: { type: 'string', default: '5' }, filter: { type: 'string' }, width: { type: 'string', default: '1250' }, described: { type: 'string' },
} });
const out = resolve(positionals[0] ?? 'sheet.png').replace(/\.png$/, '');
const described = o.described && JSON.parse(readFileSync(resolve(o.described), 'utf8'));
const web = join(dirname(fileURLToPath(import.meta.url)), '../..');
process.chdir(web);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { createServer } = await import('vite');
const server = await createServer({ root: web, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } });
await server.listen();
const chrome = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => existsSync(p));
const browser = await chromium.launch(chrome ? { executablePath: chrome } : {});
try {
  const page = await browser.newPage({ viewport: { width: Number(o.width), height: 900 } });
  const shot = async (params, path) => {
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/web/dev/theme-sheet.html?${params}`);
    await page.waitForFunction(() => document.querySelectorAll('.tc').length > 0 && !document.querySelector('.tc--wait'), null, { timeout: 60000 });
    await page.evaluate(() => document.fonts.ready);
    // Scenes are drawn one after another, when the page is idle.
    await page.waitForFunction(() => [...document.querySelectorAll('.tc--scene')].every((c) => c.style.backgroundImage.startsWith('url(')), null, { timeout: 30000 }).catch(() => console.log('some scenes are missing'));
    await page.screenshot({ path, fullPage: true });
    console.log(path);
  };
  const more = `${o.filter ? `&filter=${o.filter}` : ''}`;
  if (described) {
    await page.setViewportSize({ width: described.length > 1 ? 1960 : 980, height: 900 });
    await page.addInitScript((d) => { window.__described = d; }, described);
    await shot('described', `${out}.png`);
  } else if (o.presets) await shot(`presets&cols=${o.cols}`, `${out}.png`);
  else if (o.like) await shot(`like=${o.like}&count=${o.per}&cols=${o.cols}`, `${out}.png`);
  else {
    const [count, per] = [Number(o.count), Number(o.per)];
    for (let i = 0; i * per < count; i++) await shot(`seed=${o.seed}&from=${i * per}&count=${Math.min(per, count - i * per)}&cols=${o.cols}${more}`, `${out}-${i + 1}.png`);
    await page.setViewportSize({ width: 2400, height: 900 });
    await shot(`seed=${o.seed}&count=${count}&cols=12${more}`, `${out}.png`);
  }
} finally {
  await browser.close();
  await server.close();
}
