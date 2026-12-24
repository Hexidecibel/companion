import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { createRef } from 'react';
import { InputBar, type InputBarHandle, type TerminalSendResult } from '../InputBar';

const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const enter = () => act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }); });

function setup(result: TerminalSendResult = true) {
  const onSend = vi.fn(async () => false);
  const onSendWithImages = vi.fn(async () => true);
  const onTerminalSend = vi.fn(async (): Promise<TerminalSendResult> => result);
  const ref = createRef<InputBarHandle>();
  const ui = (terminalMode: boolean) => (
    <InputBar ref={ref} onSend={onSend} onSendWithImages={onSendWithImages} onTerminalSend={onTerminalSend} terminalMode={terminalMode} />
  );
  const { rerender } = render(ui(false));
  return { onSend, onSendWithImages, onTerminalSend, ref, terminal: (on: boolean) => rerender(ui(on)) };
}

describe('InputBar: chat and terminal have a draft each', () => {
  it('a refused chat "no" is not in the terminal box, where Enter would approve', async () => {
    const t = setup();
    type('no');
    await enter();
    expect(box().value).toBe('no');
    t.terminal(true);
    expect(box().value).toBe('');
    await enter();
    expect(t.onTerminalSend).toHaveBeenCalledWith('');
    type('ls');
    t.terminal(false);
    expect(box().value).toBe('no');
    t.terminal(true);
    expect(box().value).toBe('ls');
  });

  it('a chat send that fails after the switch comes back in the chat box', async () => {
    let fail!: (v: boolean) => void;
    const t = setup();
    t.onSend.mockReturnValueOnce(new Promise<boolean>((r) => { fail = r; }));
    type('no');
    fireEvent.keyDown(box(), { key: 'Enter' });
    t.terminal(true);
    await act(async () => { fail(false); });
    expect(box().value).toBe('');
    t.terminal(false);
    expect(box().value).toBe('no');
  });

  it('attachments and prefill stay with the chat', async () => {
    const t = setup();
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    await act(async () => {
      fireEvent.paste(box(), { clipboardData: { items: [{ kind: 'file', getAsFile: () => file }] } });
    });
    expect(screen.getByText('a.txt')).toBeInTheDocument();
    t.terminal(true);
    expect(screen.queryByText('a.txt')).toBeNull();
    act(() => t.ref.current!.prefill('back again'));
    type('3');
    await enter();
    expect(t.onSendWithImages).not.toHaveBeenCalled();
    expect(t.onTerminalSend).toHaveBeenCalledWith('3');
    t.terminal(false);
    expect(box().value).toBe('back again');
    expect(screen.getByText('a.txt')).toBeInTheDocument();
  });

  it('refused in the terminal: the reason is shown and the text stays', async () => {
    const t = setup({ reason: 'Not sent: the terminal shows a prompt.' });
    t.terminal(true);
    type('no');
    await enter();
    expect(box().value).toBe('no');
    expect(screen.getByRole('alert')).toHaveTextContent('Not sent: the terminal shows a prompt.');
    type('3');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
