/**
 * The pictures of README.md (run through bin/readme-shots): the real app with
 * the made-up data of fixtures.mjs, and one step of the setup wizard, taken by
 * bin/e2e-setup-wizard. Usage: readme-shots.mjs <out dir> [wizard picture dir]
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { start } from './app.mjs';
import { fixtures } from './fixtures.mjs';

const MAX = 250_000;
const out = resolve(process.argv[2]);
const wizard = process.argv[3] && resolve(process.argv[3]);

// Herald as on a new install: off, so nothing of it shows.
const HERALD_OFF = { displayName: 'Herald', enabled: false, off: true, model: '', busy: false, messages: [], devices: [] };

/** `only`: a selector, for a picture of just that part. `width`, `height`: another window than the screen's own. */
const SHOTS = [
  { file: 'web-desk.jpg', screen: 'question', size: 1280, dpr: 1.5 },
  { file: 'web-phone.jpg', screen: 'list', size: 390, dpr: 2 },
  { file: 'mission-control-phone.jpg', screen: 'overview', size: 390, dpr: 2 },
  { file: 'auq-card.jpg', screen: 'question', size: 1280, dpr: 2, only: '.live-auq-card' },
  { file: 'themes.jpg', screen: 'gallery', size: 1280, dpr: 1.5, width: 820, height: 800, wait: 6000 },
];

async function save(target, file, options = {}) {
  const path = join(out, file);
  for (const quality of [86, 78, 70, 60]) {
    await target.screenshot({ path, type: 'jpeg', quality, ...options });
    if (statSync(path).size <= MAX) return console.log(`${file}  ${Math.round(statSync(path).size / 1000)} KB (quality ${quality})`);
  }
  throw new Error(`${file} is larger than ${MAX} bytes`);
}

const app = await start();
try {
  for (const s of SHOTS) {
    const { get_server_summary: summary } = fixtures(s.screen, null).replies;
    const page = await app.open({
      size: s.size, screen: s.screen, dpr: s.dpr,
      extra: {
        herald_get_state: HERALD_OFF,
        get_server_summary: { ...summary, sessions: summary.sessions.map(({ latestRecap: _, ...rest }) => rest) },
      },
      ...(s.width ? { context: { viewport: { width: s.width, height: s.height } } } : {}),
    });
    await page.waitForTimeout(s.wait ?? 2500); // fonts, entrance animations, theme pictures
    if (await page.locator('.herald-launcher').count()) throw new Error(`${s.file}: Herald shows although it is off`);
    if (page.errors.length) throw new Error(`${s.file}: ${page.errors.join('; ')}`);
    await save(s.only ? page.locator(s.only).first() : page, s.file);
    await page.context().close();
  }
  if (wizard) {
    const png = readdirSync(wizard).find((f) => /^\d+-projects-desktop\.png$/.test(f));
    if (!png) throw new Error(`no picture of the Projects step in ${wizard}`);
    const page = await app.browser.newPage({ viewport: { width: 1366, height: 900 } });
    await page.setContent(`<body style="margin:0"><img src="data:image/png;base64,${readFileSync(join(wizard, png)).toString('base64')}">`);
    await page.locator('img').evaluate((img) => img.decode());
    await save(page, 'setup-wizard.jpg');
  }
} finally {
  await app.stop();
}
