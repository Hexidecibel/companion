import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MessageList } from '../MessageList';
import type { ConversationHighlight, Question, ToolCall } from '../../types';

const END = '. You can now continue with these answers in mind.';
const food: Question = {
  question: 'Which main course?', header: 'Food', multiSelect: false,
  options: [{ label: 'Pasta', description: '' }, { label: 'Curry', description: '' }],
};
const sides: Question = {
  question: 'Which sides?', header: 'Sides', multiSelect: true,
  options: [{ label: 'Soup, hot', description: '' }, { label: 'Fries', description: '' }, { label: 'Bread', description: '' }],
};
const tool = (questions: Question[], output: string | undefined, over: Partial<ToolCall> = {}): ToolCall => ({
  id: 'toolu_1', name: 'AskUserQuestion', input: { questions }, output, status: output === undefined ? 'pending' : 'completed', ...over,
});
const asked = (t: ToolCall, over: Partial<ConversationHighlight> = {}): ConversationHighlight => ({
  id: 'q', type: 'assistant', content: 'Which main course?', timestamp: 2, toolCalls: [t], ...over,
});
const before: ConversationHighlight = { id: 'u', type: 'user', content: 'Plan a meal', timestamp: 1 };
const list = (highlights: ConversationHighlight[], hideTools = true) => (
  <MessageList highlights={highlights} loading={false} loadingMore={false} hasMore={false} onLoadMore={() => undefined} hideTools={hideTools} onSelectChoice={async () => true} onSelectOption={() => undefined} />
);
const ONE = `Your questions have been answered: "Which main course?"="Curry"${END}`;

describe('answered question in the chat', () => {
  beforeAll(() => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  });
  afterEach(cleanup);

  it.each([true, false])('reopened chat, tools hidden: %s: one card, the question once, no tool card', (hidden) => {
    const { container } = render(list([before, asked(tool([food], ONE))], hidden));
    const card = screen.getByTestId('answered-question');
    expect(screen.getAllByText('Which main course?')).toHaveLength(1);
    expect(within(card).getByText('Curry').closest('li')!.className).toContain('chosen');
    expect(within(card).getByLabelText('Chosen')).toBeTruthy();
    expect(within(card).queryByText('Pasta')).toBeNull();
    expect(container.querySelector('.tool-card, .msg-bubble-assistant')).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Show other options (1)' }));
    expect(within(card).getByText('Pasta').closest('li')!.className).not.toContain('chosen');
  });

  it('several questions and typed text', () => {
    const out = `The user answered: "Which main course?"="Tacos", "Which sides?"="Soup, hot, Fries". Read the answers carefully \u2014 they may request clarification, changes, or that you not proceed \u2014 and follow what they actually say.`;
    const { container } = render(list([asked(tool([food, sides], out))]));
    expect(screen.getByText('You typed').parentElement!.textContent).toContain('Tacos');
    expect([...container.querySelectorAll('.chosen .answered-auq-label')].map((e) => e.textContent)).toEqual(['Soup, hot', 'Fries']);
    expect(screen.getByText('Which sides?')).toBeTruthy();
  });

  it('dismissed', () => {
    render(list([asked(tool([food], "The user doesn't want to proceed with this tool use. STOP", { status: 'error', isError: true }))]));
    expect(screen.getByText('Dismissed')).toBeTruthy();
    expect(screen.queryByText('Curry')).toBeNull();
  });

  it('not readable: the recorded text, nothing marked', () => {
    const { container } = render(list([asked(tool([food], 'New format: Curry'))]));
    expect(screen.getByText('New format: Curry')).toBeTruthy();
    expect(container.querySelector('.chosen')).toBeNull();
  });

  it.each([true, false])('an invalid call is not shown, tools hidden: %s', (hidden) => {
    const { container } = render(list([before, asked(tool([food], '<tool_use_error>InputValidationError: x</tool_use_error>', { status: 'error', isError: true }))], hidden));
    expect(screen.queryByText('Which main course?')).toBeNull();
    expect(container.querySelector('#msg-q')).toBeNull();
  });

  it('live card, then the answer in its place', () => {
    const live: ConversationHighlight = {
      id: 'live-choice-x', type: 'assistant', content: food.question, timestamp: 2, isWaitingForChoice: true, liveSourced: true,
      questions: [{ ...food, live: { signature: 's', screen: 'question' } }],
    };
    const { rerender } = render(list([before, live]));
    expect(screen.getAllByText('Which main course?')).toHaveLength(1);
    // Claude Code sometimes writes the call while the box is still up.
    rerender(list([before, { ...live, toolCalls: [tool([food], undefined)] }], false));
    expect(screen.getAllByText('Which main course?')).toHaveLength(1);
    expect(document.querySelector('.tool-card')).toBeNull();
    rerender(list([before, asked(tool([food], ONE))]));
    expect(screen.queryByTestId('live-auq-card')).toBeNull();
    expect(screen.getAllByText('Which main course?')).toHaveLength(1);
    expect(screen.getByTestId('answered-question')).toBeTruthy();
  });
});
