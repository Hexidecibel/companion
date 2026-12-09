import { parsePpid, findPaneAncestor, parsePaneList, resolveCallerSession } from '../caller';

describe('threads caller', () => {
  it('parses the ppid after the comm field, even with spaces and parens', () => {
    expect(parsePpid('1234 (node) S 77 1234 1234 0')).toBe(77);
    expect(parsePpid('99 (weird (name) x) R 5 6 7')).toBe(5);
    expect(parsePpid('garbage')).toBeNull();
  });

  it('walks ppids up to a pane pid', () => {
    const parents: Record<number, number> = { 500: 400, 400: 300, 300: 1 };
    const byPid = new Map([[300, 'codex-a']]);
    expect(findPaneAncestor(500, byPid, (p) => parents[p] ?? null)).toBe('codex-a');
    expect(findPaneAncestor(500, new Map(), (p) => parents[p] ?? null)).toBeNull();
  });

  it('stops on a ppid cycle', () => {
    expect(findPaneAncestor(10, new Map(), (p) => (p === 10 ? 11 : 10))).toBeNull();
  });

  it('parses tmux pane lists', () => {
    const m = parsePaneList('%1\t300\tcodex-a\n%2\t310\tother\n\nbad line\n');
    expect(m.byPid.get(300)).toBe('codex-a');
    expect(m.byPaneId.get('%2')).toBe('other');
  });

  const panes = async () => parsePaneList('%1\t300\tcodex-a\n%2\t310\tother\n');

  it('prefers an existing explicit session, then pid, then pane', async () => {
    const readPpid = (p: number) => (p === 900 ? 310 : null);
    expect(
      await resolveCallerSession(
        { sessionName: 'codex-a', pid: 900 },
        { listPanes: panes, readPpid }
      )
    ).toEqual({
      sessionName: 'codex-a',
      via: 'explicit',
    });
    expect(
      await resolveCallerSession(
        { sessionName: 'gone', pid: 900, tmuxPane: '%1' },
        { listPanes: panes, readPpid }
      )
    ).toEqual({
      sessionName: 'other',
      via: 'pid',
    });
    expect(
      await resolveCallerSession({ pid: 12345, tmuxPane: '%1' }, { listPanes: panes, readPpid })
    ).toEqual({
      sessionName: 'codex-a',
      via: 'pane',
    });
    expect(await resolveCallerSession({ pid: 12345 }, { listPanes: panes, readPpid })).toEqual({
      sessionName: null,
      via: 'none',
    });
    expect(await resolveCallerSession(undefined, { listPanes: panes })).toEqual({
      sessionName: null,
      via: 'none',
    });
  });
});
