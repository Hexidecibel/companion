/**
 * The theme screens on narrow phones and with large system text. Android makes all text in the app
 * bigger with the phone's own font size, whatever the app sets; here every font size is multiplied.
 * Usage: bin/theme-shots --large-text [dir for pictures]. Exit 1 when text leaves its button or box.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SHOWPIECES, start } from './app.mjs';

const dir = process.argv[2] ? resolve(process.argv[2]) : null;
if (dir) mkdirSync(dir, { recursive: true });
const app = await start();
const spec = SHOWPIECES.find((s) => s.id === 'neon-rain');
let bad = 0;

const enlarge = (page, scale) => page.evaluate((k) => {
  const all = [...document.querySelectorAll('body *')].filter((e) => !e.dataset.big);
  const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
  all.forEach((e, i) => { e.dataset.big = '1'; e.style.fontSize = `${sizes[i] * k}px`; });
}, scale);

/** Text that leaves its button, or a button that leaves the window or its section. */
const outside = (page, root) => page.evaluate((sel) => {
  const found = [];
  for (const b of document.querySelectorAll(`${sel} button, ${sel} .ts-name, ${sel} .ts-desc`)) {
    const box = b.getBoundingClientRect();
    if (!box.width || b.closest('.tg-card, .tg-chips, .tg-filters')) continue;
    const range = document.createRange();
    range.selectNodeContents(b);
    const text = range.getBoundingClientRect();
    if (text.right > box.right + 1 || text.left < box.left - 1 || text.bottom > box.bottom + 1 || box.right > innerWidth + 1 || box.left < -1) found.push(b.textContent.trim().slice(0, 30));
  }
  return found;
}, root);

async function one(width, scale) {
  const page = await app.open({ size: '390', spec, flair: 'off', context: { viewport: { width, height: 844 } } });
  const look = async (name, root) => {
    await enlarge(page, scale);
    await page.waitForTimeout(250);
    await enlarge(page, scale);
    const out = await outside(page, root);
    console.log(`${out.length ? 'BAD ' : 'ok  '} ${width} px, text x${scale}, ${name}${out.length ? `: ${out.join(' | ')}` : ''}`);
    bad += out.length;
    if (dir) await page.screenshot({ path: join(dir, `${name}-${width}-${scale}.png`) });
  };
  await page.locator('.mobile-settings-btn:not(.mobile-new-btn)').click();
  await page.locator('.ts-now').scrollIntoViewIfNeeded();
  await look('settings', '.ts-now');
  await page.getByRole('button', { name: 'All themes' }).click();
  await page.locator('.tg-card').first().waitFor();
  await look('gallery', '.tg');
  await page.locator('.tg-card').nth(7).click();
  await page.locator('.tb-buttons').waitFor();
  await look('trying', '.tb');
  await page.context().close();
}

const cases = [320, 360, 384, 412].flatMap((w) => [1, 1.15, 1.3, 1.5].map((s) => [w, s]));
await Promise.all([0, 1, 2, 3].map(async (n) => { for (let i = n; i < cases.length; i += 4) await one(...cases[i]).catch((e) => { bad++; console.log(`BAD  ${cases[i].join(' x')}: ${String(e).split('\n')[0]}`); }); }));
await app.stop();
console.log(bad ? `${bad} wrong` : 'all right');
process.exit(bad ? 1 : 0);
