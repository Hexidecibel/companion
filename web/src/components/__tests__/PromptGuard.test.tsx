/** One prompt takes the place of another: a new card, and a tap already on its way does not count. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationHighlight, SessionSummary } from '../../types';
import { MessageBubble } from '../MessageBubble';
import { forgetShownPrompts, PromptGuard, SWAP_BLOCK_MS } from '../PromptGuard';
import { SessionTile } from '../mission/SessionTile';
import { TerminalChoiceOverlay } from '../TerminalChoiceOverlay';
import { highlightEqual, highlightsEqual } from '../../services/SessionCache';

const conn = { isConnected: vi.fn(() => true), sendRequest: vi.fn() };
vi.mock('../../services/ConnectionManager', () => ({
  connectionManager: { getConnection: () => conn },
}));
vi.mock('../babysit/BabysitBadge', () => ({ BabysitBadge: () => null }));
vi.mock('../stuck/StuckBadge', () => ({ StuckBadge: () => null }));
vi.mock('../../hooks/useStuck', () => ({ useStuckFindings: () => [] }));
class Observer {
  observe() {}
  disconnect() {}
  unobserve() {}
}
vi.stubGlobal('IntersectionObserver', Observer);

beforeEach(() => {
  vi.useFakeTimers();
  forgetShownPrompts();
  conn.sendRequest.mockReset();
});
afterEach(() => vi.useRealTimers());

const NEW = /New request: it looks like the one before/;
const options = ['Yes', 'No'].map((label) => ({ label, description: '' }));
const approval = { title: 'Bash command', command: 'touch x' };
const card = (promptSignature: string, newRequest?: boolean): ConversationHighlight => ({
  id: 'live',
  type: 'assistant',
  content: '',
  timestamp: 1,
  isWaitingForChoice: true,
  liveSourced: true,
  questions: [
    { question: 'Do you want to proceed?', header: 'Bash command', options, multiSelect: false, promptSignature, approval, newRequest },
  ],
});
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe('in the chat', () => {
  it('a look-alike says it is new, and takes no tap for a moment', async () => {
    const send = vi.fn(async () => true);
    const view = render(<MessageBubble message={card('a')} onSelectOption={() => {}} onSelectChoice={send} />);
    expect(screen.queryByText(NEW)).toBeNull();
    await act(async () => void fireEvent.click(screen.getByText('Yes')));
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ expectSignature: 'a' }));
    const before = screen.getByText('Yes');

    view.rerender(<MessageBubble message={card('b', true)} onSelectOption={() => {}} onSelectChoice={send} />);
    expect(screen.getByText(NEW)).toBeTruthy();
    expect(screen.getByText('Yes')).not.toBe(before);
    await act(async () => void fireEvent.click(screen.getByText('Yes')));
    fireEvent.keyDown(window, { key: '1' });
    await wait(SWAP_BLOCK_MS - 50);
    fireEvent.click(screen.getByText('Yes'));
    expect(send).toHaveBeenCalledTimes(1);
    await wait(60);
    await act(async () => void fireEvent.click(screen.getByText('Yes')));
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ expectSignature: 'b' }));
  });

  it('also when another bubble takes the place of the one that left', async () => {
    const send = vi.fn(async () => true);
    const first = render(<MessageBubble message={card('a')} onSelectOption={() => {}} onSelectChoice={send} />);
    first.unmount();
    await wait(300);
    render(<MessageBubble message={{ ...card('b'), id: 'other' }} onSelectOption={() => {}} onSelectChoice={send} />);
    fireEvent.click(screen.getByText('Yes'));
    expect(send).not.toHaveBeenCalled();
    await wait(SWAP_BLOCK_MS + 1);
    await act(async () => void fireEvent.click(screen.getByText('Yes')));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('the first card, and one that is only drawn again, answer at once', async () => {
    const send = vi.fn(async () => true);
    const view = render(<MessageBubble message={card('a')} onSelectOption={() => {}} onSelectChoice={send} />);
    view.rerender(<MessageBubble message={card('a')} onSelectOption={() => {}} onSelectChoice={send} />);
    await act(async () => void fireEvent.click(screen.getByText('No')));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a new signature alone is a change of the message', () => {
    expect(highlightEqual(card('a'), card('b'))).toBe(false);
    expect(highlightsEqual([card('a')], [card('b')])).toBe(false);
    expect(highlightEqual(card('a'), card('a'))).toBe(true);
    expect(highlightsEqual([card('a')], [card('a')])).toBe(true);
  });
});

it('no signature (an older daemon): no blocking', () => {
  const on = vi.fn();
  const at = (s?: string) => (
    <PromptGuard slot="x" signature={s}>
      <button onClick={on}>go</button>
    </PromptGuard>
  );
  const view = render(at());
  view.rerender(at());
  fireEvent.click(screen.getByText('go'));
  expect(on).toHaveBeenCalledTimes(1);
});

describe('on a Mission Control tile', () => {
  const session = (signature: string, newRequest?: boolean) =>
    ({
      id: 's',
      name: 's',
      projectPath: '/p',
      status: 'waiting',
      lastActivity: Date.now(),
      attention: 'needs_you',
      pendingPrompt: { kind: 'choice', question: 'Proceed?', options, signature, approval, newRequest },
    }) as unknown as SessionSummary;
  const tile = (s: SessionSummary) => (
    <SessionTile serverId="srv" session={s} now={Date.now()} onOpen={vi.fn()} />
  );

  it('an unclear outcome: the new card says so, blocks briefly, then takes a second try', async () => {
    conn.sendRequest.mockResolvedValue({ success: false, error: 'choice_unclear', payload: { message: 'The key was sent, unclear.' } });
    const view = render(tile(session('a')));
    await act(async () => void fireEvent.click(screen.getByText('Yes')));
    expect(screen.getByText('The key was sent, unclear.')).toBeTruthy();
    view.rerender(tile(session('b')));
    expect(screen.getByText('The key was sent, unclear.')).toBeTruthy();
    fireEvent.click(screen.getByText('Yes'));
    expect(conn.sendRequest).toHaveBeenCalledTimes(1);
    await wait(SWAP_BLOCK_MS + 1);
    await act(async () => void fireEvent.click(screen.getByText('Yes')));
    expect(conn.sendRequest).toHaveBeenCalledTimes(2);
  });

  it('a look-alike says it is new', () => {
    render(tile(session('b', true)));
    expect(screen.getByText(NEW)).toBeTruthy();
  });
});

it('the terminal rows: new request, and the hidden top right above Yes', () => {
  render(
    <TerminalChoiceOverlay
      prompt={{ question: 'Do you want to proceed?', options, signature: 'b', newRequest: true, approval: { ...approval, hiddenLines: 32 } }}
      onPick={vi.fn()}
      onDismiss={vi.fn()}
    />
  );
  expect(screen.getByText(NEW)).toBeTruthy();
  expect(screen.getByText(/top of this prompt is hidden: 32 lines/)).toBeTruthy();
});
