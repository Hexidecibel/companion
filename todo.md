# Todo

Quick capture for ideas and tasks. Run `/plan` to process into detailed plans.

---

## Upcoming
- Themes 2, after the merge:
  - Try on real devices: Android phone, iPhone, iPad, Mac, Windows. Scenes on a real graphics chip (smooth, warm, battery), try-on bar with the keyboard open, Android Back out of the gallery, first paint without a flash, fonts, "New look every day" next morning
  - Gallery and Settings: a sign when a session starts to need you
  - Other screens that load late (not themes) can still take down the app when their file is missing after an update
  - An accent per server; day and night themes that switch; kept themes on all devices (codes work until then)
- BUG: opening a new project on desktop can jump to another chat (likely `web/src/components/Dashboard.tsx` ~578: the new session is not in the list yet)
- Claude Code changes up to 2.1.357 that could break Companion (from the permission-modes plan, Part B):
  - Prompts stay hidden while the input box has unsent text (2.1.339): a leftover draft could hide an approval from the app
  - Several approvals stack as "2 of 5" (2.1.286-287): check that an answer goes to the right one
  - Side-by-side diff and file panes (2.1.260, 2.1.335) may confuse screen reading
- Claude Code features worth adding (same plan, Part B):
  - "Send now" for queued messages (2.1.275-281)
  - `~/.claude/sessions/<pid>.json` has a status field that might replace some screen reading (undocumented)
  - `denyInsteadOfPrompting` (2.1.319) as an "unattended" option
  - Remote buttons for `/output-style` and `/advisor`
  - Resume failed workflows (2.1.345)
- Re-shoot docs/screenshots/web-phone.jpg: it still shows the truncated "Compani..." header title from before the narrow-phone header tweak (50cd3be); same probe-sandbox flow as the 2026-11-15 README shots
- BUG: `bin/companion restart` bypasses systemd -- spawned a stray daemon while systemd's auto-restart was pending (both fight over 9877). Make start/stop/restart go through `systemctl --user` when the unit exists
- Recaps follow-ups -- feed `latestRecap` into Herald session context (skipped: no per-session summary hook yet); real-device check of the recap subtitle/card
- AUQ live card follow-ups -- real-device test (phone + desktop); preview-panel content in chat; >9-option multi-select (number keys stop at 9); event-driven instead of timer re-capture. Install the canary cron: `0 6 * * * cd /home/hexi/local/src/companion && bin/test-cc-contract --if-changed >> ~/.companion/cc-contract/cron.log 2>&1`
- Local AppImage builds fail on hexinas because AppImageLauncher intercepts linuxdeploy ("Integrate and run" popups) -- build AppImages in CI, or disable AppImageLauncher's binfmt during `bin/build*`
- `daemon` `subagents/__tests__/surfaces.test.ts` (real fs.watch) is not flaky: it fails every time on the Mac and passes on this Linux machine
- BUG: a new session alone in its folder can display an older transcript via `ensureConversationLoaded`
- BUG (partly fixed): plain `codex` parks on an "Update available" screen that shows only in the terminal. Automated spawns now skip it with Esc, but app-started sessions still show no card for it. Options: a choice card in the app, or launch with `-c check_for_update_on_startup=false`
- Agent extensibility cleanup (parked; do before adding a 3rd CLI) -- `daemon/src/agents/` has an AgentAdapter seam, but ~25 files hardcode `'claude' | 'codex'` / `=== 'codex'` (websocket.ts, handler-context.ts, herald/*, profiles/*; web CodingAgent type, AgentPicker, SessionView, MobileDashboard, SessionSidebar, SessionTile, NewProjectModal, ProfilesSettings). Plan: one source-of-truth id list, daemon sends agent metadata/capabilities to web, profiles/login as an optional adapter part, generic per-agent launch env instead of `launchEnv({codexHome})`
- Flaky tests: `daemon` `ledger-codex.test.ts:189`; `daemon` `tracker.test.ts:520` (wall-clock slice limit, 51.37 vs 50 ms under full-suite load)
- Packaging follow-ups -- (1) "Get the apps" should link a proper signed/notarized macOS .dmg for friends, not the updater .app.tar.gz; (2) /health reports version 1.0.0 on host installs vs 1.0.<n> in the image -- unify version source; (3) live-test with a friend: host-network mode (Nearby discovery), Tailscale sidecar joining a real tailnet, interactive /login in the container. See plan.md 'Packaging for friends & devs'
- Developer ID cert expires 2027-02-01 -- renew + re-run bin/desktop-signing import-devid before then
- Custom "Herald" wake word -- train an openWakeWord model overnight on this box from synthetic Kokoro/Piper "Herald"/"Hey Herald" clips + negatives (bin/ script), load via HERALD_WAKE_MODELS, add spellings to WAKE_NAMES; keep "hey jarvis" as fallback. See plan.md 'Voice Front Layer' [planned]
- Herald Phase 2 (desktop voice) -- push-to-talk + TTS; hide mic from Discord while PTT held (PipeWire, on by default); duck other audio while Herald speaks (lower/mute/off + level; phones via OS audio focus). See plan.md 'Voice Front Layer' [planned]
- Fleet initiative (Inbox -> Missions -> Routing -> Health) -- opt-in fleet/orchestration layer to differentiate from Anthropic Remote Control; Phase 1 Fleet Inbox is next. See plan.md 'Fleet (Inbox → Missions → Routing → Health)' [planned]
- [folded into Fleet Phase 2 -- Missions notes, see plan.md 'Fleet'] Server-level / session-persistent working memory -- across daemon rebuilds & restarts (and session compaction), Claude loses the live debugging context and re-derives or re-misdiagnoses the same problem. Want a durable "what we're mid-fixing + what we've already ruled out" store that survives. (Surfaced during the AUQ-render bug, which spun for multiple sessions partly from lost context.)
- Babysit fixes (f9be1ed, live 1.0.605, 2026-11-03) not yet seen working for real: confirm the next escalation shows Send/Cancel in the session's BabysitBar and that a plain "continue" gets answered. Run `herald-babysit-probe.js` (probe changed for the new danger scope + optional bar check, never run). Known gap: if the user answers in the terminal while background agents still run, the stale card stays until that work ends or the next prompt appears. Flaky web test: audio timing CPU budget (10.8% vs 10%) failed once in the full gate, passes alone
- Active and Others (1.0.718): check on a real phone (swipe on the header, 4 h line, "Done with this")
- Windows: the uninstall step failed once on the gaming PC (Companion probably still running); skipping it installed fine
- Mission Control Phase 4: the desktop sidebar has Active on top now; still open if wanted: a desktop grid (overview in main pane when nothing selected, sidebar "Overview" entry, 2x2..3x3 tiles with last ~4 highlights). See plan.md 'Mission Control' (plan: ~/.claude/plans/immutable-conjuring-lemon.md) [planned]
- Herald "<session> needs you" announcement for sessions not on screen + waiting-count badge on the app icon
- Mission Control: if tiles miss prompts while Herald is off, consider a defended capture of waiting panes (in-flight dedupe, timeout/SIGKILL, waiting sessions only)
- Flaky web test: `aecCore.test.ts` CPU-budget test fails under full-gate load
- `bin/herald-sandbox --instance probe start` has no private tmux server without `--fresh`
- Wrapped approval options get split: fixed for boxes `approval-box.ts` reads, still open in the generic row parser (`parser.ts`)
- Herald cannot answer a one-question multi-select
- "Failed to scan project dir" ENOENT lines in the daemon log
- Add the approval boxes to the live contract (`bin/test-cc-contract`): the fixtures in `fixtures/approval/` were captured by hand from 2.1.358
- Answer very tall approvals from the chat, with a "top is hidden" warning: only with complete rows, no open text field and a matching signature, never by Herald or auto-approve. First read the new "Unreadable prompt" log lines (two of the six December cases have no known cause)
- A prompt open for more than 30 minutes can drop out of the session summary until something reads the screen again
- Phone chat layout: real-device check in the installed apps (keyboard open/close, Android Back, iPhone notch and home bar, rotation). Open: shorten the status text, the gap where Stop sits when idle
- Smart copy and answered questions: real-device check (Android and iPhone long-press, drag handles, Skip against a real Claude question)
- Plan feedback ("Tell Claude what to change") from the chat card; now only in the terminal view
- Clean the 165 `/home/test/my-project` + `pm`/`au` test entries from `~/.companion/tmux-sessions.json` and the one in `recent-dirs.json` while the daemon is STOPPED (a running daemon writes them back when it exits); do it with the next approved restart
- Same Back bug in phone browsers / PWA (history entries re-pushed in `popstate`); only the Android app is fixed
