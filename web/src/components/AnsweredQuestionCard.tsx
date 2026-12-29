/**
 * An AskUserQuestion that is over: the questions and what the user answered.
 * Shown whether tool cards are hidden or not, in the place of the live card.
 */
import { useState, type ReactNode } from 'react';
import type { Question } from '../types';
import type { AuqAnswer, AuqRecord } from '../utils/auqAnswers';
import { CopyArea } from './CopyArea';
import type { ContextMenuEntry } from './ContextMenu';

type Shown = Exclude<AuqRecord, { kind: 'invalid' }>;

const NOT_ANSWERED = 'Not answered';
const DISMISSED = 'Dismissed';

function answerText(q: Question, a: AuqAnswer): string {
  if (a.kind === 'none') return NOT_ANSWERED;
  if (a.kind !== 'chosen') return a.text;
  const labels = a.indices.map((i) => q.options[i].label).join('\n');
  return a.note ? `${labels}\nNote: ${a.note}` : labels;
}

/** The card as plain text, for "Copy question and answer". */
export function recordText(record: Shown): string {
  if (record.kind === 'answered')
    return record.items.map(({ question, answer }) => `${question.question}\n${answerText(question, answer)}`).join('\n\n');
  const asked = record.questions.map((q) => q.question);
  return [...asked, ...(record.kind === 'raw' ? [record.text] : [DISMISSED, ...(record.said ? [record.said] : [])])].join('\n\n');
}

function Asked({ question }: { question: Question }) {
  return (
    <>
      {question.header && <div className="answered-auq-header">{question.header}</div>}
      <div className="answered-auq-question">{question.question}</div>
    </>
  );
}

function OwnText({ label, text }: { label: string; text: string }) {
  return (
    <div className="answered-auq-own">
      <span className="answered-auq-own-label">{label}</span>
      <span className="answered-auq-own-text">{text}</span>
    </div>
  );
}

function Answer({ question, answer, all }: { question: Question; answer: AuqAnswer; all: boolean }) {
  const chosen = answer.kind === 'chosen' ? answer.indices : [];
  return (
    <>
      {(all || chosen.length > 0) && (
        <ul className="answered-auq-options">
          {question.options.map((o, i) => {
            const on = chosen.includes(i);
            if (!on && !all) return null;
            return (
              <li key={i} className={`answered-auq-option${on ? ' chosen' : ''}`}>
                <span className="answered-auq-mark" {...(on ? { role: 'img', 'aria-label': 'Chosen' } : {})}>{on ? '\u2713' : ''}</span>
                <span className="answered-auq-label">{o.label}</span>
              </li>
            );
          })}
        </ul>
      )}
      {answer.kind === 'typed' && <OwnText label="You typed" text={answer.text} />}
      {answer.kind === 'text' && <OwnText label="Your answer, as recorded" text={answer.text} />}
      {answer.kind === 'chosen' && answer.note && <OwnText label="Your note" text={answer.note} />}
      {answer.kind === 'none' && <div className="answered-auq-none">{NOT_ANSWERED}</div>}
    </>
  );
}

interface Props {
  record: Shown;
  time?: number;
  extra?: ContextMenuEntry[];
  bookmarked?: boolean;
  /** The sent time. */
  children?: ReactNode;
}

export function AnsweredQuestionCard({ record, time, extra, bookmarked, children }: Props) {
  const [all, setAll] = useState(false);
  const others =
    record.kind === 'answered'
      ? record.items.reduce((n, { question, answer }) => n + question.options.length - (answer.kind === 'chosen' ? answer.indices.length : 0), 0)
      : 0;

  return (
    <CopyArea
      className={`answered-auq${bookmarked ? ' msg-bubble-bookmarked' : ''}`}
      content={recordText(record)}
      copyLabel={record.kind === 'answered' ? 'Copy question and answer' : 'Copy all'}
      links
      time={time}
      extra={extra}
    >
      <div className="answered-auq-body" data-testid="answered-question">
        {record.kind === 'answered'
          ? record.items.map(({ question, answer }, i) => (
              <div key={i} className="answered-auq-item">
                <Asked question={question} />
                <Answer question={question} answer={answer} all={all} />
              </div>
            ))
          : record.questions.map((question, i) => (
              <div key={i} className="answered-auq-item">
                <Asked question={question} />
              </div>
            ))}
        {record.kind === 'dismissed' && (
          <>
            <div className="answered-auq-none">{DISMISSED}</div>
            {record.said && <OwnText label="You wrote" text={record.said} />}
          </>
        )}
        {record.kind === 'raw' && (
          <div className="answered-auq-own">
            <span className="answered-auq-own-label">Recorded result</span>
            <span className="answered-auq-own-text answered-auq-raw">{record.text.trim() || 'Nothing was recorded.'}</span>
          </div>
        )}
        {others > 0 && (
          <button type="button" className="answered-auq-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? 'Hide other options' : `Show other options (${others})`}
          </button>
        )}
        {children}
      </div>
    </CopyArea>
  );
}
