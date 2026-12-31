import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PendingPrompt, SessionSummary } from '../../types';
import { normalizeOptions } from '../QuestionBlock';
import { AutoConfirmTime, OPEN_TERMINAL_TEXT } from '../AutoConfirmCard';
import { ApprovalDetails } from '../ApprovalDetails';
import { PromptGuard } from '../PromptGuard';
import { BabysitBadge } from '../babysit/BabysitBadge';
import { ApiKeyBadge, ProfileBadge } from '../ProfilePicker';
import type { SessionBell } from '../../hooks/useSessionBell';
import { backgroundWorkLabel } from '../../utils/backgroundWork';
import { sendChoice } from '../../services/sendChoice';
import { missionState, type MissionState } from '../../services/missionState';
import { sessionTitle } from '../../utils/threadTree';
import { useTileMenu, type MenuAt } from './useTileMenu';
import { RowMarks } from './RowMarks';

export interface SessionTileProps {
  serverId: string;
  session: SessionSummary;
  /** Small second line: server (with 2+ servers), parent chat, running agents. */
  meta?: string;
  /** The session did something since this device last opened it. */
  unseen?: boolean;
  /** Clock for relative times (useActiveSessions ticks it). */
  now?: number;
  /** needs_you / done / working / idle / error (default: derived from session + unseen). */
  state?: MissionState;
  /** Briefly highlighted (the "Needs you" strip pointed at it). */
  highlighted?: boolean;
  pinned?: boolean;
  bell?: SessionBell;
  /** The session on screen (switch sheet). */
  current?: boolean;
  /** Prompts show their question only; they are answered in the session or on the overview. */
  compact?: boolean;
  onOpen: (serverId: string, sessionId: string, pending: boolean) => void;
  onMenu?: (at: MenuAt) => void;
}

/** Options that need typed text: never a one-tap answer on a tile. */
const FREE_TEXT_OPTION = /^(other|type something\.?|type here.*|chat about this\.?)$/i;

/** A prompt the tile can answer with one tap: one question, single choice. */
export function inlineAnswerable(p: PendingPrompt | undefined): boolean {
  if (!p) return false;
  if (p.kind !== 'choice' && p.kind !== 'approval' && p.kind !== 'trust') return false;
  if (p.multiSelect) return false;
  if ((p.questionCount ?? 1) > 1) return false;
  const opts = normalizeOptions(p.options);
  if (p.kind === 'trust') return opts.length >= 2;
  return opts.some((o) => !FREE_TEXT_OPTION.test(o.label.trim()));
}

export function formatAgo(ms: number): string {
  if (ms < 60_000) return 'now';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** CSS tone per state (needs_you keeps the amber "waiting" style). */
export const TONE: Record<MissionState, string> = {
  needs_you: 'waiting', done: 'done', working: 'working', idle: 'idle', error: 'error',
};
export const STATE_LABEL: Record<MissionState, string> = {
  needs_you: 'needs you', done: 'done', working: 'working', idle: 'idle', error: 'error',
};

const UNCLEAR_MS = 12000;

type AnswerState =
  | { step: 'sending'; signature: string; index: number }
  | { step: 'answered'; signature: string }
  | { step: 'stale'; signature: string }
  | { step: 'error'; signature: string }
  /** The key was sent, nobody can tell what it did: the card starts over, this stays. */
  | { step: 'unclear'; signature: string; message: string };

export function SessionTile({
  serverId, session, meta, unseen, state: stateProp, now = Date.now(), highlighted, pinned, bell, current: onScreen, compact, onOpen, onMenu,
}: SessionTileProps) {
  const state = stateProp ?? missionState(session, !!unseen);
  // Only a session that needs the user shows a prompt; a "done" one shows its report.
  const needs = state === 'needs_you';
  const prompt = needs ? session.pendingPrompt : undefined;
  const [answer, setAnswer] = useState<AnswerState | null>(null);

  // An answer state only belongs to the prompt it was made for.
  const current = answer && prompt && answer.signature === prompt.signature ? answer : null;
  const unclear = answer?.step === 'unclear' ? answer.message : null;
  useEffect(() => {
    if (!unclear) return;
    const t = setTimeout(() => setAnswer((a) => (a?.step === 'unclear' ? null : a)), UNCLEAR_MS);
    return () => clearTimeout(t);
  }, [unclear]);
  const options = useMemo(() => (prompt ? normalizeOptions(prompt.options) : []), [prompt]);
  const inline = inlineAnswerable(prompt);

  const open = useCallback(() => onOpen(serverId, session.id, needs), [onOpen, serverId, session.id, needs]);
  const showMenu = useCallback((at: MenuAt) => onMenu?.(at), [onMenu]);
  const handlers = useTileMenu(open, showMenu);

  const choose = useCallback(async (index: number) => {
    if (!prompt) return;
    const signature = prompt.signature;
    setAnswer({ step: 'sending', signature, index });
    const result = await sendChoice(
      {
        selectedIndices: [index],
        optionCount: options.length,
        multiSelect: false,
        // The daemon answers the on-screen row with this label, never the index
        // alone (transcript and screen can list different rows).
        selectedLabels: [options[index].label],
        ...(prompt.kind === 'trust' ? { promptKind: 'trust' as const } : {}),
      },
      { serverId, sessionId: session.id, tmuxSessionName: session.tmuxSessionName, expectSignature: signature },
    );
    if (result.ok) setAnswer({ step: 'answered', signature });
    else if (result.error === 'choice_unclear')
      setAnswer({ step: 'unclear', signature, message: result.message ?? 'Unclear whether it was answered. Open it to check.' });
    else setAnswer({ step: result.reason === 'stale' ? 'stale' : 'error', signature });
  }, [prompt, options, serverId, session.id, session.tmuxSessionName]);

  const tone = TONE[state];
  const live = state === 'done'
    ? session.lastMessage || session.currentActivity
    : backgroundWorkLabel(session.backgroundWork) || session.currentActivity || session.lastMessage || session.latestRecap?.text;
  const time = needs && session.waitingSince
    ? `waiting ${formatAgo(Math.max(0, now - session.waitingSince))}`
    : session.lastActivity > 0
      ? formatAgo(Math.max(0, now - session.lastActivity))
      : '';
  const name = sessionTitle(session);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  let promptBody: React.ReactNode = null;
  if (needs && compact) {
    promptBody = <div className="mission-tile__question">{prompt?.question.split('\n')[0] || 'Waiting for you'}</div>;
  } else if (needs) {
    if (current?.step === 'stale') {
      promptBody = (
        <button type="button" className="mission-tile__notice mission-tile__notice--stale" onClick={(e) => { stop(e); open(); }}>
          Prompt changed, tap to open
        </button>
      );
    } else if (current?.step === 'answered') {
      promptBody = <div className="mission-tile__notice" role="status">Answered</div>;
    } else if (prompt && inline) {
      const sending = current?.step === 'sending';
      const title = prompt.kind === 'trust' ? prompt.question.split('\n')[0] : prompt.question;
      promptBody = (
        <PromptGuard slot={`tile:${serverId}:${session.id}`} signature={prompt.signature} isNew={prompt.newRequest}>
        <div className="mission-tile__prompt" onClick={stop} onTouchStart={stop}>
          {prompt.header && prompt.kind !== 'trust' && <div className="mission-tile__prompt-header">{prompt.header}</div>}
          {title && <div className="mission-tile__question">{title}</div>}
          {prompt.autoConfirm?.command && <code className="mission-tile__question">{prompt.autoConfirm.command}</code>}
          {prompt.approval && <ApprovalDetails approval={prompt.approval} title={prompt.header !== prompt.approval.title} />}
          <AutoConfirmTime expiresAt={prompt.autoConfirm?.expiresAt} />
          <div className="mission-tile__options">
            {options.map((o, i) => (prompt.kind !== 'trust' && FREE_TEXT_OPTION.test(o.label.trim())) ? null : (
              <button
                key={i}
                type="button"
                className={`mission-tile__option${prompt.kind === 'trust' && i === 1 ? ' mission-tile__option--no' : ''}`}
                disabled={sending}
                title={o.description || undefined}
                onClick={() => { void choose(i); }}
              >
                {sending && current?.index === i ? 'Sending...' : o.label}
              </button>
            ))}
          </div>
          {current?.step === 'error' && (
            <div className="mission-tile__error" role="alert">Did not reach the session. Try again or open it.</div>
          )}
          {unclear && <div className="mission-tile__error" role="alert">{unclear}</div>}
        </div>
        </PromptGuard>
      );
    } else {
      promptBody = (
        <div className="mission-tile__prompt">
          {prompt?.question && <div className="mission-tile__question">{prompt.question}</div>}
          <div className="mission-tile__open-hint">{prompt?.autoConfirm?.openTerminal ? OPEN_TERMINAL_TEXT : prompt ? 'Open to answer' : 'Waiting for you, open to answer'}</div>
        </div>
      );
    }
  }

  return (
    <div
      className={`mission-tile mission-tile--${tone}${session.inactive ? ' mission-tile--inactive' : ''}${highlighted ? ' mission-tile--highlight' : ''}${onScreen ? ' mission-tile--current' : ''}`}
      data-testid="mission-tile"
      data-session-key={`${serverId}:${session.id}`}
      role="button"
      tabIndex={0}
      aria-label={`${name}, ${STATE_LABEL[state]}${pinned ? ', pinned' : ''}${unseen ? ', new activity' : ''}`}
      aria-current={onScreen || undefined}
      {...handlers}
    >
      <div className="mission-tile__top">
        <span className={`mission-tile__dot mission-tile__dot--${tone}`} aria-hidden="true" />
        <span className="mission-tile__name">{name}</span>
        {session.agent === 'codex' && <span className="session-agent-label">Codex</span>}
        {session.profileId && <ProfileBadge label={session.profileLabel || session.profileId} />}
        <ApiKeyBadge auth={session.auth} />
        <BabysitBadge serverId={serverId} sessionId={session.id} />
        <RowMarks
          name={name} pinned={pinned} bell={bell} current={onScreen} unseen={unseen}
          time={time} waiting={needs} onMenu={onMenu}
        />
      </div>
      {meta && <div className="mission-tile__meta">{meta}</div>}
      {live && !promptBody && <div className="mission-tile__live">{live}</div>}
      {promptBody}
    </div>
  );
}
