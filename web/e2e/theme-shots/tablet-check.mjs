/**
 * Trying a theme on an iPad with a chat open. Safari gives a tapped button no focus; the chat used to
 * take it back to the message box, the bar changed its layout and the buttons slid away under the finger.
 * Usage: bin/theme-shots --tablet. Exit 1 when a tap on "Next" does nothing or the box takes the focus.
 */
import { start } from './app.mjs';

const app = await start();
let bad = 0;

async function one(label, width, height, inApp) {
  const page = await app.open({ size: 1280, flair: 'off', context: { viewport: { width, height }, hasTouch: true, isMobile: true } });
  const check = (ok, what) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'BAD '} ${label}: ${what}`); };
  await page.evaluate((native) => {
    document.addEventListener('mousedown', (e) => { if (e.target.closest('button')) { e.preventDefault(); document.activeElement?.blur(); } }, true);
    if (!native) return;
    Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)' });
    window.__TAURI_INTERNALS__ = { invoke: () => Promise.reject(new Error('mock')), transformCallback: () => 0 };
  }, inApp);
  const box = () => page.evaluate(() => document.activeElement?.classList.contains('input-bar-textarea') ?? false);
  const next = async (when) => {
    const before = await page.locator('.tb-name').textContent();
    const r = await page.getByRole('button', { name: 'Next', exact: true }).boundingBox();
    await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
    await page.waitForTimeout(600);
    check(await page.locator('.tb-name').textContent() !== before, `Next works ${when}`);
  };
  await page.locator('.sidebar-settings-btn').tap();
  await page.getByRole('button', { name: 'Surprise me' }).tap();
  await page.locator('.tb').waitFor();
  await next('on the empty dashboard');
  await page.locator('.sidebar [class*="session"]', { hasText: 'orchard' }).last().tap();
  await page.locator('.input-bar-textarea').waitFor();
  await page.waitForTimeout(300);
  if (inApp) check(!(await box()), 'opening a chat leaves the keyboard closed');
  await next('next to a chat');
  await next('again');
  if (inApp) check(!(await box()), 'the message box does not take the focus');
  await page.locator('.input-bar-textarea').tap();
  await next('right after typing');
  await page.context().close();
}

const cases = [['app, upright', 820, 1180, true], ['app, on its side', 1180, 820, true], ['browser', 1180, 820, false]];
await Promise.all(cases.map((c) => one(...c).catch((e) => { bad++; console.log(`BAD  ${c[0]}: ${String(e).split('\n')[0]}`); })));
await app.stop();
console.log(bad ? `${bad} wrong` : 'all right');
process.exit(bad ? 1 : 0);
