import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const { sendRequest } = vi.hoisted(() => ({ sendRequest: vi.fn() }));
vi.mock('../../services/ConnectionManager', () => ({
  connectionManager: { getConnection: () => ({ isConnected: () => true, sendRequest }) },
}));
vi.mock('../../hooks/useServers', () => ({ useServers: () => ({ getServer: () => undefined }) }));

import { TerminalPanel } from '../TerminalPanel';

const PROMPT = { question: 'Do you want to proceed?', options: [{ label: 'Yes' }, { label: 'No' }], signature: 'sig' };

/** Taps "No"; returns what was sent besides the polls. */
async function tapNo(prompt: object, reply: object = { success: true }) {
  let up: object | null = prompt;
  sendRequest.mockImplementation(async (type: string) => {
    if (type === 'get_terminal_output') return { success: true, payload: { output: 'x', choicePrompt: up } };
    if ('success' in reply && reply.success) up = null;
    return reply;
  });
  await act(async () => { render(<TerminalPanel serverId="s" tmuxSessionName="t" />); });
  await act(async () => { fireEvent.click(screen.getByText('No')); });
  return sendRequest.mock.calls.filter((c) => c[0] !== 'get_terminal_output');
}

describe('TerminalPanel: the rows of a prompt', () => {
  beforeEach(() => sendRequest.mockReset());

  it('answer the very prompt shown, with no Enter that the next one would get', async () => {
    expect(await tapNo(PROMPT)).toEqual([
      ['send_choice', expect.objectContaining({
        tmuxSessionName: 't', selectedIndices: [1], optionCount: 2, multiSelect: false, selectedLabels: ['No'], expectSignature: 'sig',
      })],
    ]);
    expect(screen.queryByText('No')).toBeNull();
  });

  it('a trust prompt says that it is one', async () => {
    expect((await tapNo({ ...PROMPT, kind: 'trust' }))[0][1]).toMatchObject({ promptKind: 'trust' });
  });

  it('refused: the reason, and the rows again', async () => {
    const message = 'Not answered: the prompt in the terminal changed or is gone. Nothing was pressed.';
    await tapNo(PROMPT, { success: false, error: 'stale_prompt', payload: { message } });
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.getByText('No')).toBeInTheDocument();
  });

  it.each([[{ ...PROMPT, multiSelect: true }], [{ ...PROMPT, signature: undefined }]])(
    'checkboxes, or a daemon that sends no signature: the number as guarded text', async (prompt) => {
      expect(await tapNo(prompt)).toEqual([['send_terminal_text', { sessionName: 't', text: '2' }]]);
    });
});
