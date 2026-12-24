/** Auto mode in the chat: the confirmation card and the "Blocked by auto mode" row. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationHighlight, SessionSummary, ToolCall } from '../../types';
import { MessageBubble } from '../MessageBubble';
import { MessageList } from '../MessageList';
import { SessionTile } from '../mission/SessionTile';
import { hiddenEditRows } from '../review/editRows';

class Observer {
  observe() {}
  disconnect() {}
  unobserve() {}
}
vi.stubGlobal('IntersectionObserver', Observer);
vi.stubGlobal('ResizeObserver', Observer);

const NOW = 1_700_000_000_000;
const confirm = (auto: object, labels = ['Yes', 'No']): ConversationHighlight => ({
  id: 'c',
  type: 'assistant',
  content: '',
  timestamp: NOW,
  isWaitingForChoice: true,
  liveSourced: true,
  questions: [
    {
      question: 'Dangerous rm operation',
      header: 'Bash command',
      multiSelect: false,
      options: labels.map((label) => ({ label, description: '' })),
      autoConfirm: { signature: 'sig', command: 'rm -rf /tmp/x', ...auto },
    },
  ],
});

describe('confirmation card', () => {
  afterEach(() => vi.useRealTimers());

  it('shows the command and the ticking time, answers by label with the signature', async () => {
    vi.useFakeTimers({ now: NOW });
    const send = vi.fn(async () => true);
    render(<MessageBubble message={confirm({ expiresAt: NOW + 118_000 })} onSelectChoice={send} />);
    expect(screen.getByText('rm -rf /tmp/x')).toBeTruthy();
    expect(screen.getByText(/in 1:58/)).toBeTruthy();
    act(() => void vi.advanceTimersByTime(3000));
    expect(screen.getByText(/in 1:55/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'No' })));
    expect(send).toHaveBeenCalledWith({
      selectedIndices: [1],
      optionCount: 2,
      multiSelect: false,
      selectedLabels: ['No'],
      expectSignature: 'sig',
    });
    expect(screen.getByRole('button', { name: 'Yes' })).toBeDisabled();
    act(() => void vi.advanceTimersByTime(200_000));
    expect(screen.getByText(/Time is up/)).toBeTruthy();
  });

  it('a refused answer can be tried again (the chat says why: useAnswerChoice)', async () => {
    render(<MessageBubble message={confirm({})} onSelectChoice={async () => false} />);
    expect(screen.queryByText(/automatically in/)).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Yes' })));
    expect(screen.getByRole('button', { name: 'Yes' })).not.toBeDisabled();
  });

  it('a prompt only the terminal answers has no buttons, in the chat and on the tile', () => {
    const { unmount } = render(
      <MessageBubble message={confirm({ openTerminal: true }, [])} onSelectChoice={async () => true} />
    );
    expect(screen.getByText('Open terminal to answer')).toBeTruthy();
    expect(screen.getByTestId('auto-confirm-card').querySelector('button')).toBeNull();
    unmount();
    const session = {
      id: 's',
      name: 's',
      status: 'waiting',
      lastActivity: NOW,
      attention: 'needs_you',
      pendingPrompt: {
        kind: 'approval',
        question: 'Q',
        options: [],
        signature: 'sig',
        autoConfirm: { signature: 'sig', openTerminal: true },
      },
    } as unknown as SessionSummary;
    render(<SessionTile serverId="x" session={session} state="needs_you" onOpen={() => {}} />);
    expect(screen.getByText('Open terminal to answer')).toBeTruthy();
  });
});

describe('blocked row', () => {
  const tool = (id: string, over: Partial<ToolCall>): ToolCall => ({
    id,
    name: 'Bash',
    input: { command: 'git push --force origin main' },
    status: 'error',
    ...over,
  });
  const list = (hideTools: boolean) =>
    render(
      <MessageList
        highlights={[
          {
            id: 'm',
            type: 'assistant',
            content: 'Pushing.',
            timestamp: NOW,
            toolCalls: [
              tool('1', { blocked: { by: 'auto-mode', reason: 'Destructive Actions' } }),
              tool('2', { input: { command: 'make a' }, blocked: { by: 'auto-mode' } }),
              tool('3', { input: { command: 'npm test' }, status: 'completed' }),
            ],
          },
        ]}
        loading={false}
        loadingMore={false}
        hasMore={false}
        onLoadMore={() => {}}
        hideTools={hideTools}
      />
    );

  it.each([true, false])('names the action and the reason, hidden tool cards: %s', (hide) => {
    list(hide);
    const rows = screen.getAllByTestId('blocked-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Blocked by auto mode');
    expect(rows[0].textContent).toContain('Bash: git push --force origin main');
    expect(rows[0].textContent).toContain('Destructive Actions');
    expect(rows[1].textContent).toContain('No reason was given');
    expect(rows[1].textContent).toContain('/permissions');
    expect(rows[0].querySelector('button')).toBeNull();
  });

  it('a blocked edit is no edit to review', () => {
    const edit = tool('e', { name: 'Edit', blocked: { by: 'auto-mode' } });
    const m = { id: 'm', type: 'assistant', content: 'x', timestamp: 1, toolCalls: [edit] };
    expect(hiddenEditRows([m as ConversationHighlight]).size).toBe(0);
  });
});
