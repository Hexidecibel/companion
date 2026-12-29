/**
 * Shared URL detection patterns and helpers.
 *
 * Matches:
 *  - Full URLs with protocol: https://example.com, http://foo.bar/path
 *  - Bare IPv4 addresses (with optional port and path): 192.168.1.1, 10.0.0.1:8080/api
 *  - localhost with port (and optional path): localhost:3000, localhost:9877/ws
 *  - Hostnames with port (must contain a dot): myserver.local:8080, foo.example.com:3000/path
 *
 * Does NOT match:
 *  - Bare domains without port (too many false positives)
 *  - File paths like src/foo.ts, with or without a line number (foo.ts:42)
 */

// Individual pattern components (no capturing groups inside)
const PROTOCOL_URL = 'https?:\\/\\/[^\\s<>]+';
const BARE_IP = '\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}(?::\\d{1,5})?(?:\\/[^\\s<>]*)?';
const LOCALHOST_PORT = 'localhost:\\d{1,5}(?:\\/[^\\s<>]*)?';
/** "foo.ts:42" is a line in a file, not a host and its port. */
export const NOT_FILE_LINE = '(?![\\w.-]*\\.(?:tsx?|jsx?|[mc][jt]s|json|css|scss|html|vue|svelte|py|rs|go|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|lua|sh|sql|md|ya?ml|toml|ini|conf|xml|txt|log):\\d)';
const HOST_PORT = NOT_FILE_LINE + '[\\w.-]+\\.\\w+:\\d{1,5}(?:\\/[^\\s<>]*)?';

// Combined pattern as a single string (for embedding in larger regexes)
export const URL_PATTERN_SOURCE = `(?:${PROTOCOL_URL}|${BARE_IP}|${LOCALHOST_PORT}|${HOST_PORT})`;

// Standalone regex for finding URLs in text (global)
export const URL_RE = new RegExp(URL_PATTERN_SOURCE, 'g');

// Trailing punctuation to strip from matched URLs.
// Includes markdown emphasis characters (*, _, backtick) so that a URL coming
// from markdown like `**https://example.com**` doesn't keep the trailing `**`.
export const TRAILING_PUNCT_RE = /[.,;:!?\])*_`]+$/;

// Leading markdown emphasis / punctuation to strip from matched URLs.
const LEADING_PUNCT_RE = /^[*_`([{]+/;

/**
 * Strip leading and trailing markdown emphasis characters and punctuation from
 * a detected URL token. Used by both the linkify path and the copy path so the
 * href that gets copied/opened is the cleaned URL, not the raw matched token.
 *
 * Returns the cleaned url plus the prefix/suffix that were removed, so callers
 * that render surrounding text (linkify) can re-emit them.
 */
export function cleanUrl(raw: string): { url: string; prefix: string; suffix: string } {
  let url = raw;
  let prefix = '';
  let suffix = '';

  const leading = LEADING_PUNCT_RE.exec(url);
  if (leading) {
    prefix = leading[0];
    url = url.slice(prefix.length);
  }

  const trailing = TRAILING_PUNCT_RE.exec(url);
  if (trailing) {
    suffix = trailing[0];
    url = url.slice(0, -suffix.length);
  }

  return { url, prefix, suffix };
}

/**
 * Prepend http:// if the URL has no protocol.
 */
export function ensureProtocol(url: string): string {
  if (/^https?:\/\//.test(url)) return url;
  return `http://${url}`;
}

/**
 * Format a URL for display as a short domain label.
 * Handles URLs with or without protocol.
 */
export function formatLinkDomain(url: string): string {
  try {
    const u = new URL(ensureProtocol(url));
    const domain = u.hostname.replace(/^www\./, '');
    const hasPath = u.pathname !== '/' || u.search || u.hash;
    return hasPath ? `${domain}/\u2026` : domain;
  } catch {
    return url;
  }
}

/**
 * Extract all URLs from a text string.
 * Returns the raw matched URLs (before protocol normalization).
 */
export function extractUrls(text: string): string[] {
  const urls: string[] = [];
  const re = new RegExp(URL_PATTERN_SOURCE, 'g');
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    // [https://a.test](https://a.test) is matched as one: take both halves.
    for (const part of match[0].split('](')) {
      const { url } = cleanUrl(part);
      if (url.length > 0) {
        urls.push(url);
      }
    }
  }
  return urls;
}

/** Same link, however it was written (protocol left out, slash after the host). */
function urlKey(url: string): string {
  try {
    return new URL(ensureProtocol(url)).href;
  } catch {
    return url;
  }
}

/** Each link once, in order, without the ones in `except`. */
export function uniqueUrls(urls: string[], except: string[] = []): string[] {
  const seen = new Set(except.map(urlKey));
  return urls.filter((u) => {
    const key = urlKey(u);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Cut the middle out of a long text: links differ mostly at the end. */
function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const tail = Math.floor((max - 1) / 2);
  return `${text.slice(0, max - 1 - tail)}\u2026${text.slice(-tail)}`;
}

/** Short labels that tell the given links apart: the site and enough of the path. */
export function linkLabels(urls: string[], max = 38): string[] {
  const bare = urls.map((u) => u.replace(/^https?:\/\/(?:www\.)?/, '').replace(/^([^/]+)\/$/, '$1'));
  const labels = bare.map((b) => cutMiddle(b, max));
  const used = new Set<string>();
  return labels.map((label, i) => {
    const twins = bare.filter((b, j) => j !== i && labels[j] === label && b !== bare[i]);
    let out = label;
    if (twins.length > 0) {
      // Same start and end: show the part where they differ.
      let from = bare[i].length;
      for (const t of twins) {
        let k = 0;
        while (k < t.length && t[k] === bare[i][k]) k++;
        from = Math.min(from, k);
      }
      const host = cutMiddle(bare[i].split('/')[0], Math.floor(max / 2));
      const room = max - host.length - 3;
      const start = Math.max(0, from - 4);
      out = `${host}/\u2026${bare[i].slice(start, start + room)}\u2026`;
    }
    // Same site and path, only http and https differ (or nothing readable does).
    if (used.has(out)) out = cutMiddle(urls[i], max);
    for (let n = 2; used.has(out); n++) out = `${label} (${n})`;
    used.add(out);
    return out;
  });
}
