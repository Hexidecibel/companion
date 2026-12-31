/**
 * "Make a theme" like a person, on the real app with made-up data and a real
 * answer of the AI (no daemon, no cost): words, three cards, darker, adjust, try,
 * keep, code. At 390 px also with the height that a soft keyboard leaves.
 * Usage: bin/theme-shots --maker [dir for pictures]. Exit 1 when something is wrong.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { start, web } from './app.mjs';

const dir = process.argv[2] ? resolve(process.argv[2]) : null;
if (dir) mkdirSync(dir, { recursive: true });
const app = await start();
const paper = JSON.parse(readFileSync(join(web, 'src/themes/presets/styled.json'), 'utf8')).find((s) => s.id === 'paper');
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}`); if (!ok) bad++; };
const saved = (page) => page.evaluate(() => [localStorage.getItem('companion_theme'), JSON.parse(localStorage.getItem('companion_themes_kept') ?? '[]').length].join());

try {
  for (const [size, theme] of [['390', 'midnight'], ['1280', 'midnight'], ['390', 'paper']]) {
    console.log(`-- ${size} px, ${theme}`);
    const page = await app.open({ size, theme, spec: theme === 'paper' ? paper : null });
    const button = (name, exact = true) => page.getByRole('button', { name, exact });
    const shot = async (name) => { if (dir) { await page.waitForTimeout(900); await page.screenshot({ path: join(dir, `${name}-${size}-${theme}.png`) }); } };
    /** In the window, not covered, and no sideways scrolling. */
    const free = (locator) => locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && !!hit && el.contains(hit);
    });
    const wide = () => page.evaluate(() => [...document.querySelectorAll('.tg, .tg *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowX) && !e.matches('.tg-chips, .tg-filters, textarea')).map((e) => e.className));
    const before = await saved(page);
    await page.locator(size === '390' ? '.mobile-settings-btn:not(.mobile-new-btn)' : '.sidebar-settings-btn').click();
    await button('All themes').click();
    await page.locator('.tg-card').first().waitFor();
    check(await free(button('Make one')) && await free(button('Surprise me').last()), 'both buttons fit in the gallery');
    await shot('gallery');
    await button('Make one').click();
    const words = page.getByRole('textbox', { name: 'Describe it' });
    await page.getByText('Your words are sent to Anthropic').waitFor();
    await shot('make-empty');
    if (size === '390') {
      await words.focus();
      await page.setViewportSize({ width: 390, height: 460 });
      await words.fill('Rainy Tokyo at night');
      check(await free(words), 'with the soft keyboard: the text can be seen');
      await button('Make three').scrollIntoViewIfNeeded();
      check(await free(button('Make three')), 'with the soft keyboard: Make three can be reached');
      await shot('make-keyboard');
    } else await words.fill('Rainy Tokyo at night');
    await words.press('Enter');
    await page.getByRole('group', { name: 'Your three themes' }).waitFor();
    if (size === '390') await page.setViewportSize({ width: 390, height: 844 });
    check((await page.locator('.tg-three .tg-name').allInnerTexts()).join() === 'Neon Rain,Wet Streets,Tokyo Haze', 'three themes');
    check(!(await wide()).length, `nothing scrolls sideways ${await wide()}`);
    await button('Try again').scrollIntoViewIfNeeded();
    await shot('make-three');
    await button('Darker').click();
    await button('Undo').click();
    await button('Adjust Neon Rain').click();
    await page.getByRole('dialog', { name: 'Adjust' }).waitFor();
    await shot('adjust');
    check(!(await wide()).length, `adjust: nothing scrolls sideways ${await wide()}`);
    await button('Done').scrollIntoViewIfNeeded();
    check(await free(button('Done')), 'adjust: Done can be reached');
    await shot('adjust-end');
    await button('Done').click();
    check(await saved(page) === before, 'nothing saved so far');
    await button('See it on the app').first().click();
    await page.locator('.tb').waitFor();
    await shot('make-trying');
    check(await saved(page) === before, 'trying saves nothing');
    await button('Next').click();
    await page.locator('.tb-name', { hasText: 'Wet Streets' }).waitFor();
    await button('Back').click();
    await page.getByRole('dialog', { name: 'Make a theme' }).waitFor();
    await page.locator('.tb').waitFor({ state: 'detached' });
    await button('Keep Wet Streets').click();
    await page.getByText('Kept Wet Streets').first().waitFor();
    check(/^c-.*,1$/.test(await saved(page)), 'Keep saves it');
    // Its code, as a messenger would break it.
    await page.reload();
    await page.getByText('lighthouse').first().waitFor();
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.locator(size === '390' ? '.mobile-settings-btn:not(.mobile-new-btn)' : '.sidebar-settings-btn').click();
    await button('All themes').click();
    await button('Copy the code of Wet Streets').click();
    await shot('yours');
    const code = await page.evaluate(() => navigator.clipboard.readText());
    check(code.startsWith('cmp1:'), `code copied, ${code.length} characters`);
    await button('Make one').click();
    await page.getByRole('textbox', { name: 'Or paste a code' }).fill(`Here:\n${code.replace(/(.{40})/g, '$1\n')}`);
    await page.getByText('Wet Streets. Nothing is saved yet.').waitFor();
    await button('Keep Wet Streets').scrollIntoViewIfNeeded();
    await shot('code');
    await page.keyboard.press('Escape');
    check(await page.getByRole('dialog', { name: 'Themes' }).isVisible(), 'Escape goes back to the gallery');
    check(!page.errors.length, `no page errors ${page.errors.join(' | ')}`);
    await page.context().close();
  }
} finally {
  await app.stop();
}
console.log(bad ? `${bad} wrong` : 'all good');
process.exit(bad ? 1 : 0);
