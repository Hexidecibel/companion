/** Answering a tool approval from the chat: the real rows, and a plain message when refused. */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationHighlight } from '../../types';
import { useAnswerChoice } from '../../hooks/useAnswerChoice';
import { MessageBubble } from '../MessageBubble';
import { AutoConfirmCard } from '../AutoConfirmCard';
import { QuestionBlock } from '../QuestionBlock';
import { RunAnywayBanner } from '../RunAnywayBanner';

const conn = { isConnected: vi.fn(() => true), sendRequest: vi.fn() };
vi.mock('../../services/ConnectionManager', () => ({
  connectionManager: { getConnection: () => conn },
}));

class Observer {
  observe() {}
  disconnect() {}
  unobserve() {}
}
vi.stubGlobal('IntersectionObserver', Observer);

const card = (labels: string[], over: Partial<ConversationHighlight> = {}): ConversationHighlight => ({
  id: 'a1',
  type: 'assistant',
  content: '',
  timestamp: 1,
  isWaitingForChoice: true,
  options: labels.map((label, i) => ({ label, description: i ? '' : 'Approve: Run: touch a' })),
  ...over,
});

describe('approval card', () => {
  it('on-screen rows keep their words and are answered by label and signature', () => {
    const send = vi.fn(async () => true);
    const rows = ['Yes', 'Yes, and always allow access to tmp/', 'No'];
    render(
      <MessageBubble message={card(rows, { liveSourced: true, promptSignature: 'sig' })} onSelectChoice={send} />
    );
    for (const name of rows) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.getByText('Approve: Run: touch a')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: rows[1] }));
    expect(send).toHaveBeenCalledWith({
      selectedIndices: [1],
      optionCount: 3,
      multiSelect: false,
      selectedLabels: [rows[1]],
      expectSignature: 'sig',
    });
  });

  it('the guess from the transcript keeps Approve / Always Allow / Reject', () => {
    render(
      <MessageBubble
        message={card(['yes', "yes, and don't ask again for this session", 'no'])}
        onSelectChoice={async () => true}
      />
    );
    for (const name of ['Approve', 'Always Allow', 'Reject'])
      expect(screen.getByRole('button', { name })).toBeTruthy();
  });

  it('a live box before the transcript knows the tool: label and signature too', async () => {
    const send = vi.fn(async () => true);
    const options = ['Yes', 'No'].map((label) => ({ label, description: '' }));
    const q = { question: 'Do you want to proceed?', header: '', options, multiSelect: false };
    render(
      <QuestionBlock question={{ ...q, promptSignature: 'bare' }} onSelectOption={() => {}} onSelectChoice={send} />
    );
    await act(async () => fireEvent.click(screen.getByText('No')));
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ selectedLabels: ['No'], expectSignature: 'bare' })
    );
  });
});

describe('what is approved', () => {
  const approval = { title: 'Bash command', detail: 'Clean up', command: 'rm -rf ~/work' };
  const q = {
    question: 'Do you want to proceed?',
    header: 'Bash command',
    options: ['Yes', 'No'].map((label) => ({ label, description: '' })),
    multiSelect: false,
    promptSignature: 'sig',
    approval,
  };

  it('is on the card, in both places an approval shows up', () => {
    const block = render(<QuestionBlock question={q} onSelectOption={() => {}} onSelectChoice={vi.fn()} />);
    expect(screen.getByText('rm -rf ~/work')).toBeTruthy();
    expect(screen.getByText('Clean up')).toBeTruthy();
    block.unmount();
    render(
      <MessageBubble
        message={card(['Yes', 'No'], { liveSourced: true, promptSignature: 'sig', approval: { ...approval, clipped: true } })}
        onSelectChoice={vi.fn()}
      />
    );
    expect(screen.getByText('rm -rf ~/work')).toBeTruthy();
    // What the box says, not the transcript's guess at it.
    expect(screen.queryByText('Approve: Run: touch a')).toBeNull();
    expect(screen.getByText(/Not all of it is shown/)).toBeTruthy();
  });

  it('takes no free text; a prompt that says so does, with its signature', async () => {
    const send = vi.fn(async () => true);
    const block = render(<QuestionBlock question={q} onSelectOption={() => {}} onSelectChoice={send} />);
    expect(screen.queryByText('Other...')).toBeNull();
    block.unmount();
    render(<QuestionBlock question={{ ...q, allowOther: true }} onSelectOption={() => {}} onSelectChoice={send} />);
    fireEvent.click(screen.getByText('Other...'));
    fireEvent.change(screen.getByPlaceholderText('Type your response...'), { target: { value: 'use trash' } });
    await act(async () => fireEvent.click(screen.getByText('Send')));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ otherText: 'use trash', expectSignature: 'sig' }));
  });

  it('several checked rows go with the signature too', async () => {
    const send = vi.fn(async () => true);
    render(<QuestionBlock question={{ ...q, multiSelect: true }} onSelectOption={() => {}} onSelectChoice={send} />);
    fireEvent.click(screen.getByText('Yes'));
    await act(async () => fireEvent.click(screen.getByText('Submit (1)')));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ selectedLabels: ['Yes'], expectSignature: 'sig' }));
  });

  it('nothing answers a box by position: no "Approve all", no buttons of its own on a plan', () => {
    const tool = (id: string, name: string) => ({ id, name, input: { plan: 'x', command: id }, status: 'pending' as const });
    render(
      <MessageBubble
        message={card(['Yes, and bypass permissions', 'No, keep planning'], {
          liveSourced: true,
          promptSignature: 'sig',
          toolCalls: [tool('1', 'Bash'), tool('2', 'Bash'), tool('3', 'ExitPlanMode')],
        })}
        onSelectChoice={vi.fn()}
      />
    );
    expect(screen.getByText('Plan Ready')).toBeTruthy();
    for (const name of [/Approve all/, /^Approve$/, /^Reject$/]) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.getByRole('button', { name: 'No, keep planning' })).toBeTruthy();
  });

  it.each([
    ['question', 'Question'],
    ['approval', 'Approval'],
    [undefined, 'Auto mode'],
  ] as const)('a box that cannot be read (%s) says where to answer', (source, chip) => {
    const send = vi.fn(async () => true);
    const autoConfirm = { signature: 's', openTerminal: true, ...(source ? { source } : {}) };
    render(<AutoConfirmCard question={{ ...q, options: [], autoConfirm }} onSelectChoice={send} />);
    expect(screen.getByText(chip)).toBeTruthy();
    expect(screen.getByText('Open terminal to answer')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('useAnswerChoice', () => {
  const choice = { selectedIndices: [0], optionCount: 2, multiSelect: false };
  const refresh = vi.fn();
  const run = async () => {
    const h = renderHook(() => useAnswerChoice('srv', 'sess', undefined, refresh));
    let ok: boolean | undefined;
    await act(async () => void (ok = await h.result.current.answer(choice)));
    return [ok, h.result.current.notice];
  };
  beforeEach(() => {
    refresh.mockClear();
    conn.isConnected.mockReturnValue(true);
  });

  it('given: no message, no refetch', async () => {
    conn.sendRequest.mockResolvedValue({ success: true });
    expect(await run()).toEqual([true, null]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    [{ error: 'stale_prompt', payload: { message: 'Not answered: "x" is gone.' } }, /^Not answered: "x"/],
    [{ error: 'stale_prompt' }, /changed or is gone/],
    [{ error: 'prompt_gone', payload: { message: 'raw' } }, /changed or is gone/],
    [{ error: 'Failed to send choice to session', payload: { message: 'No pane.' } }, /^Not answered: No pane/],
    [{ error: 'refused', payload: { message: 'Not answered: a text field is open.' } }, /^Not answered: a text field is open\.$/],
    [{ error: 'choice_unclear', payload: { message: 'The key was sent, unclear.' } }, /^The key was sent, unclear\.$/],
    [{ error: 'tmux_session_not_found' }, /could not be reached/],
  ])('refused %j: says so and refreshes', async (r, text) => {
    conn.sendRequest.mockResolvedValue({ success: false, ...r });
    expect(await run()).toEqual([false, expect.stringMatching(text)]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('no reply and no connection are told apart', async () => {
    conn.sendRequest.mockRejectedValue(new Error('Request timeout'));
    expect((await run())[1]).toMatch(/Check the terminal/);
    conn.isConnected.mockReturnValue(false);
    expect((await run())[1]).toMatch(/not connected/);
  });
});

it('"Run anyway?" is only told: no buttons', () => {
  render(<RunAnywayBanner notice={{ command: 'git push --force' }} />);
  const el = screen.getByTestId('run-anyway-banner');
  expect(el.textContent).toContain('Auto mode blocked this. Open the terminal to allow it');
  expect(el.textContent).toContain('git push --force');
  expect(el.querySelector('button')).toBeNull();
});
