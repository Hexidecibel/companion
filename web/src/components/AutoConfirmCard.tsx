/**
 * Claude Code's own confirmation in auto mode ("needs your confirmation", a
 * dangerous rm), usually with a countdown after which it blocks the command.
 * Answered by the label of the row, with the signature of the box shown here:
 * the daemon sends no key once that box is gone. A box the daemon cannot read
 * (openTerminal) only says where to answer; that may also be a question or an
 * ordinary approval (source), and shows the text on screen when it is known.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AutoConfirmState, Question } from '../types';
import type { ChoiceData } from '../services/sendChoice';
import { normalizeOptions } from './QuestionBlock';

const CHIPS = { auto: 'Auto mode', question: 'Question', approval: 'Approval' };

export const OPEN_TERMINAL_TEXT = 'Open terminal to answer';

/** "1:58", "0:00"; null without a countdown. Ticks once a second. */
export function useTimeLeft(expiresAt: number | undefined): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt === undefined) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  if (expiresAt === undefined) return null;
  const s = Math.max(0, Math.round((expiresAt - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The remaining time. Not a live region: it would be read out every second. */
export function AutoConfirmTime({ expiresAt }: { expiresAt?: number }) {
  const left = useTimeLeft(expiresAt);
  if (!left) return null;
  return (
    <span className="auto-confirm-time">
      {left === '0:00' ? 'Time is up, probably blocked already' : `Blocked automatically in ${left}`}
    </span>
  );
}

const ON_SCREEN = {
  auto: 'The confirmation, as on screen in the terminal:',
  question: 'The question, as on screen in the terminal:',
  approval: 'The request, as on screen in the terminal:',
};
export const TOP_MISSING_TEXT = 'The top may be cut off. The terminal shows all of it.';

/** A box the app could not read, to read only: its rows are text, not answers. */
function ScreenText({ text, label, topMissing }: { text: string; label: string; topMissing?: boolean }) {
  const ref = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  // The end is what is being asked. Stay where the user scrolled to when the text changes.
  useLayoutEffect(() => {
    if (ref.current && atEnd.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <>
      <div className="live-auq-hint">{label}</div>
      {topMissing && <div className="auto-confirm-top" role="note">{TOP_MISSING_TEXT}</div>}
      <pre
        ref={ref}
        className="auto-confirm-command auto-confirm-screen"
        data-testid="screen-text"
        data-copy-label="Copy text"
        tabIndex={0}
        aria-label={label}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
        }}
      >
        {text}
      </pre>
    </>
  );
}

interface Props {
  question: Question & { autoConfirm: AutoConfirmState };
  onSelectChoice: (choice: ChoiceData) => Promise<boolean>;
}

export function AutoConfirmCard({ question, onSelectChoice }: Props) {
  const { signature, command, expiresAt, openTerminal, source, visibleText, topMayBeMissing } = question.autoConfirm;
  const screenText = openTerminal && visibleText?.trim() ? visibleText.replace(/^(?:[ \t]*\n)+|\s+$/g, '') : null;
  const options = normalizeOptions(question.options);
  const [busy, setBusy] = useState(false);
  useEffect(() => setBusy(false), [signature]);

  const answer = async (index: number) => {
    if (busy) return;
    setBusy(true);
    const ok = await onSelectChoice({
      selectedIndices: [index],
      optionCount: options.length,
      multiSelect: false,
      selectedLabels: [options[index].label],
      expectSignature: signature,
    }).catch(() => false);
    // Answered: stay disabled until the card goes away. Refused: the chat says why.
    if (!ok) setBusy(false);
  };

  return (
    <div className="live-auq-card auto-confirm" data-testid="auto-confirm-card">
      <div className="live-auq-header">
        <span className="live-auq-chip">{CHIPS[source ?? 'auto']}</span>
        <AutoConfirmTime expiresAt={expiresAt} />
      </div>
      <div className="live-auq-title">{question.question}</div>
      {command && <pre className="auto-confirm-command" data-copy-label="Copy command">{command}</pre>}
      {screenText && <ScreenText text={screenText} label={ON_SCREEN[source ?? 'auto']} topMissing={topMayBeMissing} />}
      {openTerminal ? (
        <div className="auto-confirm-terminal">{OPEN_TERMINAL_TEXT}</div>
      ) : (
        <div className="live-auq-options">
          {options.map((o, i) => (
            <button
              key={`${i}-${o.label}`}
              type="button"
              className="live-auq-option"
              disabled={busy}
              onClick={() => answer(i)}
            >
              <span className="live-auq-label">{o.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
