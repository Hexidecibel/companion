import { afterEach, describe, expect, it, vi } from 'vitest';
import { caretAtPoint, pressAt, previewText, snapshotText, tokenAt } from '../textAtPoint';

/** The token with the finger on every one of its characters, and on the caret after it. */
function pressAll(text: string, token: string, raw = false): Set<string | undefined> {
  const at = text.indexOf(token);
  const out = new Set<string | undefined>();
  for (let i = at; i <= at + token.length; i++) out.add(tokenAt(text, i, { raw })?.value);
  return out;
}

describe('tokenAt', () => {
  it.each([
    ['bare link', 'See https://site.example.test/#/edit/abc?x=1&y=2 now', 'https://site.example.test/#/edit/abc?x=1&y=2'],
    ['link in parentheses', 'It (https://site.example.test/a) works', 'https://site.example.test/a'],
    ['link and punctuation', 'Open https://site.example.test/a.', 'https://site.example.test/a'],
    ['link in quotes', 'Open "https://site.example.test/a", then', 'https://site.example.test/a'],
    ['IP and port', 'On 192.0.2.7:8080/api, ok', '192.0.2.7:8080/api'],
    ['localhost', 'On localhost:3000 now', 'localhost:3000'],
    ['email', 'Mail robin.vale+x@mail.example.test.', 'robin.vale+x@mail.example.test'],
    ['email in brackets', 'Robin <robin@example.test>', 'robin@example.test'],
    ['passcode', 'Passcode: ab12c-3de4f-5a6b7.', 'ab12c-3de4f-5a6b7'],
    ['quoted passcode', 'Use \u201cab12c-3de4f\u201d', 'ab12c-3de4f'],
    ['path with a line', 'In src/utils/foo.ts:42, there', 'src/utils/foo.ts:42'],
    ['absolute path', 'In (/srv/demo/.env).', '/srv/demo/.env'],
    ['home path', 'In ~/.demo/config.json', '~/.demo/config.json'],
    ['dot folder', "In './web/dist'", './web/dist'],
    ['flag', 'Use --no-verify, ok', '--no-verify'],
    ['image tag', 'Run nginx:alpine now', 'nginx:alpine'],
    ['word', 'Well, hello! Yes', 'hello'],
    ['apostrophe', "It doesn't matter", "doesn't"],
    ['accents', 'Le caf\u00e9 cr\u00e8me.', 'caf\u00e9'],
    ['decomposed accent', 'Le cafe\u0301 ouvert', 'cafe\u0301'],
    ['Cyrillic', '\u042d\u0442\u043e \u043f\u0440\u0438\u0432\u0435\u0442, \u0434\u0440\u0443\u0433', '\u043f\u0440\u0438\u0432\u0435\u0442'],
    ['Japanese', '\u3053\u308c\u306f\u3001\u6771\u4eac\u3067\u3059\u3002', '\u6771\u4eac\u3067\u3059'],
    ['number', 'It is 1,234.50, really', '1,234.50'],
    ['time', 'At 12:30, ok', '12:30'],
    ['value of a setting', 'Set KEY=ab-12 now', 'ab-12'],
    ['quoted value', 'Set KEY="ab-12" now', 'KEY'],
    ['base64', 'Got YWJjZA== back', 'YWJjZA=='],
    ['dunder', 'The __init__ file', '__init__'],
  ])('%s', (_, text, token) => {
    expect([...pressAll(text, token)]).toEqual([token]);
  });

  it('can open links, and only links', () => {
    expect(tokenAt('localhost:3000', 2)?.href).toBe('http://localhost:3000');
    expect(tokenAt('https://a.example.test/x', 2)?.href).toBe('https://a.example.test/x');
    expect(tokenAt('robin@example.test', 2)?.href).toBeUndefined();
  });

  it('ignores blanks, lone punctuation and emoji', () => {
    expect(tokenAt('a   b', 2)).toBeNull();
    expect(tokenAt('one - two', 4)).toBeNull();
    expect(tokenAt('ok \u{1F600} ok', 4)).toBeNull();
    expect(tokenAt('', 0)).toBeNull();
  });

  it('with markdown marks shown: code spans, bold and links', () => {
    expect([...pressAll('Run `npm run demo -- --all` now', 'npm run demo -- --all', true)]).toEqual(['npm run demo -- --all']);
    expect([...pressAll('**Robin** left', 'Robin', true)]).toEqual(['Robin']);
    expect([...pressAll('**Code:** ab12c-3de4f', 'ab12c-3de4f', true)]).toEqual(['ab12c-3de4f']);
    expect(tokenAt('[docs](https://a.example.test/b)', 12, { raw: true })?.value).toBe('https://a.example.test/b');
    expect(tokenAt('`one` and `two`', 7, { raw: true })?.value).toBe('and');
  });

  it('is quick on a huge unbroken text', () => {
    const t0 = performance.now();
    expect(tokenAt('a.'.repeat(200_000), 1000)?.value.length).toBe(400_000);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

function dom(html: string): HTMLElement {
  document.body.innerHTML = `<div id="r">${html}</div>`;
  return document.getElementById('r')!;
}
/** Puts the caret `into` characters into the nth text node that contains `find`. */
function finger(root: Element, find: string, { nth = 0, into = 1 } = {}): Element {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = walker.nextNode())) {
    const at = (n as Text).data.indexOf(find);
    if (at >= 0 && nth-- === 0) {
      const node = n;
      Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode: node, offset: at + into }) });
      return node.parentElement!;
    }
  }
  throw new Error(`no text ${find}`);
}
const press = (root: Element, find: string, o?: { nth?: number; into?: number }) => pressAt(root, finger(root, find, o), 5, 5);

afterEach(() => {
  delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
  delete (document as { caretRangeFromPoint?: unknown }).caretRangeFromPoint;
  vi.restoreAllMocks();
});

describe('snapshotText', () => {
  it('reads like the screen, with links in full', () => {
    const root = dom(
      '<h2>Title</h2><p><strong>Robin</strong> wrote\nthis</p>' +
      '<ul><li>One</li><li><a class="link-pill" href="https://a.example.test/x" title="https://a.example.test/x"><span class="link-pill-icon">^</span><span>a.example.test</span></a></li></ul>' +
      '<ol><li>First</li><li>See <a href="https://b.example.test">docs</a></li></ol>' +
      '<table><tbody><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table>' +
      '<pre class="md-code-block"><div class="md-code-header">sh<button>Copy</button></div><code>x\n  y</code></pre>',
    );
    expect(snapshotText(root).text).toBe(
      'Title\n\nRobin wrote this\n\n\u2022 One\n\u2022 https://a.example.test/x\n\n1. First\n2. See docs (https://b.example.test)\n\na\tb\nc\td\n\nx\n  y',
    );
  });
});

describe('pressAt', () => {
  it('a link gives its address, and selects it', () => {
    const root = dom('<p>Read <a href="https://a.example.test/long/path">the docs</a></p>');
    const p = press(root, 'the docs');
    expect(p.token).toMatchObject({ value: 'https://a.example.test/long/path', href: 'https://a.example.test/long/path' });
    expect(p.text.slice(p.select!.start, p.select!.end)).toBe('https://a.example.test/long/path');
  });

  it('inline code is taken whole, also over several nodes', () => {
    const root = dom('<p>Run <code><span>npm run </span><mark>demo</mark><span> "x y"</span></code> now</p>');
    expect(press(root, 'demo').token?.value).toBe('npm run demo "x y"');
  });

  it('a token over several nodes, but never into code or a link', () => {
    const root = dom('<p><span>src/</span><strong>foo</strong><span>.ts</span><code>x</code><span>tail</span></p>');
    expect(press(root, 'foo').token?.value).toBe('src/foo.ts');
    expect(press(root, 'tail').token?.value).toBe('tail');
  });

  it('selects the one that was pressed when it is there twice', () => {
    const root = dom('<p>ab-12 and <code>ab-12</code> and ab-12</p>');
    const starts = [0, 1, 2].map((nth) => {
      const p = nth === 1 ? press(root, 'ab-12', { nth: 1 }) : press(root, 'ab-12', { nth: nth ? 2 : 0, into: 2 });
      return p.select!.start;
    });
    expect(starts.slice(0, 2)).toEqual([0, 10]);
    expect(press(root, ' and ab-12', { into: 7 }).select!.start).toBe(20);
  });

  it('a file that is a link keeps its line number', () => {
    const root = dom('<p>In <span class="md-file-link" role="button" data-path="src/a.ts">src/a.ts</span><span>:42 there</span></p>');
    expect(press(root, 'src/a.ts').token?.value).toBe('src/a.ts:42');
    expect(press(root, ':42').token?.value).toBe('src/a.ts:42');
    expect(press(root, 'there').token?.value).toBe('there');
  });

  it('table cells and list items do not run together', () => {
    const root = dom('<table><tbody><tr><td>left</td><td>right</td></tr></tbody></table><ul><li>one</li><li>two</li></ul>');
    expect(press(root, 'left').token?.value).toBe('left');
    expect(press(root, 'right').token?.value).toBe('right');
    expect(press(root, 'two').token?.value).toBe('two');
  });

  it('fenced code: token, line and block', () => {
    const root = dom('<pre class="md-code-block"><div class="md-code-header"><span>sh</span></div><code>cd demo\n  npm run build --all\n</code></pre>');
    expect(press(root, 'cd demo').token?.value).toBe('cd');
    const q = press(root, 'cd demo', { into: 'cd demo\n  npm run bu'.length });
    expect(q).toMatchObject({ token: { value: 'build' }, codeLine: 'npm run build --all', codeBlock: { text: 'cd demo\n  npm run build --all\n' } });
    expect(press(root, 'sh')).toMatchObject({ token: null, codeLine: null, codeBlock: { label: 'Copy code block' } });
  });

  it('files: the line, without its number', () => {
    const line = (n: number, t: string) => `<div class="file-viewer-line"><span class="file-viewer-line-num">${n}</span><span class="file-viewer-line-content">${t}</span></div>`;
    const root = dom(line(1, 'const a = 1;') + line(2, '\n') + line(3, 'const b = 2;'));
    expect(press(root, 'const b')).toMatchObject({ token: { value: 'const' }, codeLine: 'const b = 2;', codeBlock: null });
    expect(snapshotText(root).text).toContain('const a = 1;\n\nconst b = 2;');
  });

  it('blank space gives nothing: the caret snaps to text the finger is not on', () => {
    const root = dom('<p>word</p>');
    const rects = vi.fn(() => [{ left: 100, right: 140, top: 100, bottom: 110 }]);
    Object.assign(Range.prototype, { getClientRects: rects });
    const target = finger(root, 'word');
    expect(pressAt(root, target, 300, 105).token).toBeNull();
    expect(pressAt(root, target, 105, 300).token).toBeNull();
    expect(pressAt(root, target, 120, 105).token?.value).toBe('word');
    delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
  });

  it('works without any caret lookup, and with the older one', () => {
    const root = dom('<p>word <code>a b</code></p>');
    expect(caretAtPoint(1, 1)).toBeNull();
    expect(pressAt(root, root.querySelector('p')!, 1, 1)).toMatchObject({ token: null, text: 'word a b' });
    expect(pressAt(root, root.querySelector('code')!, 1, 1).token?.value).toBe('a b');
    const node = root.querySelector('p')!.firstChild!;
    Object.assign(document, { caretRangeFromPoint: () => ({ startContainer: node, startOffset: 2 }) });
    expect(pressAt(root, root.querySelector('p')!, 1, 1).token?.value).toBe('word');
  });
});

describe('previewText', () => {
  it('one line, cut without breaking an emoji', () => {
    expect(previewText('a\n  b')).toBe('a b');
    expect(previewText('\u{1F600}'.repeat(50), 4)).toBe('\u{1F600}'.repeat(3) + '\u2026');
  });
});
