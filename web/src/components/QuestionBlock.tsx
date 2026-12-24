import { useState, useCallback, useEffect, useRef } from 'react';
import { Question, QuestionOption } from '../types';
import { ApprovalDetails } from './ApprovalDetails';
import { usePromptBlocked } from './PromptGuard';

/**
 * Coerce an arbitrary option shape into a QuestionOption.
 * The daemon may emit options as plain strings (numbered-choice lists parsed
 * from text), as objects with only `.label`, or as full {label, description}
 * objects. Render defensively against all of these.
 */
export function normalizeOption(opt: unknown): QuestionOption {
  if (typeof opt === 'string') {
    return { label: opt, description: '' };
  }
  if (opt && typeof opt === 'object') {
    const o = opt as Record<string, unknown>;
    const label =
      typeof o.label === 'string' ? o.label
      : typeof o.text === 'string' ? o.text
      : typeof o.value === 'string' ? o.value
      : String(o.label ?? '');
    const description = typeof o.description === 'string' ? o.description : '';
    return { label, description };
  }
  return { label: String(opt ?? ''), description: '' };
}

export function normalizeOptions(opts: unknown): QuestionOption[] {
  if (!Array.isArray(opts)) return [];
  return opts.map(normalizeOption).filter((o) => o.label.length > 0);
}

/**
 * Coerce an arbitrary question shape into a Question with normalized options.
 */
export function normalizeQuestion(q: unknown): Question {
  const obj = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>;
  return {
    question: typeof obj.question === 'string' ? obj.question : '',
    header: typeof obj.header === 'string' ? obj.header : '',
    options: normalizeOptions(obj.options),
    multiSelect: obj.multiSelect === true,
  };
}

import type { ChoiceData } from '../services/sendChoice';
export type { ChoiceData };

interface QuestionBlockProps {
  question: Question;
  onSelectOption: (label: string) => void | Promise<boolean>;
  onSelectChoice?: (choice: ChoiceData) => Promise<boolean>;
}

export function QuestionBlock({ question: rawQuestion, onSelectOption, onSelectChoice }: QuestionBlockProps) {
  const question = normalizeQuestion(rawQuestion);
  const { promptSignature, approval } = rawQuestion;
  // On an approval typed text would be keys, and its Enter the highlighted "Yes": only
  // where the daemon says text is taken.
  const allowOther = rawQuestion.allowOther === true;
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showOther, setShowOther] = useState(false);
  const [otherText, setOtherText] = useState('');
  const blockRef = useRef<HTMLDivElement>(null);
  const [sendError, setSendError] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const blocked = usePromptBlocked();
  const lastChoiceRef = useRef<ChoiceData | null>(null);

  useEffect(() => {
    if (sendError) {
      const t = setTimeout(() => setSendError(false), 5000);
      return () => clearTimeout(t);
    }
  }, [sendError]);

  const trySendChoice = useCallback(async (choice: ChoiceData) => {
    lastChoiceRef.current = choice;
    setIsSending(true);
    try {
      if (onSelectChoice) {
        const result = await onSelectChoice(choice);
        if (result === false) setSendError(true);
      }
    } catch {
      setSendError(true);
    } finally {
      setIsSending(false);
    }
  }, [onSelectChoice]);

  const handleRetry = useCallback(() => {
    setSendError(false);
    if (lastChoiceRef.current) trySendChoice(lastChoiceRef.current);
  }, [trySendChoice]);

  const handleOptionClick = useCallback((idx: number) => {
    if (question.multiSelect) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(idx)) {
          next.delete(idx);
        } else {
          next.add(idx);
        }
        return next;
      });
    } else if (onSelectChoice) {
      trySendChoice({
        selectedIndices: [idx],
        optionCount: question.options.length,
        multiSelect: false,
        // The box this card shows, by its row's label: never another box's row.
        ...(promptSignature
          ? { selectedLabels: [question.options[idx].label], expectSignature: promptSignature }
          : {}),
      });
    } else {
      onSelectOption(question.options[idx].label);
    }
  }, [question.multiSelect, question.options, promptSignature, onSelectOption, onSelectChoice, trySendChoice]);

  const handleSubmitMulti = useCallback(() => {
    if (selected.size === 0) return;
    const indices = Array.from(selected).sort((a, b) => a - b);
    if (onSelectChoice) {
      trySendChoice({
        selectedIndices: indices,
        optionCount: question.options.length,
        multiSelect: true,
        ...(promptSignature
          ? {
              selectedLabels: indices.map((i) => question.options[i].label),
              expectSignature: promptSignature,
            }
          : {}),
      });
    } else {
      const labels = indices.map(i => question.options[i].label);
      onSelectOption(labels.join(', '));
    }
  }, [selected, question.options, promptSignature, onSelectOption, onSelectChoice, trySendChoice]);

  const handleSendOther = useCallback(() => {
    const trimmed = otherText.trim();
    if (!trimmed) return;
    if (onSelectChoice) {
      trySendChoice({
        selectedIndices: [],
        optionCount: question.options.length,
        multiSelect: question.multiSelect,
        otherText: trimmed,
        ...(promptSignature ? { expectSignature: promptSignature } : {}),
      });
    } else {
      onSelectOption(trimmed);
    }
  }, [otherText, question.options.length, question.multiSelect, promptSignature, onSelectOption, onSelectChoice, trySendChoice]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (blocked) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const num = parseInt(e.key);
      if (num >= 1 && num <= question.options.length) {
        e.preventDefault();
        handleOptionClick(num - 1);
      }
      if (e.key === 'Enter' && question.multiSelect && selected.size > 0) {
        e.preventDefault();
        handleSubmitMulti();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [question.options, question.multiSelect, selected, handleOptionClick, handleSubmitMulti, blocked]);

  const showDescriptions = question.options.some(o => o.description);

  return (
    <div className="question-block" ref={blockRef}>
      {question.header && (
        <div className="question-block-header">{question.header}</div>
      )}
      {approval && <ApprovalDetails approval={approval} title={question.header !== approval.title} />}
      {question.question && (
        <div className="question-block-text">{question.question}</div>
      )}
      <div className={`question-block-options ${showDescriptions ? 'with-descriptions' : ''}`}>
        {question.options.map((opt, idx) => (
          <button
            key={opt.label}
            className={`msg-option-btn ${question.multiSelect && selected.has(idx) ? 'selected' : ''} ${showDescriptions ? 'with-desc' : ''}`}
            onClick={() => handleOptionClick(idx)}
            title={opt.description}
            disabled={isSending}
          >
            <span className="option-key-hint">{idx + 1}</span>
            <span className="option-label">{opt.label}</span>
            {showDescriptions && opt.description && (
              <span className="option-description">{opt.description}</span>
            )}
          </button>
        ))}
      </div>

      <div className="question-block-actions">
        {question.multiSelect && (
          <button
            className="question-block-submit"
            onClick={handleSubmitMulti}
            disabled={selected.size === 0 || isSending}
          >
            {isSending ? 'Sending...' : `Submit (${selected.size})`}
          </button>
        )}
        {allowOther && (
          <button
            className="question-block-other-toggle"
            onClick={() => setShowOther(!showOther)}
            disabled={isSending}
          >
            Other...
          </button>
        )}
      </div>

      {allowOther && showOther && (
        <div className="question-block-other-input">
          <input
            type="text"
            value={otherText}
            onChange={(e) => setOtherText(e.target.value)}
            placeholder="Type your response..."
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSendOther();
              }
            }}
            autoFocus
          />
          <button
            className="question-block-other-send"
            onClick={handleSendOther}
            disabled={isSending}
          >
            Send
          </button>
        </div>
      )}

      {sendError && (
        <div className="choice-send-error" onClick={handleRetry}>
          Failed to send — tap to retry
        </div>
      )}
    </div>
  );
}
