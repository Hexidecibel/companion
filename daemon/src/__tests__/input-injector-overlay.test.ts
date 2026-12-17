import { InputInjector } from '../input-injector';

// ---------------------------------------------------------------------------
// Mock child_process.execFile at the module level.
// InputInjector now runs tmux via async execFile (non-blocking) instead of the
// former blocking spawnSync. `mockSpawnSync` keeps its name for the assertions
// below — it records (cmd, args) and returns a spawnSync-style result object,
// which the execFile shim adapts into the (err, stdout, stderr) callback form.
// ---------------------------------------------------------------------------
const mockSpawnSync = jest.fn();
jest.mock('child_process', () => ({
  spawn: jest.fn(),
  execFile: (
    file: string,
    args: string[],
    _options: unknown,
    callback: (err: Error | null, stdout: string, stderr: string) => void
  ) => {
    const res = mockSpawnSync(file, args) as {
      status: number;
      stdout: Buffer;
      stderr: Buffer;
    };
    const stdout = res.stdout?.toString?.() ?? '';
    const stderr = res.stderr?.toString?.() ?? '';
    const err =
      res.status === 0 ? null : Object.assign(new Error('command failed'), { code: res.status });
    callback(err, stdout, stderr);
    return { on: () => {} };
  },
}));

// Helper to build tmux result values (spawnSync-style shape, adapted above)
function ok(stdout = '') {
  return { status: 0, stdout: Buffer.from(stdout), stderr: Buffer.from('') };
}
function fail(stderr = '') {
  return { status: 1, stdout: Buffer.from(''), stderr: Buffer.from(stderr) };
}

describe('InputInjector overlay dismissal', () => {
  let injector: InputInjector;

  beforeEach(() => {
    injector = new InputInjector('test-session');
    mockSpawnSync.mockReset();
    // Default: session exists
    mockSpawnSync.mockReturnValue(ok());
  });

  // -----------------------------------------------------------------------
  // Helpers to inspect calls
  // -----------------------------------------------------------------------
  function callArgs(): string[][] {
    return mockSpawnSync.mock.calls.map((c: unknown[]) => [c[0] as string, ...(c[1] as string[])]);
  }

  function sentKeys(): string[][] {
    return callArgs().filter((a) => a[0] === 'tmux' && a[1] === 'send-keys');
  }

  function capturedPanes(): string[][] {
    return callArgs().filter((a) => a[0] === 'tmux' && a[1] === 'capture-pane');
  }

  // -----------------------------------------------------------------------
  // Pattern: Background tasks panel
  // -----------------------------------------------------------------------
  it('sends Escape before input when background tasks overlay is detected', async () => {
    const bgTasksPanel = [
      '  ┃ Agent (local)                                  running  ┃',
      '  ┃                                                         ┃',
      '  ┃ ↑↓ to select · Enter to view · Esc to close            ┃',
    ].join('\n');

    mockSpawnSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === 'has-session') return ok();
      if (args[0] === 'capture-pane') return ok(bgTasksPanel);
      if (args[0] === 'send-keys') return ok();
      return ok();
    });

    await injector.sendInput('hello', 'test-session');

    // Captured the pane, sent Escape, re-captured (draft check), then sent the input
    expect(capturedPanes().length).toBe(2);
    const keys = sentKeys();
    // First send-keys should be Escape
    expect(keys[0]).toContain('Escape');
    // Then literal text and Enter
    expect(keys.some((k) => k.includes('-l'))).toBe(true);
  });

  // -----------------------------------------------------------------------
  // Pattern: Generic "Esc to close" overlay
  // -----------------------------------------------------------------------
  it('does not treat conversation text "Press Esc to close" as an overlay', async () => {
    const conversationText = 'Some panel content\nPress Esc to close';

    mockSpawnSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === 'has-session') return ok();
      if (args[0] === 'capture-pane') return ok(conversationText);
      if (args[0] === 'send-keys') return ok();
      return ok();
    });

    await injector.sendInput('test', 'test-session');

    const keys = sentKeys();
    expect(keys.every((k) => !k.includes('Escape'))).toBe(true);
  });

  it('sends Escape for the shell details panel ("Esc/Enter/Space to close")', async () => {
    const details = [
      '  Shell details',
      '  Status:   running',
      '  Command:  sleep 120',
      '  ← to go back · Esc/Enter/Space to close · x to stop',
    ].join('\n');

    mockSpawnSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === 'capture-pane') return ok(details);
      return ok();
    });

    await injector.sendInput('test', 'test-session');

    expect(sentKeys()[0]).toContain('Escape');
  });

  // -----------------------------------------------------------------------
  // No overlay — input sent directly
  // -----------------------------------------------------------------------
  it('does not send Escape when no overlay is detected', async () => {
    const normalPrompt = '> waiting for input...';

    mockSpawnSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === 'has-session') return ok();
      if (args[0] === 'capture-pane') return ok(normalPrompt);
      if (args[0] === 'send-keys') return ok();
      return ok();
    });

    await injector.sendInput('hello', 'test-session');

    const keys = sentKeys();
    // No Escape key sent
    expect(keys.every((k) => !k.includes('Escape'))).toBe(true);
    // Input was still sent
    expect(keys.some((k) => k.includes('-l'))).toBe(true);
  });

  // -----------------------------------------------------------------------
  // Capture failure — fail open
  // -----------------------------------------------------------------------
  it('proceeds with input when pane capture fails', async () => {
    mockSpawnSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === 'has-session') return ok();
      if (args[0] === 'capture-pane') return fail('pane not found');
      if (args[0] === 'send-keys') return ok();
      return ok();
    });

    const result = await injector.sendInput('hello', 'test-session');

    // Should still succeed — fail open
    expect(result).toBe(true);
    const keys = sentKeys();
    // No Escape (capture returned empty string from fail)
    expect(keys.every((k) => !k.includes('Escape'))).toBe(true);
    // Input was sent
    expect(keys.some((k) => k.includes('-l'))).toBe(true);
  });

  // -----------------------------------------------------------------------
  // sendChoice also dismisses overlays
  // -----------------------------------------------------------------------
  it('dismisses overlay before sending choice', async () => {
    const overlay = '↑↓ to select · Enter to view · Esc to close';

    mockSpawnSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === 'has-session') return ok();
      if (args[0] === 'capture-pane') return ok(overlay);
      if (args[0] === 'send-keys') return ok();
      return ok();
    });

    await injector.sendChoice([0], 3, false, undefined, 'test-session');

    const keys = sentKeys();
    expect(keys[0]).toContain('Escape');
  });

  // -----------------------------------------------------------------------
  // cancelInput also dismisses overlays
  // -----------------------------------------------------------------------
  it('dismisses overlay before sending Ctrl+C', async () => {
    const overlay = 'Esc to close';

    mockSpawnSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === 'has-session') return ok();
      if (args[0] === 'capture-pane') return ok(overlay);
      if (args[0] === 'send-keys') return ok();
      return ok();
    });

    await injector.cancelInput('test-session');

    const keys = sentKeys();
    // First send-keys is Escape (dismiss), second is C-c (cancel)
    expect(keys[0]).toContain('Escape');
    expect(keys[1]).toContain('C-c');
  });

  // -----------------------------------------------------------------------
  // Pattern matching: doesn't match normal content containing "Esc"
  // -----------------------------------------------------------------------
  it('does not false-positive on "Esc" in normal text', async () => {
    const normalText = 'Press Escape to exit vim. Use :wq to save.';

    mockSpawnSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === 'has-session') return ok();
      if (args[0] === 'capture-pane') return ok(normalText);
      if (args[0] === 'send-keys') return ok();
      return ok();
    });

    await injector.sendInput('hello', 'test-session');

    const keys = sentKeys();
    // "Escape" in normal text should NOT trigger overlay dismissal
    // (pattern matches "Esc to close", not "Escape")
    expect(keys.every((k) => !k.includes('Escape'))).toBe(true);
  });
  // -----------------------------------------------------------------------
  // Long typed text (Claude): chunked so no tmux command exceeds its limit
  // -----------------------------------------------------------------------
  it('types a long message in chunks of at most 4 KB, then one Enter', async () => {
    const big = ('héllo wörld 😀 ' + 'x'.repeat(60) + '\n').repeat(700); // ~60 KB
    const result = await injector.sendInput(big, 'test-session');
    expect(result).toBe(true);
    const typed = sentKeys().filter((k) => k.includes('-l'));
    expect(typed.length).toBeGreaterThan(10);
    for (const k of typed) {
      expect(k.slice(0, 6)).toEqual(['tmux', 'send-keys', '-t', 'test-session', '-l', '--']);
      expect(Buffer.byteLength(k[6], 'utf8')).toBeLessThanOrEqual(4096);
    }
    expect(typed.map((k) => k[6]).join('')).toBe(big);
    const keys = sentKeys();
    expect(keys[keys.length - 1]).toEqual(['tmux', 'send-keys', '-t', 'test-session', 'Enter']);
    expect(keys.filter((k) => k.includes('Enter'))).toHaveLength(1);
  });

  it('stops at the first failed chunk and never sends Enter', async () => {
    let typedCalls = 0;
    mockSpawnSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === 'send-keys' && args.includes('-l')) {
        typedCalls++;
        if (typedCalls === 2) return fail('command too long');
      }
      return ok();
    });
    const result = await injector.sendInput('y'.repeat(20000), 'test-session');
    expect(result).toBe(false);
    expect(typedCalls).toBe(2);
    expect(sentKeys().some((k) => k.includes('Enter'))).toBe(false);
  });
});
