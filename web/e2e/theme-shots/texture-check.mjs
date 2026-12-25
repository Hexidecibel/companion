/**
 * Paints every texture in Chromium and compares its darkest and lightest pixel
 * with what the contrast tests assume (texturePixels in themes/__tests__/cssPairs.ts).
 * Also tries the theme lab. Usage: bin/theme-shots --textures [dir for a picture of the lab]
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '../..');
process.chdir(web);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { createServer } = await import('vite');
const server = await createServer({ root: web, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false } });
await server.listen();
const { compileTheme } = await server.ssrLoadModule('/src/themes/compile.ts');
const { TEXTURES } = await server.ssrLoadModule('/src/themes/spec.ts');
const { texturePixels } = await server.ssrLoadModule('/src/themes/__tests__/cssPairs.ts');
const { lum, parseColor } = await server.ssrLoadModule('/src/themes/__tests__/wcag.ts');

const chrome = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => existsSync(p));
const browser = await chromium.launch(chrome ? { executablePath: chrome } : {});
const page = await browser.newPage({ viewport: { width: 700, height: 700 } });
let bad = 0;
let n = 0;
for (const spec of JSON.parse(readFileSync('e2e/theme-shots/samples.json', 'utf8'))) {
  for (const texture of TEXTURES.filter((t) => t !== 'none')) {
    const { vars } = compileTheme({ ...spec, texture, textureStrength: 3 });
    const css = `background-color:${vars['--bg-primary']};background-image:${vars['--texture-image']};background-size:${vars['--texture-size']}`;
    await page.setContent('<body style="margin:0;height:100vh"></body>');
    await page.evaluate((c) => { document.body.style.cssText += c; }, css);
    const shot = (await page.screenshot()).toString('base64');
    const [lo, hi, colours] = await page.evaluate(async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
      c.drawImage(img, 0, 0);
      const d = c.getImageData(0, 0, img.width, img.height).data;
      const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const seen = new Set();
      for (let i = 0; i < d.length; i += 4) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
      const y = [...seen].map((x) => 0.2126 * lin(x >> 16) + 0.7152 * lin((x >> 8) & 255) + 0.0722 * lin(x & 255));
      return [y.reduce((a, b) => Math.min(a, b)), y.reduce((a, b) => Math.max(a, b)), seen.size];
    }, shot);
    const said = texturePixels(vars['--texture-image'], parseColor(vars['--bg-primary'])).map(lum);
    const [from, to] = [Math.min(...said), Math.max(...said)];
    // Rounding of one step in 255 is allowed, as a contrast ratio.
    const over = Math.max((hi + 0.05) / (to + 0.05), (from + 0.05) / (lo + 0.05));
    n++;
    if (over > 1.02 || colours < 2) { bad++; console.log(`${spec.id} ${texture}: painted ${lo.toFixed(4)}-${hi.toFixed(4)}, assumed ${from.toFixed(4)}-${to.toFixed(4)}, ${colours} colours`); }
  }
}
console.log(`${n} textures painted, ${bad} beyond what the tests assume`);

if (process.argv[2]) {
  mkdirSync(process.argv[2], { recursive: true });
  const fonts = [];
  page.on('request', (r) => { if (/\.woff2$/.test(r.url())) fonts.push(r.url()); });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/web/dev/theme-lab.html`, { waitUntil: 'networkidle' });
  writeFileSync(join(process.argv[2], 'theme-lab.png'), await page.screenshot({ fullPage: true }));
  // Typing a spec changes the page; hostile or broken text changes nothing.
  const bg = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg-primary'));
  const box = page.locator('#json');
  const text = await box.inputValue();
  const first = await bg();
  await box.fill(text.replace(/"bg": "[^"]+"/, '"bg": "#102030"'));
  const typed = await bg();
  await box.fill(text.replace(/"bg": "[^"]+"/, '"bg": "red;}"'));
  if (typed === first || (await bg()) !== typed) { bad++; console.log('theme lab does not follow the text:', first, typed, await bg()); }
  console.log('theme lab errors:', errors.length ? errors : 'none', 'fonts fetched:', new Set(fonts).size, [...new Set(fonts.map((f) => new URL(f).host))]);
}
await browser.close();
await server.close();
process.exit(bad ? 1 : 0);
