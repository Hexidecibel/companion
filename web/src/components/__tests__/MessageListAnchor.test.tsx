import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MessageList } from '../MessageList';
import type { ConversationHighlight } from '../../types';

/** A phone's list with a real height, end and position; `observed()` is what the browser calls after scroll events. */
let observers: Array<() => void> = [];
const size = { height: 600, content: 2000 };
const width = window.innerWidth;

beforeEach(() => {
  observers = [];
  Object.assign(size, { height: 600, content: 2000 });
  window.innerWidth = 390;
  vi.stubGlobal('ResizeObserver', class {
    constructor(private cb: (e: unknown[]) => void) {}
    private run = () => this.cb([{ contentRect: { height: size.height } }]);
    observe() { observers.push(this.run); }
    unobserve() {}
    disconnect() { observers = observers.filter((o) => o !== this.run); }
  });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollTo = vi.fn() as never;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.innerWidth = width; });

function open(top: number) {
  const highlights: ConversationHighlight[] = [1, 2, 3].map((n) => ({ id: `m${n}`, type: 'assistant', content: `Pier ${n}`, timestamp: n }));
  const { container } = render(<MessageList highlights={highlights} loading={false} loadingMore={false} hasMore={false} onLoadMore={() => {}} onSelectOption={async () => true} sessionId="s" />);
  const el = container.querySelector<HTMLElement>('.msg-list-scroll')!;
  let at = top;
  Object.defineProperty(el, 'clientHeight', { get: () => size.height });
  Object.defineProperty(el, 'scrollHeight', { get: () => size.content });
  Object.defineProperty(el, 'scrollTop', { get: () => at, set: (v: number) => { at = Math.max(0, Math.min(v, size.content - size.height)); } });
  const observed = () => act(() => { for (const o of [...observers]) o(); });
  observed();
  at = top;
  fireEvent.scroll(el);
  // Not right after the list went to its end by itself.
  vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
  return { el, observed };
}

describe('phone: the last lines stay when the list changes its height', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([['a taller message box', 580], ['the keyboard', 256]])('%s', (_what, height) => {
    const { el, observed } = open(1400);
    size.height = height;
    observed();
    expect(el.scrollTop).toBe(2000 - height);
  });

  it.each([['a taller message box', 580], ['the keyboard', 256]])('%s, with a scroll event in the same frame', (_what, height) => {
    const { el, observed } = open(1400);
    size.height = height;
    fireEvent.scroll(el);
    observed();
    expect(el.scrollTop).toBe(2000 - height);
  });

  it('further up nothing moves', () => {
    const { el, observed } = open(300);
    size.height = 256;
    fireEvent.scroll(el);
    observed();
    expect(el.scrollTop).toBe(300);
  });
});
