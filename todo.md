# Todo

Quick capture for ideas and tasks. Run `/plan` to process into detailed plans.

---

## Upcoming
- Re-shoot docs/screenshots/web-phone.jpg: it still shows the truncated "Compani..." header title from before the narrow-phone header tweak (50cd3be); same probe-sandbox flow as the 2026-11-15 README shots
- BUG: `bin/companion restart` bypasses systemd -- spawned a stray daemon while systemd's auto-restart was pending (both fight over 9877). Make start/stop/restart go through `systemctl --user` when the unit exists
- Recaps follow-ups -- feed `latestRecap` into Herald session context (skipped: no per-session summary hook yet); real-device check of the recap subtitle/card
- AUQ live card follow-ups -- real-device test (phone + desktop); preview-panel content in chat; >9-option multi-select (number keys stop at 9); multi-select "skip"; event-driven instead of timer re-capture. Install the canary cron: `0 6 * * * cd /home/hexi/local/src/companion && bin/test-cc-contract --if-changed >> ~/.companion/cc-contract/cron.log 2>&1`
- Local AppImage builds fail on hexinas because AppImageLauncher intercepts linuxdeploy ("Integrate and run" popups) -- build AppImages in CI, or disable AppImageLauncher's binfmt during `bin/build*`
- Flaky test: `daemon` `subagents/__tests__/surfaces.test.ts` (real fs.watch; failed once in the 1.0.617 gate, 8/8 solo)
- BUG: a new session alone in its folder can display an older transcript via `ensureConversationLoaded`
- BUG (partly fixed): plain `codex` parks on an "Update available" screen that shows only in the terminal. Automated spawns now skip it with Esc, but app-started sessions still show no card for it. Options: a choice card in the app, or launch with `-c check_for_update_on_startup=false`
- Agent extensibility cleanup (parked; do before adding a 3rd CLI) -- `daemon/src/agents/` has an AgentAdapter seam, but ~25 files hardcode `'claude' | 'codex'` / `=== 'codex'` (websocket.ts, handler-context.ts, herald/*, profiles/*; web CodingAgent type, AgentPicker, SessionView, MobileDashboard, SessionSidebar, SessionTile, NewProjectModal, ProfilesSettings). Plan: one source-of-truth id list, daemon sends agent metadata/capabilities to web, profiles/login as an optional adapter part, generic per-agent launch env instead of `launchEnv({codexHome})`
- Flaky tests: `daemon` `ledger-codex.test.ts:189`; `daemon` `tracker.test.ts:520` (wall-clock slice limit, 51.37 vs 50 ms under full-suite load)
- Packaging follow-ups -- (1) "Get the apps" should link a proper signed/notarized macOS .dmg for friends, not the updater .app.tar.gz; (2) include Concierge in the Docker image; (3) /health reports version 1.0.0 on host installs vs 1.0.<n> in the image -- unify version source; (4) live-test with a friend: host-network mode (Nearby discovery), Tailscale sidecar joining a real tailnet, interactive /login in the container. See plan.md 'Packaging for friends & devs'
- Developer ID cert expires 2027-02-01 -- renew + re-run bin/desktop-signing import-devid before then
- Custom "Herald" wake word -- train an openWakeWord model overnight on this box from synthetic Kokoro/Piper "Herald"/"Hey Herald" clips + negatives (bin/ script), load via HERALD_WAKE_MODELS, add spellings to WAKE_NAMES; keep "hey jarvis" as fallback. See plan.md 'Voice Front Layer' [planned]
- Herald Phase 2 (desktop voice) -- push-to-talk + TTS; hide mic from Discord while PTT held (PipeWire, on by default); duck other audio while Herald speaks (lower/mute/off + level; phones via OS audio focus). See plan.md 'Voice Front Layer' [planned]
- Cmd+Alt+Tab session switcher -- keyboard shortcut to cycle between session windows (MRU order like Alt+Tab, hold modifiers + tap Tab to step, release to switch). Confirm target: desktop Tauri app vs browser; check OS doesn't swallow the combo
- Fleet initiative (Inbox -> Missions -> Routing -> Health) -- opt-in fleet/orchestration layer to differentiate from Anthropic Remote Control; Phase 1 Fleet Inbox is next. See plan.md 'Fleet (Inbox → Missions → Routing → Health)' [planned]
- [folded into Fleet Phase 2 -- Missions notes, see plan.md 'Fleet'] Server-level / session-persistent working memory -- across daemon rebuilds & restarts (and session compaction), Claude loses the live debugging context and re-derives or re-misdiagnoses the same problem. Want a durable "what we're mid-fixing + what we've already ruled out" store that survives. (Surfaced during the AUQ-render bug, which spun for multiple sessions partly from lost context.)
- Babysit fixes (f9be1ed, live 1.0.605, 2026-11-03) not yet seen working for real: confirm the next escalation shows Send/Cancel in the session's BabysitBar and that a plain "continue" gets answered. Run `herald-babysit-probe.js` (probe changed for the new danger scope + optional bar check, never run). Known gap: if the user answers in the terminal while background agents still run, the stale card stays until that work ends or the next prompt appears. Flaky web test: audio timing CPU budget (10.8% vs 10%) failed once in the full gate, passes alone
- Mission Control Phase 4: desktop grid (overview in main pane when nothing selected, sidebar "Overview" entry, 2x2..3x3 tiles with last ~4 highlights). See plan.md 'Mission Control' (plan: ~/.claude/plans/immutable-conjuring-lemon.md) [planned]
- Mission Control follow-up: ExitPlanMode "Approve" and batch-approve still answer positionally (index 0); resolve by on-screen label like send_choice selectedLabels
- Mission Control follow-up: pane-only AskUserQuestion prompts have unknown questionCount (multi-question flows may show answer buttons on the tile when they should say "Open to answer")
- Herald "<session> needs you" announcement for sessions not on screen + waiting-count badge on the app icon
- Mission Control: if tiles miss prompts while Herald is off, consider a defended capture of waiting panes (in-flight dedupe, timeout/SIGKILL, waiting sessions only)
- Flaky web test: `aecCore.test.ts` CPU-budget test fails under full-gate load
- Per-session model + effort chooser in the app: switch model (Opus/Sonnet/Haiku/Fable) and thinking/effort level for a running session (Claude: `/model`, effort via `/model` picker or settings; Codex: its own `/model` + reasoning effort); show the current model/effort on the session header; also optional at New Session launch (`--model`)
