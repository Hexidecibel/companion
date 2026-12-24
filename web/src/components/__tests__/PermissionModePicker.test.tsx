import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionModeOption } from '../../types/permissionMode';

type Resp = { success: boolean; payload?: unknown; error?: string };
let handler: (type: string, payload: unknown) => Resp | Promise<Resp>;
const calls: Array<{ type: string; payload: Record<string, unknown> }> = [];
const conn = {
  isConnected: () => true,
  onMessage: () => () => undefined,
  onReconnect: () => () => undefined,
  sendRequest: async (type: string, payload?: unknown) => {
    calls.push({ type, payload: (payload ?? {}) as Record<string, unknown> });
    return handler(type, payload);
  },
};
vi.mock('../../services/ConnectionManager', () => ({ connectionManager: { getConnection: () => conn } }));

import { NewProjectModal } from '../NewProjectModal';
import { NewSessionPanel } from '../NewSessionPanel';
import {
  launchModeError,
  permissionModeLabel,
  readStoredLaunchMode,
  writeStoredLaunchMode,
} from '../../services/permissionModes';
import { writeStoredAgent } from '../AgentPicker';

const options: PermissionModeOption[] = [
  { mode: 'bypassPermissions' },
  { mode: 'auto' },
  { mode: 'acceptEdits' },
  { mode: 'plan' },
  { mode: 'manual' },
];
const old: Resp = { success: false, error: 'Unknown message type: get_permission_mode' };
const modes = (o = options): Resp => ({ success: true, payload: { current: null, options: o, canSwitch: false } });
let modeReply: () => Resp | Promise<Resp>;

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  modeReply = () => modes();
  handler = (type) => {
    if (type === 'get_permission_mode') return modeReply();
    if (type === 'get_project_dirs')
      return { success: true, payload: { recents: [{ path: '/p/one', name: 'one', lastUsed: 1 }], favorites: [] } };
    if (type === 'list_tmux_sessions') return { success: true, payload: { sessions: [] } };
    if (type === 'browse_directories') return { success: true, payload: { currentPath: '/p', entries: [] } };
    if (type === 'create_tmux_session') return { success: true, payload: {} };
    if (type === 'get_scaffold_templates')
      return { success: true, payload: { templates: [{ id: 'blank', name: 'Blank', description: '', tags: [], score: 0.9 }] } };
    if (type === 'scaffold_preview') return { success: true, payload: { files: ['CLAUDE.md'], projectPath: '/p/x' } };
    if (type === 'scaffold_create')
      return { success: true, payload: { success: true, projectPath: '/p/x', filesCreated: ['CLAUDE.md'] } };
    if (type === 'scaffold_open_session') return { success: true, payload: { sessionName: 'x' } };
    return { success: false, error: 'Unknown message type' };
  };
});

const sent = (type: string) => calls.filter((c) => c.type === type).map((c) => c.payload);
const SELECT = 'Permission mode for the new session';

describe('launch mode helpers', () => {
  it('labels, storage (bypass by default, junk ignored)', () => {
    expect(permissionModeLabel('manual')).toBe('Ask first');
    expect(readStoredLaunchMode('s')).toBe('bypassPermissions');
    writeStoredLaunchMode('s', 'auto');
    expect(readStoredLaunchMode('s')).toBe('auto');
    expect(readStoredLaunchMode('t')).toBe('bypassPermissions');
    localStorage.setItem('new-session-permission-mode:s', 'root');
    expect(readStoredLaunchMode('s')).toBe('bypassPermissions');
  });

  it('bypass needs no check; other modes are checked against the daemon', async () => {
    expect(await launchModeError(conn, 'bypassPermissions')).toBeNull();
    expect(calls).toHaveLength(0);
    expect(await launchModeError(conn, 'auto')).toBeNull();
    modeReply = () => old;
    expect(await launchModeError(conn, 'auto')).toMatch(/cannot start a chat in Auto/);
    modeReply = () => modes([{ mode: 'bypassPermissions' }, { mode: 'auto', unavailable: 'Turned off by your admin' }]);
    expect(await launchModeError(conn, 'auto')).toMatch(/Turned off by your admin/);
    modeReply = () => Promise.reject(new Error('Request timeout'));
    expect(await launchModeError(conn, 'auto')).toMatch(/Could not check/);
  });
});

describe('NewSessionPanel', () => {
  const setup = () => render(<NewSessionPanel serverId="s" serverName="S" onCreated={() => {}} onClose={() => {}} />);
  const start = async () => {
    fireEvent.click(await screen.findByText('one'));
    await waitFor(() => expect(calls.some((c) => c.type === 'create_tmux_session')).toBe(true));
  };

  it('starts in bypass and leaves the field out', async () => {
    setup();
    const select = (await screen.findByLabelText(SELECT)) as HTMLSelectElement;
    expect(select.value).toBe('bypassPermissions');
    expect([...select.options].map((o) => o.text)).toEqual(['Bypass', 'Auto', 'Accept edits', 'Plan', 'Ask first']);
    await start();
    expect(sent('create_tmux_session')[0]).not.toHaveProperty('permissionMode');
  });

  it('sends another mode and remembers it', async () => {
    setup();
    fireEvent.change(await screen.findByLabelText(SELECT), { target: { value: 'auto' } });
    expect(readStoredLaunchMode('s')).toBe('auto');
    await start();
    expect(sent('create_tmux_session')[0]).toMatchObject({ permissionMode: 'auto' });
  });

  it('is hidden for Codex, and nothing is sent', async () => {
    writeStoredAgent('s', 'codex');
    writeStoredLaunchMode('s', 'auto');
    setup();
    await start();
    expect(screen.queryByLabelText(SELECT)).toBeNull();
    expect(sent('create_tmux_session')[0]).not.toHaveProperty('permissionMode');
  });

  it('older daemon: hidden, a remembered mode is never sent', async () => {
    modeReply = () => old;
    writeStoredLaunchMode('s', 'auto');
    setup();
    await screen.findByText('one');
    await start();
    expect(screen.queryByLabelText(SELECT)).toBeNull();
    expect(sent('create_tmux_session')[0]).not.toHaveProperty('permissionMode');
  });

  it('daemon does not answer: a remembered mode does not turn into bypass', async () => {
    modeReply = () => Promise.reject(new Error('Request timeout'));
    writeStoredLaunchMode('s', 'plan');
    setup();
    fireEvent.click(await screen.findByText('one'));
    expect(await screen.findByText(/Could not check/)).toBeTruthy();
    expect(sent('create_tmux_session')).toHaveLength(0);
  });
});

describe('NewProjectModal', () => {
  const toOptions = async () => {
    const view = render(<NewProjectModal serverId="s" onClose={() => {}} />);
    fireEvent.change(view.container.querySelector('input[type="text"]')!, { target: { value: 'x' } });
    fireEvent.click(screen.getByText('Choose Template'));
    const next = screen.getByText('Configure Options') as HTMLButtonElement;
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.click(next);
  };
  const finish = async () => {
    fireEvent.click(screen.getByText('Preview Files'));
    const create = (await screen.findByText('Create Project')) as HTMLButtonElement;
    await waitFor(() => expect(create.disabled).toBe(false));
    fireEvent.click(create);
    fireEvent.click(await screen.findByText('Open Session'));
    await waitFor(() => expect(sent('scaffold_open_session')).toHaveLength(1));
    const create0 = sent('scaffold_create')[0] as { options: { bypassPermissions: boolean } };
    return { bypass: create0.options.bypassPermissions, open: sent('scaffold_open_session')[0] };
  };

  it('Claude: picker instead of the checkbox; Bypass writes the project setting', async () => {
    await toOptions();
    await screen.findByLabelText(SELECT);
    expect(screen.queryByLabelText('Bypass permission prompts')).toBeNull();
    const r = await finish();
    expect(r.bypass).toBe(true);
    expect(r.open).not.toHaveProperty('permissionMode');
  });

  it('Claude: another mode goes on the open request only', async () => {
    await toOptions();
    fireEvent.change(await screen.findByLabelText(SELECT), { target: { value: 'manual' } });
    const r = await finish();
    expect(r.bypass).toBe(false);
    expect(r.open).toMatchObject({ permissionMode: 'manual' });
  });

  it('Claude on an older daemon keeps the checkbox', async () => {
    modeReply = () => old;
    writeStoredLaunchMode('s', 'auto');
    await toOptions();
    fireEvent.click(await screen.findByLabelText('Bypass permission prompts'));
    expect(screen.queryByLabelText(SELECT)).toBeNull();
    const r = await finish();
    expect(r.bypass).toBe(false);
    expect(r.open).not.toHaveProperty('permissionMode');
  });

  it('Codex keeps the checkbox', async () => {
    writeStoredAgent('s', 'codex');
    await toOptions();
    fireEvent.click(screen.getByLabelText('Bypass permission prompts'));
    const r = await finish();
    expect(r.bypass).toBe(false);
    expect(r.open).toMatchObject({ agent: 'codex', permissionMode: 'default' });
  });
});
