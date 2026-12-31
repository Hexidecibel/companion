import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CodingAgent, ConversationHighlight } from '../../types';
import type { SessionAuth } from '../../types/profiles';
import { useBackLayer } from '../../hooks/useBackLayer';
import { useStatusLine, type StatusLineSource } from '../../hooks/useStatusLine';
import { horizontalSwipe, type SwipePoint } from '../../utils/headerSwipe';
import { recentSteps } from '../../utils/sessionStatusLine';
import { API_KEY_OVERRIDE_TEXT, ApiKeyBadge, ProfileBadge } from '../ProfilePicker';
import { StatusSteps } from '../StatusSteps';

interface PhoneTitleProps extends StatusLineSource {
  title: string;
  agent?: CodingAgent;
  profileLabel?: string;
  auth?: SessionAuth;
}

interface PhoneHeaderProps extends PhoneTitleProps {
  onBack?: () => void;
  /** "N need you" and the switch button. */
  chip?: ReactNode;
  /** A sideways swipe: left = the next Active session, right = the previous one. */
  onSwipe?: (direction: 'left' | 'right') => void;
  onSettings: () => void;
}

/** The one bar above a chat on a phone: back, title with the status under it, needs-you, settings. */
export function PhoneHeader({ onBack, chip, onSwipe, onSettings, ...title }: PhoneHeaderProps) {
  const start = useRef<SwipePoint | null>(null);
  return (
    <div
      className="session-header session-header-mobile"
      onTouchStart={onSwipe && ((e) => {
        const t = e.touches[0];
        start.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
      })}
      onTouchEnd={onSwipe && ((e) => {
        const from = start.current;
        start.current = null;
        const t = e.changedTouches[0];
        const direction = from && t && horizontalSwipe(from, { x: t.clientX, y: t.clientY, t: Date.now() });
        if (direction) onSwipe(direction);
      })}
    >
      {onBack && (
        <button className="mobile-back-btn" onClick={onBack} title="Back" aria-label="Back">
          <span className="back-arrow" aria-hidden="true">{'\u2190'}</span>
        </button>
      )}
      <PhoneTitle key={`${title.serverId}:${title.sessionId}`} {...title} />
      {chip}
      <button className="session-header-gear" onClick={onSettings} title="Session settings" aria-label="Open session settings">
        {'\u2699'}
      </button>
    </div>
  );
}

/** Never cut: "Thinking", "Done". */
const SHORT_ACTIVITY = 9;

/** "1m 54s" of a status line; its counts are in the details. */
const elapsedOf = (meta: string[]) => meta.find((m) => /^\d+[hms]\b/.test(m));

/** On its own, so that the ticking clock renders nothing else. */
function PhoneTitle({ title, agent, profileLabel, auth, ...source }: PhoneTitleProps) {
  const line = useStatusLine(source);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useBackLayer(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const elapsed = line && elapsedOf(line.meta);
  const live = line?.phase === 'working' || line?.phase === 'background';
  const labels = agent === 'codex' || !!profileLabel || !!auth?.overridesLogin;

  return (
    <div className="phone-title" ref={root}>
      <button
        type="button"
        className="phone-title-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Show the full title and what the session is doing"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="phone-title-name">{title}</span>
        {(line || labels) && (
          <span className={`phone-title-status${line ? ` phone-title-status-${line.phase}` : ''}`}>
            {line && (
              <>
                {live ? <span className="spinner" /> : <span className="phone-title-dot" />}
                {/* Long activities give way before the labels do, short ones ("Thinking") do not. */}
                <span className={`phone-title-activity${line.activity.length <= SHORT_ACTIVITY ? ' phone-title-activity-short' : ''}`}>{line.activity}</span>
                {elapsed && <span className="phone-title-elapsed">{elapsed}</span>}
              </>
            )}
            {labels && (
              <span className="phone-title-labels">
                {agent === 'codex' && <span className="session-agent-label">Codex</span>}
                <ApiKeyBadge auth={auth} />
                <ProfileBadge label={profileLabel} />
              </span>
            )}
          </span>
        )}
      </button>
      {open && (
        <PhoneDetails
          title={title}
          status={line ? [line.activity, ...line.meta].join(' \u00b7 ') : null}
          highlights={source.highlights}
          projectPath={source.projectPath ?? source.status?.projectPath}
          about={[
            ...(agent === 'codex' ? ['OpenAI Codex'] : []),
            ...(profileLabel ? [`Account: ${profileLabel}`] : []),
          ].join(' \u00b7 ')}
          warning={auth?.overridesLogin ? API_KEY_OVERRIDE_TEXT : null}
        />
      )}
    </div>
  );
}

interface PhoneDetailsProps {
  title: string;
  status: string | null;
  highlights?: ConversationHighlight[];
  projectPath?: string;
  about: string;
  warning: string | null;
}

/** Everything the one line has no room for. Lies over the chat, so opening it moves nothing. */
function PhoneDetails({ title, status, highlights, projectPath, about, warning }: PhoneDetailsProps) {
  const steps = recentSteps(highlights ?? [], projectPath);
  return (
    <div className="phone-details" role="dialog" aria-label="About this session" onTouchStart={(e) => e.stopPropagation()}>
      <div className="phone-details-title">{title}</div>
      {status && <div className="phone-details-status">{status}</div>}
      {about && <div className="phone-details-about">{about}</div>}
      {warning && <div className="phone-details-warning">{warning}</div>}
      {steps.length > 0 && <StatusSteps steps={steps} />}
    </div>
  );
}
