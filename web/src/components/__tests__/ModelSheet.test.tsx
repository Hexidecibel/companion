import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ModelSheet, outcomeMessage } from '../ModelSheet';
import { modelChipText } from '../ModelChip';
import type { ModelOptionsResponse, SessionModelState } from '../../types/model';

const current: SessionModelState = { id: 'claude-opus-5-5', label: 'Opus 5.5', effort: 'medium', source: 'transcript' };
const claude: ModelOptionsResponse = {
  agent: 'claude',
  models: [
    { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], section: 'main' },
    { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: ['low', 'medium', 'high'], section: 'main' },
    { id: 'claude-haiku-5-5', label: 'Haiku 5.5', efforts: [], section: 'overflow' },
  ],
  extraEfforts: ['auto'],
  current,
  canSwitch: true,
  note: 'note text',
};

describe('modelChipText', () => {
  it('label + effort', () => {
    expect(modelChipText(current)).toBe('Opus 5.5 · medium');
    expect(modelChipText({ label: 'Default' })).toBe('Default');
    expect(modelChipText(null)).toBe('Model');
  });
});

describe('outcomeMessage', () => {
  it('maps outcomes', () => {
    expect(outcomeMessage({ outcome: 'applied' })).toBeNull();
    expect(outcomeMessage({ outcome: 'queued' })).toMatch(/when this turn ends/);
    expect(outcomeMessage({ outcome: 'refused', reason: 'draft' })).toMatch(/unsent text/);
    expect(outcomeMessage({ outcome: 'not_applied', reason: 'not_verified', message: 'Unknown option: x' })).toBe(
      'Unknown option: x'
    );
    expect(outcomeMessage({ error: 'Not connected' })).toBe('Not connected');
  });
});

describe('ModelSheet', () => {
  const setup = (options: ModelOptionsResponse | null, state: SessionModelState | null = current) => {
    const onApply = vi.fn(async () => ({ outcome: 'applied' as const }));
    const onCancelPending = vi.fn(async () => ({ outcome: 'cancelled' as const }));
    const onClose = vi.fn();
    render(
      <ModelSheet state={state} options={options} onApply={onApply} onCancelPending={onCancelPending} onClose={onClose} />
    );
    return { onApply, onCancelPending, onClose };
  };

  it('sends only what changed and closes on success', async () => {
    const { onApply, onClose } = setup(claude);
    const apply = screen.getByRole('button', { name: 'Apply to this chat' });
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'high' }));
    await act(async () => fireEvent.click(apply));
    expect(onApply).toHaveBeenCalledWith({ effort: 'high' });
    expect(onClose).toHaveBeenCalled();
  });

  it('drops an effort the new model does not offer', async () => {
    const { onApply } = setup(claude);
    fireEvent.click(screen.getByRole('button', { name: 'xhigh' }));
    fireEvent.click(screen.getByRole('button', { name: /Sonnet 5.5/ }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Apply to this chat' })));
    expect(onApply).toHaveBeenCalledWith({ model: 'claude-sonnet-5-5' });
  });

  it('hides overflow models behind More', () => {
    setup(claude);
    expect(screen.queryByRole('button', { name: /Haiku/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More models (1)' }));
    expect(screen.getByRole('button', { name: /Haiku/ })).toBeTruthy();
  });

  it('shows the reason when the switch is refused', async () => {
    const onApply = vi.fn(async () => ({ outcome: 'refused' as const, reason: 'prompt' as const }));
    render(
      <ModelSheet state={current} options={claude} onApply={onApply} onCancelPending={vi.fn()} onClose={vi.fn()} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'low' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Apply to this chat' })));
    expect(screen.getByRole('status').textContent).toMatch(/question is open/);
  });

  it('pending switch can be cancelled', async () => {
    const { onCancelPending } = setup(claude, { ...current, pending: { model: 'sonnet', label: 'Sonnet 5.5', expiresAt: 1 } });
    expect(screen.getByText(/Switching to Sonnet 5.5 when/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    expect(onCancelPending).toHaveBeenCalled();
  });

  it('read-only with the note when the daemon cannot switch', () => {
    setup({ ...claude, canSwitch: false, note: 'cannot switch here', extraEfforts: undefined });
    expect(screen.queryByRole('button', { name: 'Apply to this chat' })).toBeNull();
    expect(screen.getByText(/cannot switch here/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sonnet 5.5/ })).toBeDisabled();
  });

  it('Codex: switches model and effort', async () => {
    const codex: ModelOptionsResponse = {
      agent: 'codex',
      models: [
        { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', efforts: ['low', 'medium', 'high'], section: 'main' },
        { id: 'gpt-6-luna', label: 'GPT-6-Luna', efforts: ['low', 'medium', 'high', 'max'], section: 'main' },
      ],
      current: { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', effort: 'low', source: 'transcript' },
      canSwitch: true,
      note: 'Switches this chat only',
    };
    const { onApply } = setup(codex, codex.current);
    fireEvent.click(screen.getByRole('button', { name: /GPT-6-Luna/ }));
    fireEvent.click(screen.getByRole('button', { name: 'max' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Apply to this chat' })));
    expect(onApply).toHaveBeenCalledWith({ model: 'gpt-6-luna', effort: 'max' });
  });

  it('says what the session signs in with, and explains an overriding key', () => {
    const props = { state: current, options: claude, onApply: vi.fn(), onCancelPending: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<ModelSheet {...props} />);
    expect(screen.queryByText(/Signed in with/)).toBeNull();
    rerender(<ModelSheet {...props} auth={{ source: 'login' }} />);
    expect(screen.getByText('claude.ai login')).toBeTruthy();
    expect(screen.queryByText(/overriding/)).toBeNull();
    rerender(<ModelSheet {...props} auth={{ source: 'api_key', overridesLogin: true }} />);
    expect(screen.getByText('API key')).toBeTruthy();
    expect(screen.getByText(/overriding the claude.ai login/)).toBeTruthy();
  });

  it('loading state', () => {
    setup(null);
    expect(screen.getByText(/Loading models/)).toBeTruthy();
  });
});
