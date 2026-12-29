/**
 * Runs inside the page before any app code (page.addInitScript): a fake daemon
 * behind WebSocket, fixed randomness and clean storage. Self-contained on purpose.
 */
export function installMock({ storage, replies, host, keep }) {
  // The first-paint script in index.html reads localStorage, so fill it first.
  // keep: only the first time, so that a reload finds what the app saved.
  if (!keep || window.name !== 'kept') {
    localStorage.clear();
    sessionStorage.clear();
    for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
    if (keep) window.name = 'kept';
  }
  // No offline cache: the first frame must not depend on an earlier page.
  Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });

  let seed = 1;
  const next = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  Math.random = next;
  crypto.randomUUID = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(next() * 16).toString(16));

  // For scripts that change an answer while the app runs.
  window.__replies = replies;
  const unhandled = (window.__unhandled = new Set());
  const Native = window.WebSocket;
  class FakeSocket extends EventTarget {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
    readyState = 0;
    onopen = null; onmessage = null; onclose = null; onerror = null;
    constructor(url) {
      super();
      if (!String(url).includes(host)) return new Native(url);
      this.url = String(url);
      setTimeout(() => { this.readyState = 1; this.onopen?.(new Event('open')); }, 0);
    }
    send(raw) {
      const m = JSON.parse(raw);
      const reply = (type, body) => setTimeout(() => {
        if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify({ type, success: true, requestId: m.requestId, ...body }) });
      }, 0);
      if (m.type === 'ping') return reply('pong', {});
      if (m.type === 'authenticate') return reply('authenticated', { isLocal: false, gitEnabled: true, authKind: 'legacy', daemonId: 'demo' });
      if (m.type === 'subscribe') return reply('subscribed', { sessionId: m.payload?.sessionId });
      let payload = replies[m.type];
      // A daemon from before themes could be described.
      if (m.type.startsWith('theme_') && this.url.includes('//old.')) payload = undefined;
      if (m.type === 'review_get') payload = payload?.[m.payload?.view];
      if (m.type === 'check_files_exist') payload = { results: Object.fromEntries((m.payload?.paths ?? []).map((p) => [p, true])) };
      if (payload === undefined) {
        unhandled.add(m.type);
        return reply(m.type, { success: false, error: `Unknown message type: ${m.type}` });
      }
      reply(m.type, { payload, sessionId: m.payload?.sessionId });
    }
    close() { this.readyState = 3; }
  }
  window.WebSocket = FakeSocket;
}

/** Hold every animation at the same moment, finish the one-shot ones, and keep the chat at its end. */
export function freeze() {
  // The app scrolls down in several timed attempts; which one was last must not matter.
  for (const el of document.querySelectorAll('.msg-list-scroll')) el.scrollTop = el.scrollHeight;
  for (const a of document.getAnimations()) {
    try {
      const end = a.effect?.getComputedTiming().endTime;
      if (end === Infinity) {
        a.pause();
        a.currentTime = 700;
      } else {
        a.finish();
      }
    } catch {
      a.cancel();
    }
  }
}
