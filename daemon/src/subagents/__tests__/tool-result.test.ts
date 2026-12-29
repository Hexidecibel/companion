import { toolDisplay, toolResultInfo } from '../tool-result';

const bash = (output: string, isError = false, command = 'npm test | tail') =>
  toolResultInfo({ name: 'Bash', input: { command }, output, isError });

describe('toolResultInfo', () => {
  it('a failing test through `| tail` (exit 0) is a failure', () => {
    expect(bash('FAIL src/a.test.ts\n  ✕ adds (3 ms)\n  ● math › adds\n').failed).toBe(true);
  });
  it.each([
    '  ✕ adds (3 ms)',
    '  ● math › adds',
    '--- FAIL: TestRetries (0.01s)',
    'FAILED tests/test_api.py::test_retries - AssertionError',
    'test api::retries ... FAILED',
    'FAIL  src/a.test.ts > suite > name',
    '\u001b[31mFAIL\u001b[0m src/a.test.ts',
    'src/a.ts(12,5): error TS2345: no',
    'src/a.ts:12:5 - error TS2345: no',
    'error[E0308]: mismatched types',
    'src/a.c:12:5: error: no',
  ])('failure line: %s', (line) => {
    expect(bash(`ok\n${line}\ndone`).failed).toBe(true);
    // Only a shell run is read this way: a file that contains the line is not a failure.
    expect(
      toolResultInfo({ name: 'Read', input: { file_path: '/a' }, output: line, isError: false })
        .failed
    ).toBe(false);
  });
  it('a passing run is not', () => {
    expect(bash('PASS src/a.test.ts\n  ✓ adds (3 ms)\nTests: 1 passed').failed).toBe(false);
  });
  it('a failing command with nothing recognisable is', () => {
    expect(bash('Exit code 2\nboom happened at 12:00:01', true, './run.sh').failed).toBe(true);
  });
  it('a user rejection is neither failure nor success', () => {
    const out = "The user doesn't want to proceed with this tool use.";
    expect(bash(out, true).failed).toBe(false);
    expect(
      toolResultInfo({ name: 'Edit', input: { file_path: '/a' }, output: out, isError: true })
    ).toMatchObject({ failed: false, isEdit: false });
  });
  it('edits: only successful ones count, with their file', () => {
    const edit = (isError: boolean) =>
      toolResultInfo({ name: 'Edit', input: { file_path: '/p/a.ts' }, output: 'x', isError });
    expect(edit(false)).toEqual({ failed: false, isEdit: true, file: '/p/a.ts' });
    expect(edit(true)).toEqual({ failed: true, isEdit: false, file: '/p/a.ts' });
  });
});

it('toolDisplay: command, file name, pattern, else the tool', () => {
  expect(toolDisplay('Bash', { command: 'npm  test\n' })).toBe('npm test');
  expect(toolDisplay('Read', { file_path: '/p/src/a.ts' })).toBe('a.ts');
  expect(toolDisplay('apply_patch', { files: ['/p/b.ts'] })).toBe('b.ts');
  expect(toolDisplay('Grep', { pattern: 'x', path: '/p' })).toBe('x');
  expect(toolDisplay('TodoWrite', {})).toBe('TodoWrite');
});
