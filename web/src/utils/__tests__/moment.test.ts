import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decisionOpen, watchTouch, whenCalm } from '../moment';

// Not through node:fs: in a page-like test that fails now and then when all tests run at once.
const SOURCES = import.meta.glob<string>('../../components/{PromptGuard,TerminalChoiceOverlay,MessageBubble,herald/HeraldActionCard}.tsx', { query: '?raw', import: 'default', eager: true });
const source = (file: string) => SOURCES[`../../components/${file}`];

const put = (html: string) => { document.body.innerHTML = html; };
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); put(''); });

describe('a moment to change something', () => {
  it('knows every card that waits for an answer', () => {
    expect(decisionOpen()).toBe(false);
    for (const html of ['<div class="prompt-guard"></div>', '<div data-decision></div>', '<div class="plan-card"><span class="tool-status-pending"></span></div>', '<div class="herald-action"></div>', '<div class="modal-overlay"></div>']) {
      put(html);
      expect(decisionOpen(), html).toBe(true);
    }
    put('<div class="plan-card"><span class="tool-status-completed"></span></div>');
    expect(decisionOpen()).toBe(false);
  });

  it('the names are the ones the components use', () => {
    const has = (file: string, text: string) => expect(source(file), `${file}: ${text}`).toContain(text);
    has('PromptGuard.tsx', '`prompt-guard$');
    has('TerminalChoiceOverlay.tsx', 'data-decision');
    has('MessageBubble.tsx', 'className="plan-card"');
    has('MessageBubble.tsx', "'tool-status-pending'");
    has('herald/HeraldActionCard.tsx', '"herald-action herald-action--echo"');
    // Approval, question, trust and auto mode in the chat are all drawn inside one PromptGuard.
    const bubble = source('MessageBubble.tsx');
    const inside = bubble.slice(bubble.indexOf('<PromptGuard slot="chat"'), bubble.indexOf('</PromptGuard>'));
    for (const card of ['<AutoConfirmCard', '<TrustPromptCard', '<LiveAuqCard', '<PendingAuqCard', '<QuestionBlock', 'msg-approval-prompt']) expect(inside).toContain(card);
  });

  it('sees the first touch, key or scroll', () => {
    for (const type of ['pointerdown', 'touchstart', 'keydown', 'wheel', 'input']) {
      const w = watchTouch();
      expect(w.touched()).toBe(false);
      document.body.dispatchEvent(new Event(type, { bubbles: true }));
      expect(w.touched(), type).toBe(true);
      w.stop();
    }
  });

  it('waits until nobody touches the app and nothing is asked', () => {
    const act = vi.fn();
    whenCalm(act, 1000);
    vi.advanceTimersByTime(900);
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(900);
    expect(act).not.toHaveBeenCalled();
    put('<div class="prompt-guard"></div>');
    vi.advanceTimersByTime(20_000);
    expect(act).not.toHaveBeenCalled();
    put('');
    vi.advanceTimersByTime(1000);
    expect(act).toHaveBeenCalledTimes(1);
    const off = whenCalm(act, 1000);
    off();
    vi.advanceTimersByTime(5000);
    expect(act).toHaveBeenCalledTimes(1);
  });
});
