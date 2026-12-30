import type { SessionModelState } from '../../types/model';
import type { PermissionModeState } from '../../types/permissionMode';
import type { SessionAuth } from '../../types/profiles';
import { usePermissionModeControl } from '../../hooks/usePermissionModeControl';
import { HeaderOverflowMenu, type OverflowMenuItem } from '../HeaderOverflowMenu';
import { ModelChip } from '../ModelChip';
import { PermissionModeSheet } from '../PermissionModeSheet';
import { effectiveUnreviewed, summaryThrough, useReviewContext } from '../review/ReviewContext';

export interface PhoneActionRowProps {
  serverId: string;
  sessionId: string;
  /** Out of the way of the keyboard. */
  hidden: boolean;
  /** Absent: no terminal behind this session, so nothing to stop or show. */
  terminal?: { shown: boolean; onToggle: () => void; canStop: boolean; onStop: () => void };
  agents: { running: number; total: number; open: boolean; onToggle: () => void };
  model?: SessionModelState;
  auth?: SessionAuth;
  permissionMode?: PermissionModeState;
  /** The session's latest plan; `waiting`: it asks for a yes or no. */
  plan?: { waiting: boolean; onOpen: () => void };
  bookmarks: { count: number; open: boolean; onToggle: () => void };
  /** Files, Search, Skills ... */
  tools: OverflowMenuItem[];
}

/** The buttons right above the message box on a phone. Mount with a key per session. */
export function PhoneActionRow({
  serverId, sessionId, hidden, terminal, agents, model, auth, permissionMode, plan, bookmarks, tools,
}: PhoneActionRowProps) {
  const mode = usePermissionModeControl(serverId, sessionId, permissionMode);
  const review = useReviewMenu();

  const items: OverflowMenuItem[] = [
    ...tools,
    ...(mode.available ? [{ label: 'Permissions', badge: mode.label ?? undefined, onClick: mode.open }] : []),
    ...(bookmarks.count > 0 ? [{ label: 'Bookmarks', badge: bookmarks.count, active: bookmarks.open, onClick: bookmarks.onToggle }] : []),
    ...(plan ? [{ label: 'Plan', badge: plan.waiting ? 'Waiting for you' : undefined, attention: plan.waiting, onClick: plan.onOpen }] : []),
    ...review.items,
  ];
  const { running, total } = agents;

  return (
    <div className="phone-row" role="toolbar" aria-label="Session actions" hidden={hidden}>
      {terminal && (
        <>
          {/* Keeps its place while there is nothing to stop: no other button may slide under the finger. */}
          <button
            type="button"
            className={`phone-row-btn phone-row-stop${terminal.canStop ? '' : ' phone-row-stop-off'}`}
            disabled={!terminal.canStop}
            aria-hidden={terminal.canStop ? undefined : true}
            onClick={terminal.onStop}
            title="Stop what the session is doing (sends Ctrl+C)"
          >
            Stop
          </button>
          <button
            type="button"
            className={`phone-row-btn session-header-btn${terminal.shown ? ' terminal-active' : ''}`}
            onClick={terminal.onToggle}
            aria-pressed={terminal.shown}
            title={terminal.shown ? 'Show conversation' : 'Show terminal output'}
          >
            Terminal
          </button>
        </>
      )}
      {total > 0 && (
        <button
          type="button"
          className={`phone-row-btn session-header-btn${agents.open ? ' terminal-active' : ''}`}
          onClick={agents.onToggle}
          title={running > 0 ? `${running} running, ${total - running} done` : `${total} done`}
        >
          <span className={`dispatch-mobile-dot ${running > 0 ? 'dispatch-dot-running' : 'dispatch-dot-done'}`} aria-hidden="true" />
          <span>Agents {running || total}</span>
        </button>
      )}
      <span className="phone-row-model">
        <ModelChip serverId={serverId} sessionId={sessionId} model={model} auth={auth} className="phone-row-btn" />
      </span>
      <HeaderOverflowMenu
        items={items}
        label="Tools"
        up
        className="phone-row-btn"
        badge={review.count || undefined}
        badgeClassName={review.badgeClassName}
        attention={!!plan?.waiting}
        hint={[
          ...(review.count ? [`${review.count} unreviewed ${review.count === 1 ? 'file' : 'files'}`] : []),
          ...(plan?.waiting ? ['a plan is waiting for you'] : []),
        ].join(', ')}
      />
      {mode.sheet && <PermissionModeSheet {...mode.sheet} />}
    </div>
  );
}

/** Code review in the Tools menu: what the change strip offers on a wide screen. */
function useReviewMenu(): { count: number; badgeClassName: string; items: OverflowMenuItem[] } {
  const ctx = useReviewContext();
  const s = ctx?.summary;
  if (!ctx || ctx.supported === false || !s) return { count: 0, badgeClassName: '', items: [] };
  const unreviewed = effectiveUnreviewed(s, ctx.pendingMark);
  if (!unreviewed && s.totalFiles + s.totalTurns === 0) return { count: 0, badgeClassName: '', items: [] };
  const count = unreviewed ? s.unreviewedFiles : 0;
  // Changed by something else (a shell, another program): said, but not counted on the button.
  const other = unreviewed ? s.unattributedFiles ?? 0 : 0;
  return {
    count,
    badgeClassName: `rv-header-badge${s.riskLevel === 'high' ? ' rv-header-badge--high' : s.riskLevel === 'medium' ? ' rv-header-badge--medium' : ''}`,
    items: [
      {
        label: 'Review',
        badge: count || (other ? `${other} other` : undefined),
        onClick: () => ctx.openDrawer(unreviewed ? { scope: 'since_checkpoint', view: 'turns' } : undefined),
      },
      ...(unreviewed ? [{ label: 'Mark reviewed', onClick: () => ctx.markReviewed(summaryThrough(s)) }] : []),
    ],
  };
}
