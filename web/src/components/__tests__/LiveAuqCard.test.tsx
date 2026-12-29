import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { LiveAuqCard } from '../LiveAuqCard';
import { MessageBubble } from '../MessageBubble';
import type { ConversationHighlight, Question } from '../../types';

const LONG =
  'Rewrite the whole persistence layer on top of the new storage engine, migrating every table and keeping the old reader around for a release';

const single: Question = {
  question: 'Which drink?',
  header: 'Drink',
  multiSelect: false,
  options: [
    { label: 'Water', description: '' },
    { label: LONG, description: 'x'.repeat(200) },
  ],
  live: {
    signature: 'sig-1',
    screen: 'question',
    questionIndex: 2,
    questionCount: 3,
    tabs: [
      { label: 'Food', answered: true },
      { label: 'Sides', answered: true },
      { label: 'Drink', answered: false },
    ],
    allowOther: true,
  },
};

const multi: Question = {
  question: 'Which sides?',
  header: 'Sides',
  multiSelect: true,
  options: [
    { label: 'Salad', description: '', selected: true },
    { label: 'Soup', description: '', selected: false },
    { label: 'Fries', description: '', selected: false },
  ],
  live: { signature: 'sig-2', screen: 'question', allowOther: true, submitRow: 'Submit' },
};

const review: Question = {
  question: 'Review your answers',
  header: '',
  multiSelect: false,
  options: [
    { label: 'Submit answers', description: '' },
    { label: 'Cancel', description: '' },
  ],
  live: {
    signature: 'sig-3',
    screen: 'review',
    questionIndex: 3,
    questionCount: 3,
    review: [
      { question: 'Which main course?', answer: 'Curry' },
      { question: 'Which sides?', answer: 'Soup, Fries' },
    ],
    incomplete: true,
  },
};

describe('LiveAuqCard', () => {
  afterEach(cleanup);

  it('shows progress, answered tabs, the full long label and Back', () => {
    render(<LiveAuqCard question={single} onSelectChoice={async () => true} />);
    expect(screen.getByText('Question 3 of 3')).toBeTruthy();
    expect(screen.getByText(LONG)).toBeTruthy();
    expect(screen.getByText(/show more/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  });

  it('single select: one tap sends the index, label and signature, then stays disabled', async () => {
    const onSelectChoice = vi.fn(async () => true);
    render(<LiveAuqCard question={single} onSelectChoice={onSelectChoice} />);
    fireEvent.click(screen.getByText('Water'));
    expect(onSelectChoice).toHaveBeenCalledWith({
      selectedIndices: [0],
      optionCount: 2,
      multiSelect: false,
      selectedLabels: ['Water'],
      expectSignature: 'sig-1',
    });
    await waitFor(() => expect((screen.getByText('Water').closest('button') as HTMLButtonElement).disabled).toBe(true));
  });

  it('Back navigates; Other sends the typed text', () => {
    const onSelectChoice = vi.fn(async () => true);
    render(<LiveAuqCard question={single} onSelectChoice={onSelectChoice} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onSelectChoice).toHaveBeenLastCalledWith(expect.objectContaining({ navigate: 'back', expectSignature: 'sig-1' }));
  });

  it('Other: typed text goes as otherText', () => {
    const onSelectChoice = vi.fn(async () => true);
    render(<LiveAuqCard question={single} onSelectChoice={onSelectChoice} />);
    fireEvent.change(screen.getByPlaceholderText(/type your own/), { target: { value: ' Tacos ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSelectChoice).toHaveBeenCalledWith(
      expect.objectContaining({ selectedIndices: [], otherText: 'Tacos', expectSignature: 'sig-1' })
    );
  });

  it('multi select: starts from the terminal checks, toggles locally, sends only on Submit', () => {
    const onSelectChoice = vi.fn(async () => true);
    render(<LiveAuqCard question={multi} onSelectChoice={onSelectChoice} />);
    const boxes = screen.getAllByRole('checkbox', { checked: true });
    expect(boxes.length).toBe(1);
    fireEvent.click(screen.getByText('Fries'));
    expect(onSelectChoice).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(onSelectChoice).toHaveBeenCalledWith({
      selectedIndices: [0, 2],
      optionCount: 3,
      multiSelect: true,
      selectedLabels: ['Salad', 'Fries'],
      submit: true,
      expectSignature: 'sig-2',
    });
  });

  it('review: answers, incomplete warning, Submit and Cancel are explicit', () => {
    const onSelectChoice = vi.fn(async () => true);
    render(<LiveAuqCard question={review} onSelectChoice={onSelectChoice} />);
    expect(screen.getByText('Soup, Fries')).toBeTruthy();
    expect(screen.getByText(/Not every question/)).toBeTruthy();
    expect(onSelectChoice).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(onSelectChoice).toHaveBeenCalledWith(
      expect.objectContaining({ selectedIndices: [0], submit: true, expectSignature: 'sig-3' })
    );
  });

  describe('Skip', () => {
    const many = (over: Partial<Question['live']> = {}, checked = false): Question => ({
      ...multi,
      options: multi.options.map((o, i) => ({ ...o, selected: checked && i === 0 })),
      live: { ...multi.live!, submitRow: 'Next', questionIndex: 1, questionCount: 3, ...over },
    });

    it('nothing checked, several questions: moves on without an answer', () => {
      const onSelectChoice = vi.fn(async () => true);
      render(<LiveAuqCard question={many()} onSelectChoice={onSelectChoice} />);
      expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
      expect(onSelectChoice).toHaveBeenCalledWith({
        selectedIndices: [], optionCount: 0, multiSelect: false, navigate: 'next', expectSignature: 'sig-2',
      });
    });

    it('becomes Next once something is checked or typed', () => {
      render(<LiveAuqCard question={many()} onSelectChoice={async () => true} />);
      fireEvent.click(screen.getByText('Fries'));
      expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
      expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('not when the terminal still holds an answer: it would be kept', () => {
      render(<LiveAuqCard question={many({}, true)} onSelectChoice={async () => true} />);
      fireEvent.click(screen.getByText('Salad'));
      expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
      expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
      cleanup();
      render(<LiveAuqCard question={many({ otherText: 'x', otherChecked: true })} onSelectChoice={async () => true} />);
      fireEvent.click(screen.getByRole('checkbox', { name: 'Other' }));
      expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    });

    it('not for a single question', () => {
      render(<LiveAuqCard question={many({ questionCount: undefined, questionIndex: undefined })} onSelectChoice={async () => true} />);
      expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    });
  });

  it('a refused answer re-enables the card and says why', async () => {
    render(<LiveAuqCard question={single} onSelectChoice={async () => false} />);
    fireEvent.click(screen.getByText('Water'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect((screen.getByText('Water').closest('button') as HTMLButtonElement).disabled).toBe(false);
  });

  it('MessageBubble renders the live card for a live question', () => {
    const message: ConversationHighlight = {
      id: 'live',
      type: 'assistant',
      content: 'Which drink?',
      timestamp: 1,
      isWaitingForChoice: true,
      questions: [single],
    };
    render(<MessageBubble message={message} onSelectChoice={async () => true} onSelectOption={() => undefined} />);
    expect(screen.getByTestId('live-auq-card')).toBeTruthy();
  });

  it('MessageBubble: a transcript AUQ without live state never types labels via send_input', () => {
    const plain = (q: Question): Question => {
      const { live: _live, ...rest } = q;
      return rest;
    };
    const message: ConversationHighlight = {
      id: 'transcript',
      type: 'assistant',
      content: 'Which drink?',
      timestamp: 1,
      isWaitingForChoice: true,
      questions: [plain(single), { ...plain(single), question: 'Which food?', header: 'Food' }],
    };
    const onSelectOption = vi.fn();
    const onSelectChoice = vi.fn(async () => true);
    render(<MessageBubble message={message} onSelectChoice={onSelectChoice} onSelectOption={onSelectOption} />);
    expect(screen.getByTestId('pending-auq-card')).toBeTruthy();
    expect(screen.queryByTestId('live-auq-card')).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/answer it in the terminal/);
    // read-only: the option labels are shown but are not buttons
    fireEvent.click(screen.getAllByText('Water')[0]);
    expect(screen.queryByRole('button', { name: /Water/ })).toBeNull();
    expect(onSelectOption).not.toHaveBeenCalled();
    expect(onSelectChoice).not.toHaveBeenCalled();
  });

  it('MessageBubble: a single transcript AUQ without live state is read-only too', () => {
    const { live: _live, ...q } = single;
    const message: ConversationHighlight = {
      id: 'transcript-1',
      type: 'assistant',
      content: 'Which drink?',
      timestamp: 1,
      isWaitingForChoice: true,
      questions: [q],
    };
    const onSelectOption = vi.fn();
    render(<MessageBubble message={message} onSelectChoice={async () => true} onSelectOption={onSelectOption} />);
    expect(screen.getByTestId('pending-auq-card')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Water/ })).toBeNull();
  });
});
