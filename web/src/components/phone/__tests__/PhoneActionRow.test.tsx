import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhoneActionRow, type PhoneActionRowProps } from '../PhoneActionRow';
import { MARK_UNDO_MS, ReviewProvider } from '../../review/ReviewContext';
import { fxSummary, T0 } from '../../review/__fixtures__/reviewFixtures';
import { reviewStore } from '../../../services/reviewStore';
import type { ReviewRequestFn } from '../../../services/reviewApi';
import type { ReviewSummary } from '../../../types/review';

let n = 0;
let calls: { type: string; payload: unknown }[] = [];
const request = (async (type: string, payload: unknown) => { calls.push({ type, payload }); return { checkpoint: {}, summary: null }; }) as unknown as ReviewRequestFn;

function row(over: Partial<PhoneActionRowProps> = {}, summary?: Partial<ReviewSummary>) {
  const serverId = `row-srv-${++n}`;
  if (summary) reviewStore.replaceAll(serverId, [fxSummary(summary)]);
  const props: PhoneActionRowProps = {
    serverId, sessionId: 'boat', hidden: false,
    terminal: { shown: false, onToggle: vi.fn(), canStop: true, onStop: vi.fn() },
    agents: { running: 0, total: 0, open: false, onToggle: vi.fn() },
    bookmarks: { count: 0, open: false, onToggle: vi.fn() },
    tools: [{ label: 'Files', onClick: vi.fn() }],
    ...over,
  };
  const ui = (p: PhoneActionRowProps) => <ReviewProvider serverId={serverId} sessionId="sess-1" request={request}><PhoneActionRow {...p} /></ReviewProvider>;
  const r = render(ui(props));
  return { props, update: (p: Partial<PhoneActionRowProps>) => r.rerender(ui({ ...props, ...p })) };
}
const tools = () => screen.getByRole('button', { name: /^Tools/ });
const items = () => screen.getAllByRole('menuitem').map((i) => i.textContent);

beforeEach(() => { calls = []; });
afterEach(() => vi.useRealTimers());

describe('PhoneActionRow', () => {
  it('Stop runs its handler, and leaves a gap behind instead of moving the others', () => {
    const { props, update } = row();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(props.terminal!.onStop).toHaveBeenCalledOnce();
    update({ terminal: { ...props.terminal!, canStop: false } });
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(screen.getByText('Stop')).toBeDisabled();
    fireEvent.click(screen.getByText('Stop'));
    expect(props.terminal!.onStop).toHaveBeenCalledOnce();
  });

  it('no terminal behind the session: neither Stop nor Terminal', () => {
    row({ terminal: undefined });
    expect(screen.queryByText('Stop')).toBeNull();
    expect(screen.queryByText('Terminal')).toBeNull();
  });

  it('Terminal shows whether it is on', () => {
    const { props, update } = row();
    const button = screen.getByRole('button', { name: 'Terminal' });
    fireEvent.click(button);
    expect(props.terminal!.onToggle).toHaveBeenCalledOnce();
    update({ terminal: { ...props.terminal!, shown: true } });
    expect(button).toHaveAttribute('aria-pressed', 'true');
  });

  it('Agents: the running ones, else the finished ones, else no button', () => {
    const { props, update } = row();
    expect(screen.queryByText(/^Agents/)).toBeNull();
    update({ agents: { ...props.agents, running: 2, total: 5 } });
    fireEvent.click(screen.getByText('Agents 2'));
    expect(props.agents.onToggle).toHaveBeenCalledOnce();
    update({ agents: { ...props.agents, running: 0, total: 5 } });
    expect(screen.getByText('Agents 5')).toBeTruthy();
  });

  it('Tools: mode, bookmarks and plan with what they are now; a waiting plan shows on the button', () => {
    const onOpen = vi.fn();
    row({ permissionMode: { mode: 'acceptEdits', source: 'pane' }, bookmarks: { count: 3, open: false, onToggle: vi.fn() }, plan: { waiting: true, onOpen } });
    expect(tools().getAttribute('aria-label')).toBe('Tools, a plan is waiting for you');
    expect(tools().querySelector('.header-overflow-dot')).toBeTruthy();
    fireEvent.click(tools());
    expect(items()).toEqual(['Files', 'PermissionsAccept edits', 'Bookmarks3', 'PlanWaiting for you']);
    fireEvent.click(screen.getByRole('menuitem', { name: /Plan/ }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('Permissions opens the sheet', async () => {
    row({ permissionMode: { mode: 'auto', source: 'pane' } });
    fireEvent.click(tools());
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /Permissions/ })); });
    expect(screen.getByRole('dialog', { name: 'Permissions for this chat' })).toBeTruthy();
  });

  it('unreviewed files: count on the button and on Review; Mark reviewed sends the same as the strip', () => {
    vi.useFakeTimers();
    row({}, { unreviewedFiles: 5, computedAt: T0 });
    expect(tools().textContent).toContain('5');
    expect(tools().getAttribute('aria-label')).toBe('Tools, 5 unreviewed files');
    fireEvent.click(tools());
    expect(items()).toEqual(['Files', 'Review5', 'Mark reviewed']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark reviewed' }));
    // Counts as reviewed at once, and is sent after the time to undo.
    expect(tools().getAttribute('aria-label')).toBe('Tools');
    act(() => { vi.advanceTimersByTime(MARK_UNDO_MS + 10); });
    expect(calls.filter((c) => c.type === 'review_mark_reviewed')).toEqual([{ type: 'review_mark_reviewed', payload: { sessionId: 'sess-1', through: T0, device: expect.any(String) } }]);
  });

  it('all reviewed: Review without a count', () => {
    row({}, { unreviewedFiles: 0, unreviewedTurns: 0 });
    fireEvent.click(tools());
    expect(items()).toEqual(['Files', 'Review']);
  });

  it('changed by other programs: said, not counted', () => {
    row({}, { unreviewedFiles: 0, unreviewedTurns: 0, unattributedFiles: 2 });
    fireEvent.click(tools());
    expect(items()).toEqual(['Files', 'Review2 other', 'Mark reviewed']);
  });

  it('hidden keeps it mounted', () => {
    row({ hidden: true });
    expect(document.querySelector('.phone-row')).toHaveAttribute('hidden');
  });
});
