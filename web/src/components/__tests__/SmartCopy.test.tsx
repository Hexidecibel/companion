import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ConversationHighlight, ToolCall } from '../../types';
import { MessageBubble } from '../MessageBubble';
import { SelectTextHost, openSelectText } from '../SelectTextSheet';
import { ToolCard } from '../ToolCard';
import { ArtifactViewerModal } from '../ArtifactViewerModal';
import * as backStack from '../../services/backStack';
import { focusTrapActive } from '../../utils/focusTrap';

const LINK = 'https://site.example.test/#/edit/abcdef';
const TEXT = `**Robin Vale**\n\n- ${LINK}\n- \`robin@example.test\`\n- Passcode \`ab12c-3de4f-5a6b7\`\n- also ab12c-3de4f-5a6b7 again`;
const message = (over: Partial<ConversationHighlight> = {}) =>
  ({ id: 'm1', type: 'assistant', content: TEXT, timestamp: 0, ...over }) as ConversationHighlight;

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterEach(() => {
  act(() => { backStack.handleBackPress(vi.fn()); });
  cleanup();
  window.getSelection()?.removeAllRanges();
  backStack.resetBackStack();
  delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
  vi.useRealTimers();
});

const at = { clientX: 50, clientY: 60 };
const labels = () => Array.from(document.querySelectorAll('.context-menu-item')).map((b) => b.textContent);
const hold = (el: Element, ms = 700) => {
  fireEvent.touchStart(el, { touches: [at] });
  act(() => { vi.advanceTimersByTime(ms); });
};
const item = (name: string | RegExp) => screen.getByRole('button', { name });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const caretIn = (el: Element, offset: number) =>
  Object.assign(document, { caretPositionFromPoint: () => ({ offsetNode: el.firstChild, offset }) });

describe('long press on a message', () => {
  it('offers the whole code span first and copies it', () => {
    render(<MessageBubble message={message()} />);
    hold(screen.getByText('ab12c-3de4f-5a6b7'));
    expect(labels()).toEqual(['Copy "ab12c-3de4f-5a6b7"', 'Select text', 'Copy site.example.test/#/edit/abcdef', 'Copy message']);
    fireEvent.click(item('Copy "ab12c-3de4f-5a6b7"'));
    expect(writeText).toHaveBeenCalledWith('ab12c-3de4f-5a6b7');
  });

  it('a link: copy, open, and not once more in the list', () => {
    render(<MessageBubble message={message()} />);
    hold(document.querySelector('a.link-pill span:last-child')!);
    expect(labels()).toEqual([`Copy "${LINK.slice(0, 35)}\u2026"`, 'Open Link', 'Select text', 'Copy message']);
    fireEvent.click(item(/^Copy "https/));
    expect(writeText).toHaveBeenCalledWith(LINK);
  });

  it('keeps the time, and the bookmark item', () => {
    const toggle = vi.fn();
    render(<MessageBubble message={message({ timestamp: Date.now() })} onToggleBookmark={toggle} />);
    hold(screen.getByText('Robin Vale'));
    expect(labels()).toHaveLength(5);
    fireEvent.click(item('Bookmark'));
    expect(toggle).toHaveBeenCalledWith('m1', TEXT);
  });

  it('one menu when Android sends contextmenu as well, before or after our timer', () => {
    const vibrate = vi.fn();
    Object.assign(navigator, { vibrate });
    render(<MessageBubble message={message()} />);
    const code = screen.getByText('ab12c-3de4f-5a6b7');
    fireEvent.touchStart(code, { touches: [at] });
    act(() => { vi.advanceTimersByTime(500); });
    expect(fireEvent.contextMenu(code, at)).toBe(false);
    act(() => { vi.advanceTimersByTime(500); });
    expect(fireEvent.contextMenu(code, at)).toBe(false);
    expect(fireEvent.touchEnd(code)).toBe(false);
    expect(document.querySelectorAll('.context-menu')).toHaveLength(1);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect((document.querySelector('.context-menu') as HTMLElement).style.top).toBe('40px');
    delete (navigator as { vibrate?: unknown }).vibrate;
  });

  it('not when the finger scrolls, lifts, is taken over by the system, or a second one comes', () => {
    render(<MessageBubble message={message()} />);
    const el = screen.getByText('Robin Vale');
    const wait = () => act(() => { vi.advanceTimersByTime(1000); });
    fireEvent.touchStart(el, { touches: [at] });
    fireEvent.touchMove(el, { touches: [{ clientX: 80, clientY: 60 }] });
    wait();
    fireEvent.touchStart(el, { touches: [at] });
    fireEvent.touchEnd(el);
    wait();
    fireEvent.touchStart(el, { touches: [at] });
    fireEvent.touchCancel(el);
    wait();
    fireEvent.touchStart(el, { touches: [at] });
    fireEvent.touchStart(el, { touches: [at, at] });
    wait();
    expect(labels()).toEqual([]);
  });

  it('never offers "Copy selection" on touch', () => {
    render(<MessageBubble message={message()} />);
    const el = screen.getByText('Robin Vale');
    window.getSelection()!.selectAllChildren(el);
    hold(el);
    expect(labels()).not.toContain('Copy selection');
    expect(window.getSelection()!.toString()).toBe('');
  });

  it('two links on one site both show and copy their own address', () => {
    render(<MessageBubble message={message({ content: 'https://a.example.test/one and https://a.example.test/two' })} />);
    fireEvent.contextMenu(document.querySelector('.md-render')!, { ...at, pointerType: 'mouse' });
    fireEvent.click(item('Copy a.example.test/two'));
    expect(writeText).toHaveBeenCalledWith('https://a.example.test/two');
  });

  it('a pending message has no menu', () => {
    render(<MessageBubble message={message({ type: 'user', content: 'hello', isPending: true })} />);
    hold(screen.getByText('hello'));
    expect(labels()).toEqual([]);
  });

  it('user messages and search results', () => {
    const { rerender } = render(<MessageBubble message={message({ type: 'user', content: 'use ab-12-cd now' })} />);
    let el = screen.getByText('use ab-12-cd now');
    caretIn(el, 6);
    hold(el);
    expect(labels()[0]).toBe('Copy "ab-12-cd"');
    fireEvent.keyDown(document, { key: 'Escape' });

    rerender(<MessageBubble message={message({ content: 'run `npm run demo` now' })} searchTerm="run d" />);
    el = screen.getByText('run d');
    caretIn(el, 2);
    hold(el);
    expect(labels()[0]).toBe('Copy "npm run demo"');
  });

  it('the menu stays as it was while the message grows; Copy message takes the new text', () => {
    const { rerender } = render(<MessageBubble message={message({ content: 'one' })} />);
    fireEvent.contextMenu(screen.getByText('one'), at);
    const before = labels();
    rerender(<MessageBubble message={message({ content: 'one https://new.example.test' })} />);
    expect(labels()).toEqual(before);
    fireEvent.click(item('Copy message'));
    expect(writeText).toHaveBeenCalledWith('one https://new.example.test');
  });
});

describe('right click with a selection', () => {
  const select = () => window.getSelection()!.selectAllChildren(screen.getByText('Robin Vale'));

  it('offers it first', () => {
    render(<MessageBubble message={message()} />);
    const el = screen.getByText('Robin Vale');
    select();
    fireEvent.mouseDown(el, { button: 2 });
    fireEvent.contextMenu(el, { ...at, pointerType: 'mouse' });
    expect(labels()[0]).toBe('Copy selection');
    fireEvent.click(item('Copy selection'));
    expect(writeText).toHaveBeenCalledWith('Robin Vale');
  });

  it('not a word the system selected for the click, nor text elsewhere', () => {
    render(<><MessageBubble message={message()} /><p>elsewhere</p></>);
    const el = screen.getByText('Robin Vale');
    fireEvent.mouseDown(el, { button: 2 });
    select();
    fireEvent.contextMenu(el, { ...at, pointerType: 'mouse' });
    expect(labels()).not.toContain('Copy selection');
    fireEvent.keyDown(document, { key: 'Escape' });
    window.getSelection()!.selectAllChildren(screen.getByText('elsewhere'));
    fireEvent.contextMenu(el, { ...at, pointerType: 'mouse' });
    expect(labels()).not.toContain('Copy selection');
  });
});

describe('tap on inline code', () => {
  const tap = (el: Element, init = {}) => { fireEvent.mouseDown(el, at); fireEvent.click(el, { ...at, detail: 1, ...init }); };

  it('copies it, says so, and does not click the conversation', async () => {
    const outer = vi.fn();
    render(<div onClick={outer}><MessageBubble message={message({ content: 'Run `npm run "x y" && ls` now' })} /></div>);
    tap(screen.getByText('npm run "x y" && ls'));
    await flush();
    expect(writeText).toHaveBeenCalledWith('npm run "x y" && ls');
    expect(screen.getByRole('status').textContent).toBe('Copied');
    expect(outer).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1500); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says when it did not work', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    render(<MessageBubble message={message({ content: '`abc`' })} />);
    tap(screen.getByText('abc'));
    await flush();
    expect(screen.getByRole('status').textContent).toBe('Could not copy');
  });

  it('not after a long press, a drag, a double click, or with text selected', () => {
    render(<MessageBubble message={message({ content: 'word `abc`' })} />);
    const code = screen.getByText('abc');
    hold(code);
    fireEvent.touchEnd(code);
    fireEvent.click(code, { ...at, detail: 1 });
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => { vi.advanceTimersByTime(5000); });
    tap(code, { clientX: 90 });
    tap(code, { detail: 2 });
    window.getSelection()!.selectAllChildren(code);
    tap(code);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('files and links still open; fenced code has its own button', () => {
    const view = vi.fn();
    render(<ArtifactViewerModal content={'`src/foo.ts` `localhost:3000`\n\n```\nfenced\n```'} onClose={vi.fn()} onFileClick={view} />);
    tap(screen.getByText('src/foo.ts'));
    expect(view).toHaveBeenCalledWith('src/foo.ts');
    document.querySelector('a')!.addEventListener('click', (e) => e.preventDefault());
    tap(document.querySelector('a')!);
    tap(screen.getByText('fenced'));
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe('Select text', () => {
  const selected = () => window.getSelection()!.toString();
  const open = (el: Element) => { hold(el); fireEvent.click(item('Select text')); };

  it('has the pressed one of two equal tokens selected', () => {
    render(<><MessageBubble message={message()} /><SelectTextHost /></>);
    const el = screen.getByText(/^also/);
    caretIn(el, 8);
    open(el);
    expect(selected()).toBe('ab12c-3de4f-5a6b7');
    const range = window.getSelection()!.getRangeAt(0);
    const text = document.querySelector('.select-text-content')!.textContent!;
    expect(range.startOffset).toBe(text.lastIndexOf('ab12c'));
    expect(text).toBe(`Robin Vale\n\n\u2022 ${LINK}\n\u2022 robin@example.test\n\u2022 Passcode ab12c-3de4f-5a6b7\n\u2022 also ab12c-3de4f-5a6b7 again`);
    expect(focusTrapActive()).toBe(true);
  });

  it('keeps its text when the message changes or goes away', () => {
    const { rerender } = render(<><MessageBubble message={message({ content: 'first `abc`' })} /><SelectTextHost /></>);
    open(screen.getByText('abc'));
    rerender(<><MessageBubble message={message({ content: 'second' })} /><SelectTextHost /></>);
    expect(selected()).toBe('abc');
    rerender(<><span /><SelectTextHost /></>);
    expect(document.querySelector('.select-text-content')!.textContent).toBe('first abc');
  });

  it('copies the selection even if the tap clears it', async () => {
    render(<SelectTextHost />);
    act(() => openSelectText('one two three', { start: 4, end: 7 }));
    const btn = item('Copy selection');
    fireEvent.pointerDown(btn);
    act(() => { window.getSelection()!.removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); });
    fireEvent.pointerUp(btn);
    fireEvent.click(btn);
    await flush();
    expect(writeText).toHaveBeenCalledWith('two');
    expect(btn.textContent).toBe('Copied');
    expect(selected()).toBe('two');
  });

  it('nothing selected: only Copy all works', async () => {
    render(<SelectTextHost />);
    act(() => openSelectText('one two', null));
    expect((item('Copy selection') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(item('Copy all'));
    await flush();
    expect(writeText).toHaveBeenCalledWith('one two');
  });

  it('closes with Back, Escape, the button and the backdrop, but not at the end of a drag', () => {
    render(<SelectTextHost />);
    const sheet = () => screen.queryByRole('dialog', { name: 'Select text' });
    const show = () => act(() => openSelectText('one', null));
    show();
    act(() => { backStack.handleBackPress(vi.fn()); });
    expect(sheet()).toBeNull();
    show();
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.removeEventListener('keydown', outer);
    expect(outer).not.toHaveBeenCalled();
    expect(sheet()).toBeNull();
    show();
    fireEvent.click(item('Close'));
    expect(sheet()).toBeNull();
    show();
    const back = document.querySelector('.select-text-overlay')!;
    fireEvent.pointerDown(document.querySelector('.select-text-content')!);
    fireEvent.click(back);
    expect(sheet()).not.toBeNull();
    fireEvent.pointerDown(back);
    fireEvent.click(back);
    expect(sheet()).toBeNull();
  });
});

describe('everywhere else in the chat', () => {
  it('tool cards: token, line and the whole output', () => {
    const tool = { id: 't', name: 'exec_command', input: {}, output: 'ok\npath /srv/demo/a.txt', status: 'pending' } as unknown as ToolCall;
    render(<ToolCard tool={tool} />);
    const pre = document.querySelector('.tool-card-pre')!;
    caretIn(pre, 12);
    hold(pre);
    expect(labels()).toEqual(['Copy "/srv/demo/a.txt"', 'Copy line "path /srv/demo/a.txt"', 'Copy output', 'Select text', 'Copy all']);
    fireEvent.click(item('Copy output'));
    expect(writeText).toHaveBeenCalledWith('ok\npath /srv/demo/a.txt');
  });

  it.each([
    ['recap', { isRecap: true }],
    ['notification', {}],
  ])('%s', (_, over) => {
    render(<MessageBubble message={message({ type: 'system', content: 'Done with ab-12', ...over } as Partial<ConversationHighlight>)} />);
    const el = screen.getByText('Done with ab-12');
    caretIn(el, 12);
    hold(el);
    expect(labels()).toEqual(['Copy "ab-12"', 'Select text', 'Copy all']);
  });

  it('command output, skill, summary and the full-output viewer', () => {
    const { unmount } = render(<MessageBubble message={message({ type: 'system', localCommand: { name: '/demo', output: 'All good' } } as Partial<ConversationHighlight>)} />);
    hold(screen.getByText('All good'));
    expect(labels()).toContain('Select text');
    unmount();
    const skill = render(<MessageBubble message={message({ content: 'use `abc`', skillName: 'demo' } as Partial<ConversationHighlight>)} />);
    fireEvent.click(screen.getByText('/demo'));
    hold(screen.getByText('abc'));
    expect(labels()[0]).toBe('Copy "abc"');
    skill.unmount();
    const summary = render(<MessageBubble message={message({ type: 'system', isCompaction: true, content: 'use `abc`' } as Partial<ConversationHighlight>)} />);
    fireEvent.click(document.querySelector('.compaction-divider')!);
    hold(screen.getByText('abc'));
    expect(labels()[0]).toBe('Copy "abc"');
    summary.unmount();
    render(<ArtifactViewerModal content="use `abc`" onClose={vi.fn()} />);
    hold(screen.getByText('abc'));
    expect(labels()[0]).toBe('Copy "abc"');
  });

  it('answers keep their press; the question text has the menu', () => {
    const onSelectOption = vi.fn();
    render(<MessageBubble message={message({ content: '', isWaitingForChoice: true, liveSourced: true, questions: [{ question: 'Use ab-12?', header: '', options: [{ label: 'Sure', description: '' }], multiSelect: false }] } as Partial<ConversationHighlight>)} onSelectOption={onSelectOption} />);
    const answer = screen.getByText('Sure');
    hold(answer);
    expect(labels()).toEqual([]);
    expect(fireEvent.contextMenu(answer, at)).toBe(true);
    expect(fireEvent.touchEnd(answer)).toBe(true);
    fireEvent.click(answer);
    expect(onSelectOption).toHaveBeenCalledWith('Sure');
    hold(screen.getByText('Use ab-12?'));
    expect(labels()).toEqual(['Select text', 'Copy all']);
  });
});
