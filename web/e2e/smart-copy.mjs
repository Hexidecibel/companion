/** Smart copy in a real browser with real layout. Usage: bin/e2e-smart-copy [dir for pictures]. */
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { start, web } from './theme-shots/app.mjs';
import { FILE_PATHS, NOW } from './theme-shots/fixtures.mjs';

const dir = process.argv[2] ? resolve(process.argv[2]) : null;
if (dir) mkdirSync(dir, { recursive: true });
let bad = 0;
const check = (ok, what, got) => {
  console.log(`${ok ? 'ok  ' : 'BAD '} ${what}${ok || got === undefined ? '' : `\n       got ${JSON.stringify(got)}`}`);
  if (!ok) bad++;
};

const LONG_URL = `https://long.example.test/${'section/'.repeat(14)}end?token=abc123`;
const MAIN = `# Heading with word-one

**Robin Vale** wrote this, and it doesn't end.

- https://site.example.test/#/edit/abc123?tab=2
- \`robin@example.test\`
- Passcode \`ab12c-3de4f-5a6b7\`
- plain ab12c-3de4f-5a6b7 again
- mail vale.robin@mail.example.test, please
- **https://bold.example.test/b**
- in brackets (https://paren.example.test/p).
- the [manual](https://docs.example.test/start) here
- ${LONG_URL}
- run \`npm run demo -- --name "x y" && ls | wc\` now
- file src/utils/foo.ts:42 broke, \`lib/bar.ts:7\` too
- box at 192.0.2.7:8080/api or localhost:3000 up
- caf\u00e9, \u043f\u0440\u0438\u0432\u0435\u0442! \u6771\u4eac \u{1F600} done

> quoted q-77-x text

| Key | Value |
|---|---|
| left | cell-42-b |

\`\`\`sh
cd demo
npm run build --all
\`\`\`
`;
const LONG = Array.from({ length: 1500 }, (_, i) => `Line ${i} with \`code-${i}\` and https://l${i % 9}.example.test/${i}`).join('\n\n');
const msg = (id, type, content, over = {}) => ({ id, type, content, timestamp: NOW - 60_000 * (30 - Number(id.slice(1))), ...over });
const chat = [
  msg('m1', 'system', 'Summary with `sum-1-a` inside.', { isCompaction: true }),
  msg('m2', 'user', 'Please use https://user.example.test/one and https://user.example.test/two or code zz-9-yy.'),
  msg('m3', 'assistant', MAIN),
  msg('m4', 'system', 'Recap says rc-4-ap done.', { isRecap: true }),
  msg('m5', 'system', '/demo', { localCommand: { name: '/demo', output: 'Output has lc-5-out in it' } }),
  msg('m6', 'system', 'Task finished: nt-6-fy', { toolCalls: [{ id: 'n1', name: 'Task', input: {}, output: '/srv/demo/report.md', status: 'completed' }] }),
  msg('m7', 'user', 'Skill text with `sk-7-ll`.', { skillName: 'demo-skill' }),
  msg('m8', 'assistant', 'Tools.', { toolCalls: [
    { id: 't1', name: 'Bash', input: { command: 'cat /srv/demo/in.txt' }, output: `first line\nsecond /srv/demo/out.txt line\n${'wide-'.repeat(60)}`, status: 'pending' },
    { id: 't2', name: 'Bash', input: { command: 'curl https://blocked.example.test' }, output: '', status: 'error', blocked: { by: 'auto-mode', reason: 'Not allowed' } },
  ] }),
  msg('m9', 'assistant', '', {
    isWaitingForChoice: true, liveSourced: true, promptSignature: 'sig-1',
    options: [{ label: 'Yes', description: '' }, { label: 'No', description: '' }],
    approval: { title: 'Run a command', command: 'rm -r /srv/demo/tmp', detail: 'Needs ap-9-ok first' },
  }),
];
const extra = { get_highlights: { highlights: chat, total: chat.length, hasMore: false } };

const app = await start();
const clip = (page) => page.evaluate(() => navigator.clipboard.readText());
const labels = (page) => page.locator('.context-menu-item').allTextContents();
const selection = (page) => page.evaluate(() => getSelection().toString());
const closeMenu = async (page) => { await page.keyboard.press('Escape'); await page.locator('.context-menu').waitFor({ state: 'detached' }); };

/** Middle of the nth place where `find` is on screen, inside `scope`. */
async function place(page, find, { nth = 0, scope = '#msg-m3', part = 0.5 } = {}) {
  return page.evaluate(({ find, nth, scope, part }) => {
    const walker = document.createTreeWalker(document.querySelector(scope), NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      let at = -1;
      while ((at = n.data.indexOf(find, at + 1)) >= 0) {
        if (nth-- > 0) continue;
        const r = document.createRange();
        r.setStart(n, at);
        r.setEnd(n, at + find.length);
        n.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' });
        const box = r.getClientRects()[0];
        return { x: box.left + box.width * part, y: box.top + box.height / 2, width: box.width, top: box.top };
      }
    }
    throw new Error(`not on screen: ${find}`);
  }, { find, nth, scope, part });
}

const touch = (cdp, type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(({ x, y }) => ({ x, y })) });
async function press(page, p) {
  if (page.cdp) {
    await touch(page.cdp, 'touchStart', p);
    await page.waitForTimeout(850);
    await touch(page.cdp, 'touchEnd');
  } else {
    await page.mouse.click(p.x, p.y, { button: 'right' });
  }
  await page.waitForTimeout(60);
}
const tap = (page, p) => (page.cdp ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y));
const focused = (page) => page.evaluate(() => document.activeElement?.className ?? '');

try {
  for (const size of ['390', '1280']) {
    const phone = size === '390';
    console.log(`\n== ${size} px, ${phone ? 'touch' : 'mouse'}`);
    const page = await app.open({ size, screen: 'chat', extra, context: { permissions: ['clipboard-read', 'clipboard-write'] } });
    page.cdp = phone ? await page.context().newCDPSession(page) : null;
    const shot = async (name) => { if (dir) await page.screenshot({ path: join(dir, `${name}-${size}.png`) }); };
    await page.locator('#msg-m9').waitFor();
    await page.waitForTimeout(1500);

    const first = async (what, find, want, o) => {
      await press(page, await place(page, find, o));
      const items = await labels(page);
      const item = page.locator('.context-menu-item', { hasText: /^Copy "/ }).first();
      if (!(await item.count())) { check(false, what, items); if (items.length) await closeMenu(page); return items; }
      await item.click();
      await page.waitForTimeout(40);
      const got = await clip(page);
      check(got === want, `${what}: ${want.slice(0, 60)}`, got === want ? undefined : { got, items });
      return items;
    };

    await first('heading', 'word-one', 'word-one');
    await first('bold name: the word', 'Robin', 'Robin');
    await first('apostrophe', "doesn't", "doesn't");
    let items = await first('bare link with #, path and query', 'site.example.test', 'https://site.example.test/#/edit/abc123?tab=2');
    check(items.includes('Open Link') && items.length <= 12, 'link: can be opened, menu is short', items);
    await first('email in code', 'robin@', 'robin@example.test');
    await first('passcode in code', '3de4f', 'ab12c-3de4f-5a6b7');
    await first('passcode in plain text', '3de4f', 'ab12c-3de4f-5a6b7', { nth: 1 });
    await first('email in plain text', 'mail.example', 'vale.robin@mail.example.test');
    await first('link in bold', 'bold.example', 'https://bold.example.test/b');
    await first('link in brackets', 'paren.example', 'https://paren.example.test/p');
    await first('link with other text', 'manual', 'https://docs.example.test/start');
    await first('very long link', 'long.example', LONG_URL);
    await first('command in code', 'demo --', 'npm run demo -- --name "x y" && ls | wc');
    await first('file and line', 'foo.ts', 'src/utils/foo.ts:42');
    await first('file and line in code', 'bar.ts', 'lib/bar.ts:7');
    await first('IP and port', '192.0', 'http://192.0.2.7:8080/api');
    await first('localhost', 'localhost', 'http://localhost:3000');
    await first('accents', 'caf\u00e9', 'caf\u00e9');
    await first('Cyrillic', '\u043f\u0440\u0438', '\u043f\u0440\u0438\u0432\u0435\u0442');
    await first('Japanese', '\u6771', '\u6771\u4eac');
    await first('quote', '77', 'q-77-x');
    await first('table cell', '42-b', 'cell-42-b');
    items = await first('fenced code', 'build', 'build');
    check(items.includes('Copy line "npm run build --all"') && items.includes('Copy code block'), 'fenced code: line and block', items);
    await first('user message link', 'user.example.test', 'https://user.example.test/one', { scope: '#msg-m2' });
    await first('user message code', '9-yy', 'zz-9-yy', { scope: '#msg-m2' });
    await first('recap', '4-ap', 'rc-4-ap', { scope: '#msg-m4' });
    await first('command output', 'lc-5', 'lc-5-out', { scope: '#msg-m5' });
    await first('notification', 'nt-6', 'nt-6-fy', { scope: '#msg-m6' });
    await first('tool output', '/srv/demo/out', '/srv/demo/out.txt', { scope: '#msg-m8' });
    await first('tool input', '/srv/demo/in', '/srv/demo/in.txt', { scope: '#msg-m8' });
    await first('blocked command', 'curl', 'Bash: curl https://blocked.example.test', { scope: '#msg-m8' });
    await first('approval text', 'ap-9', 'ap-9-ok', { scope: '#msg-m9' });
    await first('approval command', '/srv/demo/tmp', '/srv/demo/tmp', { scope: '#msg-m9' });
    await tap(page, await place(page, 'demo-skill', { scope: '#msg-m7' }));
    await first('skill card', 'sk-7', 'sk-7-ll', { scope: '#msg-m7' });
    await tap(page, await place(page, 'view summary', { scope: '#msg-m1' }));
    await first('summary', 'sum-1', 'sum-1-a', { scope: '#msg-m1' });

    // Blank space: right of a short line, inside the bubble; and an emoji.
    const word = await place(page, 'done', { nth: 0 });
    for (const [what, p] of [['blank space', { x: word.x + word.width / 2 + 60, y: word.y }], ['emoji', await place(page, '\u{1F600}')]]) {
      await press(page, p);
      items = await labels(page);
      check(!items.some((l) => l.startsWith('Copy "')) && items.includes('Select text'), `${what}: no token offered`, items);
      if (what === 'emoji') await shot('menu');
      await closeMenu(page);
    }

    // Buttons that answer keep their press.
    await press(page, await place(page, 'Yes', { scope: '#msg-m9' }));
    check((await labels(page)).length === 0, 'answer button: no menu', await labels(page));

    // The menu fits.
    await press(page, await place(page, 'long.example'));
    check(await page.locator('.context-menu').evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), 'menu is inside the window');
    await shot('menu-link');
    await closeMenu(page);

    // Tap on code.
    await page.evaluate(() => { document.activeElement?.blur(); getSelection().removeAllRanges(); });
    await page.waitForTimeout(100);
    await page.waitForFunction(() => !document.querySelector('.copied-tip'));
    const codeAt = await place(page, 'demo --');
    const layout = () => page.locator('#msg-m3').evaluate((el) => el.getBoundingClientRect().height);
    const height = await layout();
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await tap(page, codeAt);
    await page.locator('.copied-tip').waitFor();
    check(await clip(page) === 'npm run demo -- --name "x y" && ls | wc', 'tap on code copies it', await clip(page));
    check(await page.locator('.copied-tip').textContent() === 'Copied' && await layout() === height, 'tap: says Copied, nothing moves');
    // With a mouse the message box always has the focus and keeps it, ready for the paste.
    check((await focused(page)).includes('input-bar') === !phone, phone ? 'tap: message box not focused' : 'tap: message box keeps the focus', await focused(page));
    await shot('tap');
    await page.locator('.copied-tip').waitFor({ state: 'detached' });

    // Scrolling and dragging do nothing.
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    if (phone) {
      const p = await place(page, 'demo --');
      await touch(page.cdp, 'touchStart', p);
      for (let i = 1; i <= 8; i++) { await touch(page.cdp, 'touchMove', { x: p.x, y: p.y - i * 12 }); await page.waitForTimeout(30); }
      await page.waitForTimeout(700);
      await touch(page.cdp, 'touchEnd');
      check((await labels(page)).length === 0 && await clip(page) === 'before', 'scrolling: no menu, no copy');
      // Sideways over a table.
      const cell = await place(page, 'cell-42');
      await touch(page.cdp, 'touchStart', cell);
      for (let i = 1; i <= 6; i++) { await touch(page.cdp, 'touchMove', { x: cell.x - i * 12, y: cell.y }); await page.waitForTimeout(30); }
      await page.waitForTimeout(700);
      await touch(page.cdp, 'touchEnd');
      check((await labels(page)).length === 0, 'sideways scrolling: no menu');
    } else {
      const a = await place(page, 'demo --');
      await page.mouse.move(a.x - 20, a.y); await page.mouse.down(); await page.mouse.move(a.x + 30, a.y, { steps: 5 }); await page.mouse.up();
      const dragged = await selection(page);
      check(dragged.length > 2 && await clip(page) === 'before', 'dragging over code selects and does not copy', dragged);
      await page.mouse.click(a.x, a.y, { button: 'right' });
      check((await labels(page)).find((l) => l.startsWith('Copy')) === 'Copy selection', 'right click on a selection offers it first', await labels(page));
      await page.getByRole('button', { name: 'Copy selection' }).click();
      await page.waitForTimeout(40);
      check(await clip(page) === dragged, 'Copy selection copies it', await clip(page));
      await page.evaluate(() => getSelection().removeAllRanges());
      const w = await place(page, 'plain');
      await page.mouse.dblclick(w.x, w.y);
      check((await selection(page)).trim() === 'plain', 'double click selects a word', await selection(page));
      const c = await place(page, 'demo --');
      await page.evaluate(() => getSelection().removeAllRanges());
      await page.mouse.dblclick(c.x - 10, c.y);
      check((await selection(page)).trim().length > 0, 'double click on code selects', await selection(page));
      await page.evaluate(() => getSelection().removeAllRanges());
    }

    // Select text: the pressed one of two equal codes.
    const sheet = page.locator('.select-text-sheet');
    const openSheet = async (find, o) => { await press(page, await place(page, find, o)); await page.getByRole('button', { name: 'Select text' }).click(); await sheet.waitFor(); await page.waitForTimeout(250); };
    await openSheet('3de4f', { nth: 1 });
    check(await selection(page) === 'ab12c-3de4f-5a6b7', 'sheet: pressed code is selected', await selection(page));
    const sel = await page.evaluate(() => {
      const r = getSelection().getRangeAt(0);
      const b = r.getBoundingClientRect();
      const body = document.querySelector('.select-text-body').getBoundingClientRect();
      return { second: r.startOffset === r.startContainer.data.lastIndexOf('ab12c-3de4f'), visible: b.top >= body.top && b.bottom <= body.bottom };
    });
    check(sel.second && sel.visible, 'sheet: the second of two, scrolled into view', sel);
    const fits = await sheet.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const body = el.querySelector('.select-text-body');
      return { inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, wraps: body.scrollWidth <= body.clientWidth,
        small: [...el.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((b) => b.height < 44 || b.width < 44).length };
    });
    check(fits.inside && fits.wraps && fits.small === 0, 'sheet: fits, long links wrap, buttons are 44 px', fits);
    await shot('sheet');
    const frozen = await page.locator('.select-text-content').textContent();
    // The conversation changes underneath (the app asks again every few seconds).
    await page.evaluate(() => { const h = window.__replies.get_highlights; h.highlights = h.highlights.map((m) => (m.id === 'm3' ? { ...m, content: 'Changed now.' } : m)); });
    const changed = await page.locator('#msg-m3', { hasText: 'Changed now.' }).waitFor({ timeout: 20000 }).then(() => true, () => false);
    check(changed, 'the message changed behind the sheet');
    check(await page.locator('.select-text-content').textContent() === frozen && await selection(page) === 'ab12c-3de4f-5a6b7', 'sheet: text and selection stay', await selection(page));
    check(!(await focused(page)).includes('input-bar'), 'sheet: message box not focused');
    await tap(page, await sheet.getByRole('button', { name: 'Copy selection' }).evaluate((b) => { const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }));
    await sheet.getByRole('button', { name: 'Copied' }).waitFor();
    check(await clip(page) === 'ab12c-3de4f-5a6b7' && await selection(page) === 'ab12c-3de4f-5a6b7', 'sheet: Copy selection, still selected', await clip(page));
    await sheet.getByRole('button', { name: 'Copy all' }).click();
    await page.waitForTimeout(60);
    check(await clip(page) === frozen, 'sheet: Copy all');
    if (phone) {
      // This browser has no long press of its own (that needs a real phone): only that nothing of ours is in its way.
      const w = await place(page, 'wrote', { scope: '.select-text-content' });
      await page.waitForTimeout(100);
      await press(page, w);
      const free = await page.locator('.select-text-content').evaluate((el) => {
        const e = (type) => el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
        return [e('touchstart'), e('touchend'), e('contextmenu'), e('selectstart'), getComputedStyle(el).userSelect].join();
      });
      check(free === 'true,true,true,true,text', 'sheet: nothing blocks the system long press', free);
      check((await labels(page)).length === 0, 'sheet: no menu of ours');
    } else {
      const w = await place(page, 'wrote', { scope: '.select-text-content' });
      await page.mouse.move(w.x - 15, w.y); await page.mouse.down(); await page.mouse.move(5, 5, { steps: 6 }); await page.mouse.up();
      check(await sheet.isVisible(), 'sheet: a drag that ends outside keeps it open');
      await page.keyboard.press('Control+a');
      check((await selection(page)) === frozen, 'sheet: Ctrl+A selects only its text');
      const header = await page.locator('.session-header').textContent();
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(100);
      check(await sheet.isVisible() && await page.locator('.session-header').textContent() === header, 'sheet: arrows do not switch the session');
    }
    await page.keyboard.press('Escape');
    check(await sheet.count() === 0, 'sheet: Escape closes');
    check(page.errors.length === 0, 'no page errors', page.errors);
    await page.context().close();

    // A very long message.
    const long = await app.open({ size, screen: 'chat', extra: { get_highlights: { highlights: [msg('m3', 'assistant', LONG)], total: 1, hasMore: false } }, context: { permissions: ['clipboard-read', 'clipboard-write'] } });
    long.cdp = phone ? await long.context().newCDPSession(long) : null;
    await long.locator('#msg-m3').waitFor();
    await long.waitForTimeout(1500);
    await press(long, await place(long, 'code-1200'));
    await long.locator('.context-menu').waitFor();
    check((await labels(long)).includes('Copy "code-1200"'), 'very long message: menu', await labels(long));
    await closeMenu(long);
    await long.waitForTimeout(1100); // no longer part of the touch
    const ms = await long.evaluate(() => {
      const el = document.querySelector('#msg-m3 code');
      const t = performance.now();
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 300 }));
      return Math.round(performance.now() - t);
    });
    check(ms > 0 && ms < 1000 && await long.locator('.context-menu').count() === 1, `very long message: opens in ${ms} ms`);
    await long.getByRole('button', { name: 'Select text' }).click();
    await long.locator('.select-text-sheet').waitFor();
    check(await long.locator('.select-text-content').evaluate((el) => el.textContent.length) > 60000, 'very long message: sheet');
    await long.context().close();
  }

  // Files, and the colours of the themes.
  for (const [screen, find, want] of [['file', 'export', 'line'], ['diff', '+', 'line']]) {
    const page = await app.open({ size: '1280', screen, storage: { companion_open_files: JSON.stringify({ 'studio:orchard': [{ path: FILE_PATHS[screen] }] }) }, context: { permissions: ['clipboard-read', 'clipboard-write'] } });
    await page.locator('.file-viewer-line-content, .file-viewer-diff-line').first().waitFor();
    await page.waitForTimeout(500);
    await press(page, await place(page, find, { scope: '.file-viewer-body' }));
    const items = await labels(page);
    check(items.some((l) => l.startsWith(`Copy ${want} "`)) && items.includes('Copy whole file'), `${screen} viewer: menu`, items);
    await page.getByRole('button', { name: 'Select text' }).click();
    const text = await page.locator('.select-text-content').textContent();
    const file = await page.evaluate(() => window.__replies.read_file.content);
    check(text.replace(/\s+$/, '') === file.replace(/\s+$/, ''), `${screen} viewer: Select text has the file as it is`, text.slice(0, 200));
    await page.context().close();
  }
  const specs = [null, ...['styled', 'showpieces'].flatMap((f) => JSON.parse(readFileSync(join(web, `src/themes/presets/${f}.json`), 'utf8')))];
  const contrastOf = (page) => page.evaluate(() => {
    const rgb = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
    const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const backing = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] > 250) return c; } return [0, 0, 0]; };
    return ['.select-text-content', '.select-text-hint', '.select-text-sheet h3', '.select-text-actions button:first-child', '.select-text-actions button:last-child'].map((s) => {
      const el = document.querySelector(s);
      if (!el) return 21;
      const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(backing(el))].sort((x, y) => y - x);
      return Number(((a + 0.05) / (b + 0.05)).toFixed(2));
    });
  });
  for (const spec of specs) {
    const page = await app.open({ size: '390', screen: 'chat', spec, extra });
    page.cdp = await page.context().newCDPSession(page);
    await page.locator('#msg-m9').waitFor();
    await page.waitForTimeout(1200);
    await press(page, await place(page, 'robin@'));
    await page.getByRole('button', { name: 'Select text' }).click();
    await page.locator('.select-text-sheet').waitFor();
    await page.waitForTimeout(250);
    const c = await contrastOf(page);
    // The blue button of the classic themes is the app's own, and stays as it is (docs/themes.md).
    check(c.every((v, i) => v >= (!spec && i === 4 ? 3 : 4.5)), `theme ${spec?.id ?? 'midnight'}: text in the sheet is readable (${Math.min(...c)}:1)`, c);
    if (dir) await page.screenshot({ path: join(dir, `theme-${spec?.id ?? 'midnight'}.png`) });
    await page.context().close();
  }
} finally {
  await app.stop();
}
console.log(bad ? `\n${bad} checks failed` : '\nall checks passed');
process.exit(bad ? 1 : 0);
