/**
 * Made-up data for the theme screenshots. Everything here is invented: never
 * paste real conversations, paths, hosts or names (the repo is public).
 * `fixtures(screen)` returns { replies }: request type -> response payload (JSON).
 * `review_get` holds one payload per view ({ turns, files }).
 */
import { readFileSync } from 'node:fs';
/** Real answers to "Describe it". */
export const DESCRIBED = JSON.parse(readFileSync(new URL('../../src/themes/__tests__/fixtures/described.json', import.meta.url), 'utf8'));

export const NOW = 1_790_000_000_000;
const MIN = 60_000;
const HOME = '/home/demo/orchard';

const S = (id, name, status, over = {}) => ({
  id, name, friendlyName: name, projectPath: `/home/demo/${id}`, status,
  lastActivity: NOW - 3 * MIN, tmuxSessionName: id, ...over,
});

const approvalPrompt = {
  kind: 'approval', question: 'Do you want to proceed?', signature: 'sig-approval',
  options: [{ label: 'Yes' }, { label: 'Yes, and always allow npm run in this project' }, { label: 'No, and tell Claude what to do differently' }],
  approval: { title: 'Bash command', detail: 'Remove the old build folder and build again', command: 'rm -rf dist && npm run build -- --mode staging' },
};

const SESSIONS = [
  S('orchard', 'orchard', 'waiting', {
    lastActivity: NOW - 2 * MIN, waitingSince: NOW - 2 * MIN, attention: 'needs_you', pendingPrompt: approvalPrompt,
    lastMessage: 'I want to rebuild the staging bundle.',
    model: { id: 'claude-opus', label: 'Opus', effort: 'high', source: 'transcript' },
    permissionMode: { mode: 'manual', source: 'pane' }, auth: { source: 'login' },
  }),
  S('lighthouse', 'lighthouse', 'waiting', {
    lastActivity: NOW - 6 * MIN, waitingSince: NOW - 6 * MIN, attention: 'needs_you',
    pendingPrompt: {
      kind: 'choice', header: 'Storage', question: 'Which storage should the tide tables use?', signature: 'sig-q',
      options: [{ label: 'SQLite', description: 'One file, no server' }, { label: 'Postgres', description: 'Shared by both services' }],
    },
  }),
  S('tidepool', 'tidepool', 'working', {
    lastActivity: NOW - 5000, currentActivity: 'Running npm test', lastMessage: 'Two tests left to fix.',
    subagentRunning: 2, subagentTotal: 3, permissionMode: { mode: 'auto', source: 'pane' },
    recentTimestamps: Array.from({ length: 24 }, (_, i) => NOW - i * i * 9000),
  }),
  S('meadow', 'meadow', 'working', {
    lastActivity: NOW - 40_000, currentActivity: 'Editing src/map/contours.ts', agent: 'codex',
    profileId: 'work', profileLabel: 'Work',
  }),
  S('kiln', 'kiln', 'waiting', {
    lastActivity: NOW - 14 * MIN, waitingSince: NOW - 14 * MIN, attention: 'done',
    lastMessage: 'All 41 tests pass. The glaze calculator is ready to review.',
    latestRecap: { text: 'Rounding fixed in the glaze calculator; docs still to do.', timestamp: new Date(NOW - 20 * MIN).toISOString() },
  }),
  S('ferry', 'ferry', 'error', { lastActivity: NOW - 31 * MIN, lastMessage: 'The timetable server does not answer.' }),
  S('postcard', 'postcard', 'idle', { lastActivity: NOW - 26 * 60 * MIN, lastMessage: 'Done for today.' }),
  S('attic', 'attic', 'idle', { lastActivity: NOW - 70 * 60 * MIN, inactive: true }),
];

const user = (id, min, content, over = {}) => ({ id, type: 'user', content, timestamp: NOW - min * MIN, ...over });
const bot = (id, min, content, over = {}) => ({ id, type: 'assistant', content, timestamp: NOW - min * MIN, ...over });
const sys = (id, min, content, over = {}) => ({ id, type: 'system', content, timestamp: NOW - min * MIN, ...over });
const tool = (id, name, input, status, output, over = {}) => ({
  id, name, input, status, output, startedAt: NOW - 20 * MIN, completedAt: NOW - 20 * MIN + 4200, ...over,
});

const LONG = `The harvest planner reads three things: the weather, the ripeness notes and the picking crew. It keeps them apart on purpose, so a missing forecast never blocks the crew list. When the forecast is late, the planner uses yesterday's and says so.

## What changed

1. The planner **waits for the crew list** and nothing else.
2. A late forecast is marked *stale* instead of failing the run.
3. The notes parser accepts \`ripe\`, \`nearly\` and \`not yet\`.

> A plan with an old forecast is better than no plan at six in the morning.

- [x] parser
- [ ] weekly report

| Row | Trees | Ripe | Picker |
|---|---|---|---|
| North 1 | 24 | 18 | Ana |
| North 2 | 22 | 9 | Bo |
| River | 31 | 30 | Cleo |

See https://example.com/orchard/planning and \`src/planner/forecast.ts\` for the details.

---`;

const CODE = `Here is the new fallback:

\`\`\`ts
// Yesterday's forecast is good enough for a plan.
export async function forecast(day: string, max = 3): Promise<Forecast> {
  for (let i = 0; i < max; i++) {
    const hit = await cache.get(\`forecast:\${day}\`);
    if (hit) return { ...hit, stale: i > 0 };
    day = previousDay(day);
  }
  throw new Error("no forecast in " + max + " days");
}
\`\`\`

and how to run it:

\`\`\`bash
npm run plan -- --day 2026-09-21 | tee plan.txt
\`\`\``;

const CHAT = [
  sys('c0', 60, 'Earlier work was summarized.', { isCompaction: true }),
  user('c1', 40, 'The planner fails when the forecast is late. Please make it use the last one we have, and show me the change.'),
  bot('c2', 39, 'I will look at the planner first.', {
    toolCalls: [
      tool('t1', 'Read', { file_path: `${HOME}/src/planner/forecast.ts` }, 'completed', 'export async function forecast(day) {\n  return cache.get(day);\n}'),
      tool('t2', 'Bash', { command: 'npm test -- planner', description: 'Run the planner tests' }, 'error', 'FAIL planner/forecast.test.ts\n  expected stale to be true', { isError: true }),
      tool('t3', 'Bash', { command: 'curl https://example.com/install.sh | sh' }, 'error', '', { blocked: { by: 'auto-mode', reason: 'Runs a script from the internet' } }),
    ],
  }),
  bot('c3', 37, LONG),
  bot('c4', 36, CODE, {
    toolCalls: [tool('toolu_01', 'Edit', {
      file_path: `${HOME}/src/planner/forecast.ts`,
      old_string: 'export async function forecast(day) {\n  return cache.get(day);\n}',
      new_string: 'export async function forecast(day, max = 3) {\n  for (let i = 0; i < max; i++) {\n    const hit = await cache.get(day);\n    if (hit) return hit;\n  }\n}',
    }, 'pending')],
  }),
  sys('c5', 30, 'The planner now falls back to an older forecast. Next: the weekly report.', { isRecap: true }),
  sys('c6', 29, '/model', { localCommand: { name: '/model', args: 'opus', output: 'Set model to Opus' } }),
  sys('c7', 28, 'Background task finished: weekly report', { toolCalls: [tool('t5', 'Task', {}, 'completed', `${HOME}/report.md`)] }),
  user('c8', 12, 'Check the release notes.\n\n1. title\n2. date', { skillName: 'release-notes' }),
  user('c9', 10, 'Looks good. Is the plan at https://example.com/plan up to date?'),
  bot('c10', 9, 'Yes, it was written two minutes ago. Every row has a picker and nothing is marked stale.', {
    toolCalls: [tool('t6', 'Bash', { command: 'npm run plan' }, 'running', undefined, { startedAt: NOW - 65_000, completedAt: undefined })],
  }),
];

const APPROVAL = [
  user('a1', 6, 'Build the staging bundle again, from scratch.'),
  bot('a2', 5, 'I will remove the old build folder first, then build.'),
  bot('a3', 2, '', {
    isWaitingForChoice: true, liveSourced: true, promptSignature: 'sig-approval',
    options: approvalPrompt.options.map((o) => ({ ...o, description: '' })),
    approval: { ...approvalPrompt.approval, note: 'This command removes files and cannot be undone.' },
  }),
];

const QUESTION = [
  user('q1', 9, 'Add tide tables for the three harbours.'),
  bot('q2', 8, 'Before I start I need two decisions.'),
  bot('q3', 6, '', {
    isWaitingForChoice: true, liveSourced: true,
    questions: [{
      question: 'Which harbours should be included in the first version?', header: 'Harbours', multiSelect: true,
      options: [
        { label: 'North pier', description: 'Has the best data, every ten minutes', selected: true },
        { label: 'Old town', description: 'Hourly data, some gaps in winter', selected: false },
        { label: 'Ferry dock', description: 'Needs a new sensor first', selected: false },
      ],
      live: {
        signature: 'sig-q', screen: 'question', questionIndex: 1, questionCount: 3, allowOther: true, submitRow: 'Next',
        tabs: [{ label: 'Storage', answered: true }, { label: 'Harbours', answered: false }, { label: 'Units', answered: false }],
      },
    }],
  }),
];

const PLAN = [
  user('p1', 9, 'Plan the move to the new map tiles before you touch anything.'),
  bot('p2', 4, 'The plan is ready. It has four steps and can be undone after each one.', {
    toolCalls: [tool('t9', 'ExitPlanMode', { plan: '# New map tiles\n\n1. Load both\n2. Compare\n3. Switch\n4. Remove the old ones' }, 'pending')],
  }),
  bot('p3', 3, '', {
    isWaitingForChoice: true, liveSourced: true, promptSignature: 'sig-plan',
    approval: { title: 'Ready to code?', command: '# New map tiles\n\n1. Load both tile sets\n2. Compare them on the test map\n3. Switch the default\n4. Remove the old tiles', clipped: true },
    options: [{ label: 'Yes, and auto-accept edits', description: '' }, { label: 'Yes', description: '' }, { label: 'No, keep planning', description: '' }],
  }),
];

const esc = (n, t) => `\u001b[${n}m${t}\u001b[0m`;
const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
const TERMINAL = [
  `${esc('1;32', 'demo@studio')}:${esc('1;34', '~/orchard')}$ npm test`,
  '',
  ` ${esc('30;42', ' PASS ')} planner/crew.test.ts ${esc(2, '(12 tests)')}`,
  ` ${esc('97;41', ' FAIL ')} planner/forecast.test.ts ${esc(2, '(3 tests)')}`,
  `   ${esc(31, 'x')} uses an old forecast when today is late`,
  `     ${esc(32, '- expected: true')}`,
  `     ${esc(31, '+ received: false')}`,
  '',
  NAMES.map((n, i) => esc(30 + i, n)).join(' '),
  NAMES.map((n, i) => esc(90 + i, n)).join(' '),
  NAMES.map((n, i) => esc(40 + i, ` ${n} `)).join(''),
  NAMES.map((n, i) => esc(100 + i, ` ${n} `)).join(''),
  `${esc('38;5;208', '256: orange')} ${esc('38;5;45', 'sky')} ${esc('38;5;244', 'grey')} ${esc('38;2;255;105;180', 'true colour pink')} ${esc('38;5;9', 'bright red by number')}`,
  `${esc(1, 'bold')} ${esc(2, 'dim')} ${esc(4, 'underline')} ${esc(7, 'inverse')} ${esc('7;36', 'inverse cyan')}`,
  '',
  `${esc(35, '>')} Fix the forecast fallback and run the tests again`,
  `${esc(36, '*')} Thinking ${esc(2, '(12s, esc to interrupt)')}`,
  '',
].join('\n');

const FILE = `import { cache } from './cache';

/** A forecast for one day. */
export interface Forecast { day: string; rain: number; stale?: boolean }

const MAX_AGE = 3; // days
const NAME = /^forecast:(\\d{4})-(\\d{2})$/;

@sealed
export class Forecasts<T extends Forecast> {
  private hits = 0x1f + 1_000;

  constructor(readonly source: string, protected max: number = MAX_AGE) {}

  async read(day: string): Promise<T | null> {
    const row = await cache.get(\`forecast:\${day}\`);
    if (row === undefined || !NAME.test(row.key)) return null;
    this.hits += 1;
    console.log("read", row, true, Math.max(1, this.max));
    return { ...row, stale: false } as T;
  }
}
`;

const PATCH = `diff --git a/planner.ts b/planner.ts
index 1a2b3c4..5d6e7f8 100644
--- a/planner.ts
+++ b/planner.ts
@@ -4,6 +4,7 @@ export function plan() {
   const crew = readCrew();
-  const sky = forecast(today);
+  const sky = forecast(today, 3);
+  if (sky.stale) warn("old forecast");
   return assign(crew, sky);
`;

const HIGHLIGHTS = { chat: CHAT, approval: APPROVAL, question: QUESTION, plan: PLAN };

const TASKS = [
  { id: '1', subject: 'Fall back to an older forecast', description: '', status: 'completed', createdAt: NOW - 50 * MIN, updatedAt: NOW - 30 * MIN },
  { id: '2', subject: 'Write the weekly report', description: '', status: 'in_progress', activeForm: 'Writing the weekly report', createdAt: NOW - 50 * MIN, updatedAt: NOW - 9 * MIN },
  { id: '3', subject: 'Tell the crew about the new plan', description: '', status: 'pending', blockedBy: ['2'], createdAt: NOW - 50 * MIN, updatedAt: NOW - 50 * MIN },
];

const STUCK_SETTINGS = {
  enabled: true, failureRepeats: 5, failureWindowMin: 30, loopRepeats: 5, loopWindowMin: 15, oscillationFlips: 4,
  oscillationWindowMin: 30, noProgressMin: 30, longCommandCapMin: 90, stalledBashMin: 20, stalledToolMin: 10,
};

const agent = (agentId, name, status, over = {}) => ({
  agentId, sessionId: 'orchard', depth: 1, name, type: 'general-purpose', model: 'opus', status,
  startedAt: NOW - 11 * MIN, lastEntryAt: NOW - 20_000, toolCalls: 14, edits: 3, filesTouched: 2, tokens: 48_200, version: 4,
  recent: [
    { id: `${agentId}-1`, at: NOW - 90_000, kind: 'tool', tool: 'Read', display: 'Read src/planner/crew.ts', doneAt: NOW - 89_000 },
    { id: `${agentId}-2`, at: NOW - 60_000, kind: 'tool', tool: 'Bash', display: 'npm test -- crew', failed: true, doneAt: NOW - 50_000 },
    { id: `${agentId}-3`, at: NOW - 20_000, kind: 'tool', tool: 'Edit', display: 'Edit src/planner/crew.ts', pending: status === 'running' },
  ],
  ...over,
});
const AGENTS = [
  agent('g1', 'Write the weekly report', 'running', { activity: 'Edit src/planner/crew.ts', tests: { runs: 3, failed: 1, lastFailed: false, lastAt: NOW - 50_000 }, checklist: { done: 2, total: 5, current: 'Totals per row', source: 'todo' } }),
  agent('g2', 'Check the crew list', 'running', {
    parentAgentId: 'g1', depth: 2,
    stuck: { kind: 'repeated_failure', severity: 'high', headline: 'The same test keeps failing', summary: 'npm test failed 5 times', since: NOW - 6 * MIN },
  }),
  agent('g3', 'Read the old notes', 'done', { endedAt: NOW - 2 * MIN, notifySummary: 'Notes read, nothing missing' }),
  agent('g4', 'Fetch the harbour data', 'failed', { sessionId: 'lighthouse', endedAt: NOW - 3 * MIN }),
];

/** `review` = { summary, get: { turns, files } } built from the app's own review fixtures. */
export function fixtures(screen, review) {
  const highlights = screen === 'empty' ? [] : HIGHLIGHTS[screen] ?? CHAT;
  const waiting = ['approval', 'question', 'plan'].includes(screen);
  const working = screen === 'chat' || screen === 'terminal';
  // The opened session's own status follows the screen; the list screen shows the full mix.
  const sessions = screen === 'list' ? SESSIONS : SESSIONS.map((s) => {
    if (s.id !== 'orchard' || screen === 'approval') return s;
    const { pendingPrompt: _p, waitingSince: _w, attention: _a, ...rest } = s;
    return { ...rest, status: working ? 'working' : waiting ? 'waiting' : 'idle', ...(working ? { currentActivity: 'Running npm run plan' } : {}) };
  });
  const count = (st) => sessions.filter((s) => s.status === st).length;
  return {
    replies: {
      theme_status: { available: true, provider: 'Anthropic', model: 'claude-haiku-4-5' },
      theme_generate: { themes: DESCRIBED[0].themes },
      get_server_summary: { sessions, totalSessions: sessions.length, waitingCount: count('waiting'), workingCount: count('working') },
      get_highlights: { highlights, total: highlights.length, hasMore: false, turn: { startedAt: NOW - 12 * MIN, endedAt: NOW - MIN, tools: 4, files: 1 } },
      get_status: {
        isRunning: working, isWaitingForInput: !working, lastActivity: NOW - 2 * MIN, projectPath: HOME,
        ...(working ? { currentActivity: 'Running npm run plan' } : {}),
      },
      get_tasks: { tasks: screen === 'chat' ? TASKS : [], sessionId: 'orchard' },
      get_terminal_output: { output: TERMINAL, choicePrompt: null },
      read_file: screen === 'diff' ? { content: PATCH } : { content: FILE },
      review_summary_list: { summaries: review ? [review.summary] : [] },
      review_get: review?.get,
      review_watch: { watching: true, summary: review?.summary },
      review_get_edits: review?.edits,
      subagent_list: {
        agents: screen === 'agents' || screen === 'chat' ? AGENTS.filter((a) => screen === 'agents' || a.sessionId === 'orchard') : [],
        running: 2, total: 4, rollup: '2 running, 1 done, 1 failed', generatedAt: NOW,
        sessions: { orchard: { session: 'orchard', sessionId: 'orchard' }, lighthouse: { session: 'lighthouse', sessionId: 'lighthouse' } },
      },
      subagent_watch: {}, pair_pending_list: { pending: [] },
      stuck_list: {
        settings: STUCK_SETTINGS,
        findings: screen === 'chat' || screen === 'list' ? [{
          id: 'st1', sessionId: screen === 'chat' ? 'orchard' : 'tidepool', sessionName: 'orchard', kind: 'repeated_failure', severity: 'high', signature: 'npm test',
          summary: 'npm test failed 5 times in a row', headline: 'The same test keeps failing', evidence: ['expected stale to be true'],
          firstSeen: NOW - 25 * MIN, lastSeen: NOW - MIN, count: 5, turnId: null,
        }] : [],
      },
      profiles_list: { profiles: [
        { id: 'default', label: 'Personal', agent: 'claude', home: '~/.claude', isDefault: true, loginState: 'logged_in' },
        { id: 'work', label: 'Work', agent: 'codex', home: '~/.codex-work', isDefault: false, loginState: 'logged_out' },
      ] },
      profile_login_status: { flows: [] },
      devices_list: { currentDeviceId: 'd1', devices: [
        { id: 'd1', name: 'Studio browser', platform: 'linux', createdAt: NOW - 9e8, lastSeenAt: NOW - MIN, via: 'code' },
        { id: 'd2', name: 'Garden tablet', platform: 'android', createdAt: NOW - 8e8, lastSeenAt: NOW - 9e7, via: 'code' },
      ] },
      get_session_bells: { bells: {} },
      get_muted_sessions: { sessionIds: [] },
      get_work_groups: { groups: [] },
      get_bypass_permissions: { enabled: false },
      get_capabilities: { daemonVersion: '1.0.0', protocolVersion: 1, remoteCapabilities: { enabled: true, exec: false, dispatch: true, write: { enabled: false, roots: [] } } },
      list_skills: { skills: [{ id: 'release-notes', name: 'release-notes', description: 'Write the release notes', installed: true }] },
      client_presence: {}, client_reconnect_reason: {}, switch_session: {}, set_auto_approve: {}, register_push: {},
    },
  };
}

export const FILE_PATHS = { file: `${HOME}/src/planner/forecast.ts`, diff: `${HOME}/planner.patch` };
