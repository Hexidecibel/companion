# Companion Features

High-level features of the Companion daemon, web client, and desktop/mobile apps.

## Cross-Platform Apps
- Single web codebase (React + Vite + TypeScript) powers all client platforms
- **Android** and **iOS** via Tauri 2.0 mobile (native WebView wrapper)
- **macOS**, **Linux**, and **Windows** desktop via Tauri 2.0
- **Web** — served directly by the daemon at `http://<host>:9877/web`
- Mobile-optimized layout with full-screen session list, bottom toolbar, safe area insets
- Desktop layout with sidebar + session view side-by-side
- **Desktop auto-update** (Tauri updater): checks the daemon's own feed (`/updates/stable/latest.json`, no GitHub Releases) at startup and every 6 hours, downloads + verifies (minisign) in the background, then offers "Restart to update" in the app and tray; optional install-on-quit (Settings > Desktop). Versions are `1.0.<git commit count>`. Publish with `bin/companion publish-update --run <id|latest>`
- **Android in-app updates** (sideload): the app checks `/updates/stable/android.json` on launch and every 6 hours and shows "Update available (1.0.N)"; one tap downloads the APK, verifies its SHA-256 and that it is signed by the same certificate as the installed app, then opens the system installer (the user confirms; deep-links to "Install unknown apps" when needed). Publish with `bin/companion publish-update --apk <signed.apk>` (refuses an older or equal versionCode)
- **iOS "new build on TestFlight" banner**: iOS cannot self-update, so the app checks `/updates/stable/ios.json` on launch, every 6 hours and when it returns to the foreground, compares it with its own CFBundleVersion (= the release run number) and shows "Build N is on TestFlight" with an Open TestFlight button (falls back to TestFlight's App Store page), dismissible per build; never shown outside the iOS/iPadOS app. `bin/companion publish-update --run <id>` writes ios.json only when the run has the `ios-ipa` artifact and its TestFlight upload step succeeded (never an older build; `--ios-app-id` / `COMPANION_IOS_APP_ID` deep-links to the app's TestFlight page)
- macOS builds signed with Developer ID, notarized and stapled in CI when the `APPLE_DEVID_CERT_*` secrets exist (ad-hoc fallback otherwise); `bin/desktop-signing` manages the certificate and updater keys

## Permission Modes (Claude Code)
- **See and change the mode of a running chat** (Bypass, Auto, Accept edits, Plan, Ask first) from a chip in the chat; also a choice for new sessions, new projects and `remote_dispatch`. The switch verifies every step on the terminal footer, holds other input meanwhile and does not stay in bypass on the way
- **Auto mode confirmations as a card**: countdown and dangerous-rm prompts show the command and the time left, push at once, and are answered by label; an answer that comes too late sends no key. Prompts Companion cannot read say "Open terminal to answer"
- **"Run anyway?"** is told above the input, with the command; it is answered in the terminal
- **Approvals show the real on-screen choices** after reopening a chat too, and an answer that was not given always says so
- **Rejecting or interrupting** leaves the chat idle at once, without a push
- **"Blocked by auto mode"** row in the chat with the action and the reason, also with tool cards hidden
- A project created without bypass pre-approves only read-only tools. See `docs/permission-modes.md`

## First-Run Setup Wizard
- **Install, open, follow the wizard**: a daemon started without a config generates one in setup mode (`setup_complete: false`; name = hostname; `COMPANION_PORT` / `COMPANION_NAME` / `COMPANION_MDNS` honoured) and prints the wizard address (`/web/`) instead of a token, on every start until setup is finished. Existing installs (no `setup_complete` key) are never in setup mode
- **First device without a code**: a browser on the server itself pairs with one click while no device is paired yet (loopback peer, no proxy headers, loopback Host, same-host Origin); everyone else pairs by code (printed in the log and `bin/companion setup` / `pair`), Nearby or QR
- Steps: Welcome, Pair, Name, Check your machine (node, tmux, git, Claude Code installed + signed in by credential-file presence only, Tailscale, voice service, disk, boot service, ports; per-item re-check, copyable fix commands), Claude Code, Projects (folder picker bounded to `$HOME`; `project_roots` also bound Herald's spawns), First session (started through the normal spawn path; trust-dialog and `/login` guidance until the conversation is detected), Your devices (devices list, pairing QR, "Get the apps" links from this server's update feed), Notifications (browser now; push relay described as coming soon), Herald (Anthropic key into `~/.companion/secrets.env` through a masked field, or a local OpenAI-compatible URL, or off; voice service install; device check), Remote access (Tailscale URL or options), Done (summary, restart note)
- Setup API only for a paired device or the listener token, only from localhost / LAN / tailnet (public and reverse-proxied clients refused); every write audit-logged; service installs (systemd user unit / launchd agent, herald-voice unit) run only after an explicit confirm and never restart the running daemon (`autostart enable --no-start`)
- **`~/.companion/secrets.env`** (0600, atomic writes): loaded by the daemon and `bin/companion` without overriding the environment (cush-tools / Infisical via `install-secrets` keeps working); values are never logged or sent back, only "set / not set"; Herald's brain hot-reloads after a key or provider change
- Re-runnable from Settings > Setup: lands on the first unfinished step; any step can be revisited from the rail. A new device joining a finished server gets the short device flow (pair, notifications, Herald device check)
- Config writes (wizard, token rotation) preserve every key they do not manage
- `bin/e2e-setup-wizard`: a true first run on a fresh sandbox (`bin/herald-sandbox --fresh`, private tmux server, stub `claude`) driven in headless Chrome with desktop + mobile screenshots

## Docker
- **`git clone`, `cp .env.example .env`, `docker compose up -d`**: the image `ghcr.io/hexidecibel/companion` (linux/amd64 + arm64, ~390 MB; node 20 slim + tmux, git, ssh, procps/psmisc, tini) runs the daemon and the web UI; healthcheck on the new unauthenticated `GET /health` (`{ok, version, setupComplete}` only). State lives in named volumes (`claude`, `companion`, `local`); projects are a bind mount (`COMPANION_PROJECTS`) at `~/projects`; `PUID`/`PGID` remap the container user so project files keep the host user's ownership
- **Claude Code is not in the image**: `docker compose run --rm companion setup-claude` (or the wizard's Install button) installs it with Anthropic's native installer into the `local` volume (`CLAUDE_CONFIG_DIR` keeps `.claude.json` in the `claude` volume), so the install and the login survive recreation and image upgrades; `docker compose exec companion claude|tmux|companion` always runs as the companion user (root-exec wrappers)
- **Container-aware wizard**: no boot-service step (compose `restart: unless-stopped`), compose commands instead of apt / npm -g / systemd, the first device pairs with the code from `docker compose logs` (boxed banner; `bin/docker pair-code`) since loopback one-click pairing cannot cross the port mapping, Tailscale = sidecar status over its LocalAPI socket, voice = "voice container answering?", folder picker rooted at the projects mount, "Get the apps" falls back to the public feed (`COMPANION_APP_FEED_URL`, default `https://dev.cush.rocks/updates/stable/`) when the server has no builds of its own
- Profiles: `voice` (Herald voice image ~750 MB, models downloaded once into a volume, nice 10 + production thread caps, no published port) and `tailscale` (official image, userspace, `tailscale serve` HTTPS on 443 -> `https://<host>.<tailnet>.ts.net/web/`); `docker-compose.host.yml` for host networking + mDNS Nearby discovery on Linux
- `bin/docker` (up, down, restart, logs, pair-code, setup-claude, claude, shell, status, update, build [--multi], backup, restore); `bin/e2e-docker` (fresh container, headless-Chrome wizard run, teardown); CI `.github/workflows/docker.yml` builds both images multi-arch on PRs / pushes and publishes to GHCR only from a manual run; guide in `docs/docker.md`

## Pairing & Devices
- **Pair instead of typing a token**: Add server lists nearby daemons (mDNS `_companion._tcp`; Android NSD, iOS NWBrowser, desktop mdns-sd) with a Paired badge; pick one, then enter the 6-digit code the server shows (journal, `bin/companion pair`, signed-in apps) or approve the device from one already signed in. "Enter token manually" stays as Advanced
- **Pairing QR / link** for remote setups: `bin/companion pair --qr` or Settings > Devices > Show pairing QR makes `companion://pair?...` (one device, single use, 10 minutes); the apps scan it or open it as a deep link (Android, iOS, macOS)
- **Per-device tokens** in `~/.companion/devices.json` (0600, salted SHA-256, constant-time verify); Settings > Devices and `bin/companion devices list|revoke|rename` show last seen, This device, rename, revoke. Revoking signs the device out at once
- "Approve new device?" prompt (name, platform, code) on every signed-in client; never by voice
- Limits: 5 wrong codes per request, 10 pending, per-IP throttle with backoff, daemon-wide suspension after 50 wrong codes; code pairing only from LAN / tailnet / localhost unless `pairing_allow_public`; `pairing: false` turns it off; every step audit-logged
- The legacy config token still works; Settings > Devices offers a one-tap "Upgrade to a device token"
- mDNS TXT carries only id, name, version, pairing/tls flags, port and LAN IPs (never secrets)
- **Herald announces pair requests**: "Chris's iPad wants to pair, code 123456" in the inbox (needs-you tone on the active device, never spoken unasked), gone on approve, deny or expiry; the chip brings the approval prompt back. Approved on screen only: "approve the iPad" gets "approve it on screen", and the brain only ever sees `[code on screen]`
- **Device tokens in the Keystore / Keychain on mobile**: Android AES-256-GCM under an Android Keystore key, iOS Keychain (`AfterFirstUnlockThisDeviceOnly`); existing tokens migrate on first launch (write, verify, then drop the plaintext copy; any failure keeps it). Desktop and browser unchanged

## Connection Resilience
- **No freezes on flaky links:** every WebSocket handler is bound to its own socket, so a replaced socket's late messages / onclose are ignored; a dropped attempt (auth / subscribe / connect / pong timeout, stale on resume) closes the old socket and detaches its handlers (no zombie sockets fed by browser auto-pongs). Resume / focus / online kicks never interrupt a fresh in-flight connect and never reset the backoff; queued sends flush only after authentication
- **Less re-render churn:** connection-health timestamps publish at most every 5 s (not per inbound message), the connection context value is memoized, push re-registers only when the set of connected servers changes, session summaries keep their identity when unchanged (one request in flight per server, late answers discarded), and conversation refetches merge by message id (unchanged bubbles keep their objects; polls fetch only the tail)
- **Composer never locks:** typing stays enabled while a send is in flight (the send button shows it); a send that timed out is kept in a "May not have sent: ... Retry / Discard" notice instead of being put back in the box; offline it says "Offline — will reconnect" and still takes input (the existing reconnect queue sends it)
- **Offline cache (no flashing):** IndexedDB cache (`web/src/services/offlineCache.ts`, memory fallback when IndexedDB is unavailable, versioned schema) of the last summary per server and the last 50 messages of up to 30 sessions (LRU, ~5 MB). The app renders cached sessions at once, never clears them on disconnect or a failed refresh, keeps them clickable with a "Reconnecting · updated 3 min ago" pill, and opens a cached conversation offline
- **Live status never sticks (2026-10-18):** opening a session clears the previous session's status (the old "Waiting for input" banner showed on every newly opened session until its own answer came back) and a late `get_status` for another session is ignored; the session list re-polls a server ~250 ms after a status broadcast from it (and once more after an in-flight poll), so a change shows without waiting for the 5 s interval. Regression tests: status change within one poll, push events on the current socket after a resume/reconnect, offline cache never overriding fresher data, no stale status across a switch
- Flaky-network harness: `bin/e2e-flaky-net [out.json]` runs the app (desktop + mobile page) through a chaos WS proxy (stalls, half-closes, drops, mid-handshake stalls; read-only messages only) against the probe sandbox and reports socket counts, empty-list samples, long tasks and textarea-disabled samples

## Codex Reliability (2026-12)
- Approval-box parser handles Codex 0.166 real layouts (wrapped option 2, scroll arrow, hidden option 3, collapsed body, MCP tool approval), so allow / always-allow prompts reach the app
- Send verification: after sending to Codex the daemon checks the text left the composer, re-presses Enter once, and reports "not sent" if it is still there
- Codex 0.175 composer detection ends at the composer's closing rule line, fixing false "unsent draft" refusals and spawns stuck at "pending"; the daemon no longer runs `which codex` (systemd PATH lacks nvm)
- Update prompt handling: startup states `update_prompt` and `update_exited`; the input guard refuses text on the update prompt, the readiness wait skips it with Esc and relaunches once after a self-update exit; thread spawn and remote dispatch report refused sends honestly

## Real-Time Monitoring
- **Codex CLI sessions (2026-10-28):** a COMPANION_APP-tagged tmux session running OpenAI Codex CLI (`codex`, found under the pane in /proc) is listed like a Claude session (a small "Codex" label in the sidebar / mobile list) with its transcript from the Codex rollout (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`; `codex_home` config, `$CODEX_HOME`, else next to code_home): user + assistant messages (harness-injected instructions / environment blocks and encrypted reasoning hidden), each command Codex runs as a tool call ("Shell") with its output and exit status, apply_patch as an edit, and working / turn-over (waiting) status from Codex's turn events. **Driven like Claude:** the approval box ("Would you like to run the following command?" / "... make the following edits?") shows as a tappable choice; a command that asked for sandbox escalation makes the session "waiting" ("Waiting for approval"). Tapping an option presses its digit (only while the box is on screen); the free-text answer declines with Esc and sends the text as feedback. Text goes in as one bracketed paste + Enter (a typed burst would swallow the Enter), and the stop button / Ctrl+C / Herald's interrupt send Esc (Codex quits on Ctrl+C). Babysit never answers a Codex approval. **Launch:** New Session has a Claude / Codex choice; `create_tmux_session` takes an optional `agent` (and `permissionMode: 'default'`), Herald's `propose_spawn_session` an optional `agent`. New Project has the same choice. The open conversation's header shows "Codex" too; an edit approval box (which Codex never writes to its rollout) also makes the session "waiting"; the Bypass permissions switch shows how a Codex session was launched (read-only: it is a launch flag); a missing `codex` command is reported at once ("Codex is not installed ...") instead of leaving a shell. App spawns run `codex --dangerously-bypass-approvals-and-sandbox` (the same trust as Claude's bypassPermissions) with `CODEX_HOME` set to the Codex home the daemon reads; recreate keeps the agent. Live test: `daemon/scripts/codex-control-probe.js` (probe instance + private tmux server). Code: `daemon/src/agents/codex/`
- **Codex parity (2026-10-28):** Code Review works for Codex sessions: every apply_patch (update / add / delete / rename) shows as an edit of its turn with exact hunks (from Codex's own FileChange record), shell edits (sed -i, heredocs) show as unattributed changes after the turn, and mark reviewed / approve turn / revert work as for Claude. Stuck detection covers Codex (the same failing command or test again and again, a command stuck with an unchanged screen, no progress). Herald reads Codex sessions in plain words ("needs approval to run a shell command", "[Codex]"), never answers a Codex approval while babysitting, and can start Codex sessions. A Codex error that ends a turn (usage limit, auth, stream failure) notifies like a failed turn; context compaction shows and notifies; Codex plan usage (5-hour / weekly windows, per Codex login) raises the same usage warnings as Claude's. `remote_dispatch` (MCP) can start Codex or another account's session on a remote daemon (`agent`, `profileId`). Live test: `daemon/scripts/codex-parity-probe.js`.
- **Account profiles (2026-10-28):** several logins per agent (personal + work Claude, a second Codex) watched at once; each session runs under one profile. A profile is a home directory (`CLAUDE_CONFIG_DIR` / `CODEX_HOME`) plus optional non-secret `env` and a 0600 env file for API keys; the two defaults (code_home, the Codex home) always exist, so nothing changes until you add one. `bin/companion profile add work --agent claude` makes `~/.claude-work`, symlinks the shared non-secret settings (CLAUDE.md, settings.json, skills, agents, commands, hooks, plugins; Codex: config.toml, AGENTS.md, skills, prompts; never credentials or history) and adds it to config.json; the running daemon picks it up within seconds (no restart). A session's profile is read from its agent's `/proc/<pid>/environ`; transcripts, subagents, Herald memory search and the conversation-file viewer cover every profile's home. New Session / New Project show an Account row (instead of Claude / Codex) once extra profiles exist; sessions under a non-default profile carry a badge (sidebar, mobile list, header); Settings > Accounts shows each profile's login state (credentials file present / API key in the env file / not logged in) and a Log in button that opens a `login-<id>` session running `claude auth login` or `codex login --device-auth` in that profile's environment. Herald's `propose_spawn_session` takes the account by name. The env file is sourced by the launch line only, so key values never reach tmux, argv or logs. Live test: `daemon/scripts/profile-probe.js`. Code: `daemon/src/profiles/`
- **Sessions keep their own login (2026-12-22):** the daemon's secrets (Herald's `ANTHROPIC_API_KEY`, the APNs push key) no longer leak into coding sessions through the tmux server's environment, where Claude Code used the key instead of the claude.ai login (connectors off, usage billed to the key). New tmux servers start without them, a server that already has them is cleaned at daemon startup and before each new session, and a key set in tmux or in a profile's env file on purpose is kept. Git commands, install scripts and other programs the daemon runs do not get them either. A session where an API key still hides a claude.ai login shows an amber "API key" badge (lists, tiles, header) that says so and how to fix it; the model sheet shows what each Claude session signs in with (Linux). Code: `daemon/src/daemon-secrets.ts`, `daemon/src/profiles/session-auth.ts`; rules in `docs/profiles.md`
- **Background work is working, not waiting (2026-10-18):** a main thread that ended its turn while its background subagents (subagent tracker) or background shells (best effort: the "N shells" prompt footer from the pane captures Herald already takes) keep running is reported as `status: 'working'` + optional `backgroundWork: {agents, shells}` and currentActivity "2 agents running" (older clients just see a working session); get_status / status_change / other_session_activity carry `isWaitingForInput: false` + `backgroundWork`. No needs-input / finished notification, escalation, Herald "is asking" or babysitter prompt fires meanwhile; once the work is done and the main thread is still idle the held-back flow runs (in-memory 5 s check, no subprocess). Shells alone hold a session at most 20 min (background dev servers). A pending AskUserQuestion / ExitPlanMode / permission prompt always stays waiting. Also: in bypass-permissions mode (footer) a pending Bash/Edit/Write is shown as running ("Running: <cmd>") instead of "Approve? ..." waiting after 3 s. Web shows "Agents working · N running" in the sidebar, mobile list and session banner. Code: `daemon/src/background-work.ts`
- **Stuck detection removed (2026-12-28):** it was never reliable, so the "Stuck?" badge, banner, tone and settings, the Herald items and tools, and the stuck flag on subagents are gone. Running / done / failed, idle time and the failed / finished agent news stay. An older daemon's stuck items are ignored; `~/.companion/stuck/` is no longer read. The entries about it below are history
- (removed 2026-12-28) **Stuck-session detection** ("Out4 looks stuck"): deterministic, no LLM, only while a session is WORKING. Flags the same failing test / compiler error / error output recurring (5 times in 30 min, numbers, paths and timestamps normalised; `| tail` exit codes do not hide failures), the same tool call with the same result again and again with no edit in between (5 in 15 min; polling commands exempt), an edit undone and redone on the same spot (4 moves in 30 min), no edit or new text for 30 min, and a tool call hanging with an unchanged screen (Bash 20 min). Builds, installs, test suites and subagents are exempt up to 90 min; a prompt on screen is the inbox's job. Findings clear on their own when the session recovers, finishes, or the user writes to it
- (removed 2026-12-28) Stuck UI: amber "Stuck?" badge in the sidebar and mobile list; a dismissible banner in the session with the summary, expandable evidence (redacted), Ask what's wrong, Interrupt (Herald's cancellable countdown), Snooze 30m and Not stuck (quiet for the rest of that turn). Settings > Notifications: on/off, no-progress minutes, per-signal thresholds under Advanced; quiet hours keep it silent
- (removed 2026-12-28) Herald knows: a stuck item in the inbox with its own soft tone on the active device (never spoken unasked; Gaming plays the tone only), "brief me" says "Out4 looks stuck: same test failing 6 times.", "is anything stuck?" / "what's Out4 stuck on?" (`stuck_sessions`), "ignore that for 30 minutes" (`snooze_stuck`), and ask / interrupt / show through the usual guarded actions
- Live WebSocket updates from CLI coding sessions
- Multi-server, multi-session support
- Multiple concurrent sessions per project directory with automatic disambiguation (terminal content matching, PID detection, process of elimination)
- Session mapping persistence across daemon restarts (`~/.claude/companion-session-mappings.json`); each mapping remembers the session identity (tmux creation time, pane pid, claude pid), so a reused tmux name or a restarted claude gets a fresh transcript instead of the old one
- Project paths with dots, underscores or spaces (`~/.cache/...`) link to their transcripts (Claude Code's project dir encoding: every non-alphanumeric becomes `-`)
- Event-driven compaction re-mapping when context compaction creates new JSONL files
- Conversation chains (infinite scroll across a session's transcripts) are ordered by each file's first entry with the live conversation always last; a short side transcript (e.g. `/login` run inside a live claude writes its own file) never takes over the mapping or renders after the newest message, and a command-only file adds no "Previous session" divider
- Slash commands run directly in the CLI (`/login`, `/model`, `/clear`) render as a quiet "Ran /login · Login successful" marker (short output only); `<local-command-caveat>`/stdout/stderr tags are never shown, and Herald does not treat them as prompts
- ExitPlanMode and AskUserQuestion detected as "waiting for input" (triggers status banner, push notifications)
- Pending multiple-choice AskUserQuestion prompts render as tappable options in the Chat view — these are buffered by Claude Code and never hit the session JSONL until answered, so the live tmux pane is scraped and surfaced as a synthetic live highlight
- Session status indicators (waiting, working, idle)
- Sub-agent tracking with expandable tree view (status icons, activity, duration, message count)
- Click-to-view sub-agent conversation detail
- Running/completed agent sections with collapsible completed list
- Optimistic sent message display — messages appear immediately in chat before server acknowledgement, including terminal-mode sends
- Direct message sending (no queue) — messages send immediately regardless of session state

## Mobile Input
- Send text and images to the CLI from your phone
- **File attachments (any type):** attach images or arbitrary files (PDF, text, JSON, CSV, etc.) — images send as `[image: ...]` markers, non-image files are uploaded to the daemon and referenced with a "Read the attached file at ..." instruction
- Non-image attachments render as a labeled file chip (name + size); images keep the thumbnail preview
- Mobile attach menu (Photo Library / Camera / Files) with distinct native pickers; desktop/browser uses a single file picker
- Attachment size cap enforced on both client and daemon (50 MB), with sanitized on-disk filenames (path-traversal safe)
- Quick reply chips and slash commands
- **Question cards work with Claude Code's redrawn "Ask" box** (checked live on 2.1.356 to 2.1.358) as well as the older one: exact labels and descriptions also when wrapped, typed answers, tabs, review. A question that cannot be read with certainty gets no key and says to answer it in the terminal. See `docs/cc-contract-tests.md`
- Multi-question answering with per-question selection and "Other" freetext
- Multi-select checkbox UI for questions that allow multiple answers with send-in-flight guard (buttons disabled, "Sending..." text during async submit)
- Undo history for recovering cleared or sent input
- **Native choice selection:** approval prompts and AskUserQuestion options send key sequences (arrow keys + Space/Enter) instead of text, matching the CLI's interactive selection UI
- Image paste and drag-and-drop in terminal mode (sends via normal image upload path)

## Skill Browser & Slash Commands
- Type `/` in the input bar to see an autocomplete menu of skills, quick actions, and CLI built-ins
- Three sections: **Skills** (from `.claude/commands/`), **Quick Actions** (/yes, /no, /continue, /approve, /reject, /skip, /cancel), **CLI Built-ins** (/help, /clear, /compact, /status, /review)
- Keyboard navigation: Arrow keys, Enter/Tab to select, Escape to dismiss
- Quick actions send immediately; skills and built-ins insert the command for confirmation
- Skill Browser accessible from Settings: browse a catalog of 14 universal skills across 5 categories
- Install skills to project (`.claude/commands/`) or globally (`~/.claude/commands/`)
- Daemon scans installed skills and merges with built-in catalog
- Categories: Workflow, Development, Git, Operations, Search

## Dashboard
- Multi-server overview with connection status
- Grid/dashboard mode toggle for card-based monitoring view
- Split view — right-click a session to open side-by-side, close button on divider (desktop only)
- Session cards showing current activity and task progress
- Expandable task list per session with status indicators
- Task detail screen with full metadata and dependencies
- Kill sessions directly from dashboard with confirmation
- Create new sessions with redesigned wizard: unified path input, instant-create from recents, full-screen mobile sheet
- Quick navigation to any session
- Server enable/disable toggles
- Server cards disabled when no active sessions
- Mobile: full-screen scrollable server/session list with status badges
- Desktop: sidebar with session list + session view side-by-side

## Conversation Viewer
- Markdown rendering in assistant messages (headings, tables, task lists, code blocks with language labels, links)
- User messages rendered as plain text
- Compacted conversation rendering as markdown with expand/collapse toggle
- Expandable tool cards with inputs/outputs
- Smart tool card collapsing with tool name chips and grouping
- Skill tool cards: compact "Skill: {name}" header, collapsed by default, markdown-rendered output when expanded
- Line numbers and language labels on Write/Edit views
- Expandable diff view with "Show all" toggle (40-line default)
- Graceful fallback rendering for unknown tool types
- Full-screen message viewer for long responses
- Activity counters (tokens, cache hits)
- Inline auto-approve toggle in session header
- Text search across session history with match highlighting and prev/next navigation
- Cross-session infinite scroll (chains JSONL files by creation time)
- Message send times, text-message style (2026-10-15): the last bubble of a run shows its time in the corner ("3:42 PM", "Oct 12, 3:42 PM" on older days); the others reveal theirs on hover (desktop) or in the long-press menu, with full date + "ago"; a centred divider marks gaps of more than an hour
- **Claude Code recaps**: the CLI's `away_summary` entries (CLI 2.1.323+) are parsed (the "disable recaps in /config" hint is stripped), kept out of the message list so they never affect waiting/idle detection, and merged into `get_highlights` as `isRecap` system highlights; chat renders a muted "Recap" card with its time. Session summaries carry an optional `latestRecap {text, timestamp}`, shown as a 2-line muted subtitle on mobile and sidebar session rows. Herald does not use recaps yet

## File & Artifact Viewer
- Open files referenced in conversation with a single tap/click
- Markdown files rendered with full formatting (headings, tables, lists, code blocks, links)
- Diff files rendered with color-coded additions/deletions/hunks
- Syntax highlighting for 22 languages via highlight.js (GitHub Dark theme)
- Code files rendered with line numbers, horizontal scroll, and sticky line numbers
- Progressive rendering for large files (3000 lines at a time with "Show more")
- Image file rendering (PNG, JPG, GIF, SVG, WebP, ICO) via base64
- Binary file detection with size display
- Fuzzy file finder (Cmd+P) with debounced search, keyboard navigation, match highlighting, session-scoped project root
- "Files" button in session header for quick access to file finder
- Large assistant messages (100+ lines) get "View full output in viewer" button
- Artifact viewer modal for inline content with copy-to-clipboard
- Persistent file tab bar (web) with per-session localStorage persistence
- File path detection in inline code and message text
- Navigate between files via tappable links within the viewer
- APK download and install support on Android

## Plan Viewer
- Detect plan file references in conversation (ExitPlanMode/EnterPlanMode tool calls)
- Plan cards rendered inline for ExitPlanMode with "View Plan" button
- Approve/Reject buttons on pending plan cards (sends "yes"/"no" directly from app)
- Plan file path fallback for pending tools (uses latestPlanFile when tool output not yet available)
- Plan button in session header when a plan file is detected
- Plans open in the file viewer with full markdown rendering

## Push Notifications
- FCM-based push notifications when the CLI needs input
- **iOS push via native APNs** (2026-12-16, branch `feat/ios-apns-push`, awaiting device test): the daemon sends to iOS directly (`daemon/src/apns.ts`: ES256 token-auth JWT, HTTP/2 per environment host, 4 KB payload with thread-id/collapse-id = session); devices carry `tokenType` (fcm / expo / apns), `apnsEnv`, `platform` and `push.ts` routes per device (legacy devices stay FCM). `BadDeviceToken` retries the other APNs host and saves the corrected environment; 410 drops the device; config errors are logged and keep it. The `fcm` Tauri plugin gained a Swift side (permission, `registerForRemoteNotifications`, hex token, env from the provisioning profile, foreground banners) and `get_push_token`; web registers `tokenType: 'apns'` and listens through `addPluginListener`. Key from `.cush-secrets` (`APNS_KEY_P8`, `APNS_KEY_ID`); `daemon/scripts/apns-send.js --check` verifies it against Apple without a device. iOS builds are signed with `aps-environment=production` (release + CI verify it); no Firebase config in the iOS app any more
- **In-app notifications:** when the tab is focused, emits custom events so the sidebar shows inline indicators instead of suppressing silently
- **Session attention badges:** amber pulsing dot on sidebar sessions that transition to "waiting" while not actively viewed, clears when session is selected
- 2-tier escalation: browser notifications immediately, push after configurable delay
- Consolidated notifications batching multiple pending events into one push
- Quiet hours scheduling
- Per-server notification preferences
- **Push only when a session needs you** (2026-11-26, rules in docs/NOTIFICATIONS.md): `needs_input` (permission prompt, question, plan approval, pane approval box) pushes; a finished turn pushes only with "Push when a turn finishes" (off by default); bypass-mode sessions whose tool is just running stay quiet; once per episode; 45 s grace delay; 60 s per-session rate-limit backstop
- **Per-session bell (off / on / auto)**, synced via the daemon: auto (default) pushes only for `bellAutoWindowMinutes` (default 2 h) after you typed into that session; on always; off = the old mute (legacy mute protocol kept in sync). Row menus, row icon, Auto/On/Off in session settings
- **No push while you are looking**: clients report the session(s) on screen and app visibility/focus (`client_presence`); opening a session cancels its scheduled push
- Honest delivery: history records a push only when a device received it; one device entry per FCM token; the right session name in the push
- Rate limiting to prevent notification storms
- **Error notifications only when a turn ENDS on an unresolved error** (`daemon/src/turn-error.ts`): the last errored tool call since the user's prompt, not resolved by a later success of the same kind (Edit/Write family as one, Bash by program + subcommand) and not followed by a final word that moved on; rejected tools and interrupts never count. Grep misses, Edit mismatches that get fixed and red-then-green TDD stay silent. Once per turn, preview "Bash: FAIL auth.test.ts" (first error line, secrets redacted); type toggle, mute, rate limit and push delay apply to browser and push alike ("Ended with an error"). Failed tools now carry status `error` (red "Error" on tool cards, "Not approved" on a rejected plan)

## Tmux Session Management
- Create/list/switch tmux sessions from app
- Git worktree support: branch sessions for concurrent editing on the same repo
- Worktree cleanup on session kill
- Directory browser for project selection
- Session recreation for missing sessions
- Auto-detect the CLI in tmux
- Session scoping: only monitors sessions created/adopted by the app (env var tagging)
- Interactive terminal mode: keyboard capture sends keys directly to tmux (arrow keys, enter, ctrl combos)
- Faster polling when terminal is active

## Project Scaffolding (New Project Wizard)
- Multiple stack templates (React, Node, Python, Go, Next.js, MUI)
- Auto-generated CLAUDE.md with project-specific instructions, tracking files workflow, task management, and interaction guidance
- Standard slash commands (.claude/commands/) tailored per stack: /up, /down, /todo, /plan, /work, /test
- Git initialization and GitHub repo creation
- Template variable interpolation
- Progress tracking during creation
- **Auto-kickstart sessions:** `scaffold_open_session` endpoint creates tmux session, polls for CLI readiness, then injects initial message describing the project and asking Claude to create a task list
- **File viewer on done screen:** clickable file names in the created-files tree open FileViewerModal for immediate inspection
- **Session selection fix:** passes tmux session name directly instead of unreliable path-based lookup

## Conversation Archive
- Save completed conversation summaries
- Browse and search past conversations
- Per-server archive organization
- Clear all archives

## API Usage Analytics
- Token usage breakdown per session
- Cache hit/miss metrics
- Daily and monthly usage tracking

## Server Setup
- QR code scanning for quick setup
- Token-gated QR code page (enter token first, then see QR + web client link)
- mDNS/Bonjour discovery
- TLS support for secure connections
- Token-based authentication

## Terminal Output Viewer
- Raw tmux terminal output display with ANSI color rendering
- Unified input bar for both chat and terminal modes
- SSH command display with tap-to-copy (mobile) and click-to-copy (web)
- Scroll-position-aware auto-scroll: pauses when reading, resumes at bottom
- Auto-refresh polling with pause/resume toggle
- Horizontal scroll for long lines
- Font size zoom controls (mobile)
- Pull-to-refresh (mobile) and manual refresh button (web)
- Accessible from session header via button or Cmd+T shortcut
- Infinity scroll with offset-based paging for terminal history

## Dispatch Panel (Subagents)
Prominent bottom drawer panel showing subagents as first-class UI, replacing the old modal-based SubAgent components.

- Auto-shows when agents spawn (runningCount 0 → >0, desktop only), auto-collapses ~3s after all agents finish
- Desktop: header chip ("N running / M done" or "M agents") whenever agents exist toggles the panel; Ctrl/Cmd+Alt+G toggles it too
- Two-line agent cards: Row 1 = status dot + slug + duration, Row 2 = description + message count + chevron
- Status dots: pulsing green = running, blue = completed, red = error
- Click-to-drill-down into agent conversation detail with back button
- Resizable via draggable divider (height persisted to localStorage)
- Mobile: collapsed bar at bottom → full-screen overlay on tap (no auto-maximize)
- Mobile: once all agents finish, a quiet dismissible "M agents done" bar keeps results reachable (closed per session, returns when new agents appear)
- Mobile dispatch overlay integrated with Android back gesture (swipe back closes overlay)
- Completed agents expire from tree after 5 minutes (was 30)
- Adaptive polling: 2s when agents running, 5s when idle
- CLAUDE.md instructions for dispatch mode included in all scaffold templates

- **Subagent tracker (2026-10-15)**: replaces the polling chokidar watcher (one stat loop per historical subagent file, full sync re-parse per change) with `fs.watch` discovery and incremental byte-offset tails; startup reads only recent conversations, older ones on demand
- Correct status: completion comes from Claude Code's task notifications (completed / failed / stopped), so agents no longer flip to "done" between content blocks, on a mid-file `end_turn` or after 5 quiet minutes; failed agents show as failed, `waiting_child` for agents waiting on their own children
- Nesting: parent/child links from `.meta.json` (`toolUseId`), real agent type and description; DispatchPanel shows the tree in order with indentation
- Per-agent state chips + timeline (tools, tests, files, tokens = context size) and subagent stuck signals (repeated failures, no output); deterministic one-line rollup
- Protocol `subagent_list` / `subagent_get` / `subagent_rollup` / `subagent_watch` with `subagent_update` deltas (1/s per watch), mirrored in `web/src/types/subagents.ts`; `get_agent_tree` / `get_agent_detail` kept (detail now async, newest 2 MB, cached until the file changes)
- Web: list + watch + deltas instead of 2 s polling (polling fallback for older daemons), no re-render on unchanged polls, tiles show state and fetch the conversation only when expanded, the detail hook stops polling finished agents and backs off while disconnected
- Fallback for one release: `subagents.discovery: 'legacy'` / `COMPANION_SUBAGENTS=legacy` (old watcher); `COMPANION_SUBAGENTS=off` turns tracking off
- **"Where's it at?" (phase 2, 2026-10-15)**: Herald answers from the tracker with zero LLM cost for the facts: brain tool `subagent_status {session?}` (deterministic per-agent lines: elapsed, activity, checklist, tests, files, stuck headline; secrets redacted, no transcript text), and the offline fallback answers "where's it at" / "how are the agents doing" from the rollup
- Herald inbox news for subagents: one "agents finished" item per group of 2+ agents that ran together (20 s settle), a "failed" item per failed agent, a "looks stuck" item per stuck running agent; restarts never replay old news, quiet hours respected; tones: stuck = stuck tone, failed = error tone, group done = finished
- `subagent_rollup {facts: true}` returns the structured facts (mirrored in `web/src/types/subagents.ts`); MCP `remote_subagent_status {server, session?}` lets the main Claude thread ask any daemon the same question
- **All-sessions Agents page (2026-10-18)**: "where's it at?" in two seconds. An "Agents" entry next to the session list (desktop sidebar, mobile dashboard) with a badge (running count, red on stuck/failed, hidden at zero) opens one page for every Claude session on every connected server (grouped per server when more than one): a pinned "Needs attention" strip (stuck / failed, with Open), one card per session with a running agent or one finished in the last 2 h (attention first, then newest activity), at most 5 agent rows (state dot, name, elapsed, a 6-word activity, nested children indented) then "+N more", finished agents folded into "N done", finished-only sessions folded into one "Finished in last 2h" line; card header opens the session, an agent row opens its detail (state, files, timeline, transcript on demand). Live through one shared `subagent_watch`, nothing while the app is hidden. Herald: "show me the agents" opens it

## Impact Metrics & Daemon Performance (2026-10-15)
- **Impact metrics** (`get_impact`, Help > Diagnostics > Impact): daemon / herald-voice / tmux / MCP CPU + memory, swap, event-loop lag p50/p99/max, every subprocess per kind (count, duration, timeouts, failures), a 30 s tmux probe latency, transcript parse cost; 1-minute buckets kept 24 h in `~/.companion/impact.json`; threshold flags (loop p99 > 100 ms, daemon CPU > 10 %, tmux probe > 50 ms, timeouts, swap > 90 %)
- Root cause of the daemon's ~13 % CPU fixed: libuv io_uring SQPOLL busy-polling (`UV_USE_IO_URING=0` in the unit template, `bin/companion` and the production drop-in; `Nice=5` so Claude Code sessions win contention)
- Native fs events instead of 100 ms chokidar polling (`COMPANION_WATCH_POLLING=1` restores polling), with stat reconcile + new-transcript scan as safety nets
- Incremental transcript parsing (byte-offset tails, full re-read on rotate/truncate) shared by the watcher, get_highlights, get_tasks and conversation_file
- One shared, cached `tmux list-panes -a` snapshot; /proc instead of pstree/display-message for PID detection; snapshot/mapping files written only on change; polled WS requests logged as a once-a-minute summary (`COMPANION_WS_DEBUG=1` for per-message lines)
- **Input-injection guard** (`prompt-guard.ts`): a free-text send waits while someone is typing in the attached pane (2 s, up to 3 s, then refuses `user_typing`) and never types over an unsent draft in Claude's prompt box (`prompt_has_draft`; placeholder / suggestions count as empty); counted in `inputCollisions`; the web shows a banner and Herald / babysit / Code Review relays say why ("<name> has an unsent draft in its prompt box, so I didn't type over it."). Overlay Escape only fires when the prompt box is gone and a key hint says "Esc to close"
- New tmux servers started by the daemon run in their own systemd user scope (`companion-tmux-*.scope`), so daemon restarts / OOM kills never take sessions down (`COMPANION_TMUX_SCOPE=0` turns it off; plain tmux where systemd-run is unavailable)
- App-spawned sessions use `claude --permission-mode bypassPermissions` (kept across recreate) instead of writing `.claude/settings.json`
- herald-voice unloads idle engines after `HERALD_VOICE_IDLE_UNLOAD_S` (default 1800 s, 0 = off; `malloc_trim` after unload) and reloads on next use; `/health` stays `ready` (`loaded: false`, `idleUnloaded: true`). Measured 1.8 GB after use -> 239 MB unloaded, first TTS after unload ~1.3 s

## Tiled Agent Conversations
Dispatch panel shows agent conversations tiled side-by-side on desktop instead of card list + single detail view.

- Each tile independently fetches and renders its agent's conversation
- Status dot (green pulse/blue/red) + slug header per tile
- Equal-width tiles with min-width 280px, horizontal scroll for 5+ agents
- Auto-scrolls to latest messages
- Mobile unchanged: card list + detail overlay

## Permission Bypass Toggle
File-based permission bypass that works for all sessions and subagents in a project, replacing the old tmux-injection auto-approve.

- "Bypass: ON/OFF" button in session header (desktop) and bottom bar (mobile)
- Writes `.claude/settings.json` with `defaultMode: bypassPermissions` to the project directory
- Works for all Claude Code sessions and subagents in the project (file-based, not process-specific)
- Daemon endpoints: `set_bypass_permissions` and `get_bypass_permissions`
- Scaffold wizard includes "Bypass permission prompts" checkbox (default on)
- All 7 scaffold templates include `.claude/settings.json` with bypass enabled
- Keyboard shortcut: Cmd/Ctrl+Alt+Shift+A

## Auto-Approve System
- Automatic approval of safe tool calls (Read, Glob, Grep, etc.)
- "Always Allow" option on pending approval prompts
- Auto-expand pending tool approval cards
- Tool-ID-based deduplication: each unique tool use UUID is approved exactly once, preventing "yes" spam when tools remain pending
- Fuzzy tmux session path matching
- Retry logic for failed approval sends
- Detailed logging for debugging approval flow

## Session Header
- Connection status dot in header (green/yellow/orange/red)
- Unified activity bar combining processing and agent status
- Agents bar togglable via session settings
- Long-press tooltips on all header icons
- Inline auto-approve toggle

## Connection Resilience
- Dead WebSocket detection via readyState verification
- Automatic reconnection on silent WiFi drops
- Session state recovery after reconnection
- Double-connect guard prevents orphaned sockets
- Exponential backoff reconnection with configurable max attempts
- Zombie-socket detection on app resume: `checkAlive()` probes "connected" sockets that went silent while backgrounded and force-reconnects stale ones
- Outbound send queue: input composed during a brief reconnect window is queued (capped at 100) and delivered after re-auth instead of being dropped
- Tolerant liveness: 60s pong timeout with 2 missed-pong windows before a forced reconnect; daemon sends native WS pings every 30s so browsers auto-answer
- Backoff hardening: once-per-drop disconnect latch, and the attempt counter only resets after 30s of stable uptime so flapping links keep widening their backoff
- Non-blocking daemon I/O: tmux calls (async `execFile` with timeout + SIGKILL) and JSONL reads (`fs.promises`) no longer stall the event loop past the pong window

## Web Client Keyboard Shortcuts
- Cmd/Ctrl+P: Fuzzy file finder
- Cmd/Ctrl+T: Toggle terminal panel
- Cmd/Ctrl+F: Search messages in session
- Cmd/Ctrl+1-9: Switch to session by sidebar position
- Cmd/Ctrl+Shift+A: Toggle auto-approve
- Cmd/Ctrl+Shift+M: Toggle session mute
- j/k or Arrow keys: Navigate sessions in sidebar
- /: Focus input bar
- ?: Toggle shortcut help overlay
- Escape: Close modal/panel/search (priority-ordered)
- Auto-focus textarea on desktop (re-focuses after any blur)
- Hotkeys accept Ctrl or Cmd as the modifier on every platform (AltGr never counts); Cmd/Ctrl+Alt+K opens the palette; "Key check" readout in the `?` help overlay shows what the browser receives
- **MRU session switcher**: the last 20 sessions are remembered (persisted); Ctrl+Tab / Alt+` opens a hold-and-cycle overlay, a quick tap toggles to the previous session, Esc or blur cancels
- Mobile: swipe sideways on the session header to jump to the previous session; the switch button opens the recent list as a bottom sheet

## Desktop App (Tauri 2.0)
- Native apps for macOS, Linux, and Windows wrapping the web client
- Custom menu bar: Companion, File, Edit, View, Window menus with keyboard shortcuts
- System tray icon: click to toggle window, right-click for Show/Quit menu
- Close-to-tray: closing the window hides to tray instead of quitting
- Tray tooltip shows count of sessions waiting for input
- Native OS notifications (macOS Notification Center, Linux libnotify)
- Window state persistence: remembers position and size across launches
- Auto-launch on login toggle in settings
- Builds to .app/.dmg (macOS), .deb/.AppImage (Linux), .msi (Windows)
- Herald floating orb: no menu bar on Windows/Linux, shown only during Herald activity (plus a short linger), never when "Show floating orb" is off (Gaming profile default), self-heals after reloads, races and stuck flags; tray "Hide floating orb" / "Show floating orb"
- Herald "show me ... on my PC": device words resolve by each device's reported platform (OS, native vs browser), not just its label; asks "Which one, A or B?" on a tie and says "I don't see a PC connected." instead of falling back to the active device
- "Use Herald here? Take control": one dismissible nudge per session when Herald is used on a device that is not active

## Mobile App (Tauri 2.0)
- Android APK and iOS IPA built from the same web codebase
- FCM push notifications via custom Tauri plugin (tauri-plugin-fcm)
- Safe area insets for edge-to-edge display on Android
- Android back gesture support (navigates session -> dashboard -> settings)
- Bottom action toolbar on mobile (terminal, auto-approve, mute, plan, history)
- Full-screen mobile dashboard replacing sidebar navigation
- Camera access for QR code scanning

## Daemon CLI
- `bin/companion` — top-level entry point, auto-builds daemon + web client when stale
- `companion start` — background start with PID file, already-running detection, 1-second liveness check
- `companion start -f` — foreground start for debugging
- `companion setup` — first-time wizard: creates config, generates token, prints connection info with QR code
- `companion autostart enable/disable` — manages systemd user service (Linux) and launchd agent (macOS)
- `companion status` — show running state, PID, tmux sessions, config summary
- `companion stop` — graceful shutdown via PID file
- `companion config` — view/set config values
- `companion logs` — platform-aware log viewing (macOS launchd / Linux journalctl / `~/.companion/daemon.log`)
- Robust build detection: only rebuilds when source files are newer than build output
- Platform-aware log locations: `~/Library/Logs/companion.log` (macOS), `~/.companion/daemon.log` (Linux)

## Parallel Work Groups
- Spawn multiple Claude Code sessions in parallel from `/work` command
- Each worker runs in its own git worktree on a dedicated branch
- Foreman session orchestrates workers and handles sequential items
- Worker lifecycle management: spawning, working, waiting, completed, error states
- Inline question answering: respond to worker questions without switching sessions
- Octopus merge of completed worker branches with conflict detection
- Cancel/retry controls for individual workers or entire groups
- Per-server toggle to disable parallel worker spawning
- Web dashboard: sidebar nesting with tree connectors and progress bars
- Web dashboard: WorkGroupPanel with worker cards, merge/cancel controls
- Mobile dashboard: expandable work group cards with worker sub-cards
- Push notifications for worker questions, errors, and group completion
- State persistence across daemon restarts
- Worker prompt injection with scoped task instructions

## Visual Theme
- Blue-to-purple gradient headers across all screens (mobile + web)
- Gradient primary action buttons (blue to purple)
- Tinted card backgrounds with accent left borders
- Purple focus glow on input fields (web)
- Gradient progress bars for tasks and work groups
- Purple accent text and gradient headings
- Centralized color system (web CSS variables)
- Consistent dark theme with vibrant accent hierarchy

## Theme Presets
Switchable color themes with 5 curated presets, CSS variable architecture, and flash-free persistence.

- 5 theme presets: Midnight (default blue/purple), Ocean (teal/cyan), Forest (emerald/green), Warm (amber/orange), Rose (pink/magenta)
- Each preset overrides all CSS variables: backgrounds, text, accents, borders, gradients, focus glows
- Theme selector in Settings with color swatch preview cards and active indicator
- ThemeContext provider with `useTheme` hook for app-wide theme state
- Flash prevention: inline script in `<head>` reads localStorage and applies theme class before first paint
- Persists to localStorage (`companion_theme`); Tauri mobile also writes to tauri-plugin-store
- Phase 1 refactor: replaced ~67 hardcoded hex colors in global.css and ~40 inline style colors across 5 components with CSS variable references
- All themes maintain WCAG AA contrast ratios for text readability

## Developer Tools
- Sentry error tracking integration
- Error boundary with user feedback and bug reporting
- Centralized tool configuration (daemon/src/tool-config.ts)
- Structured parser warnings for unknown tools and entry types
- Build date and version info in settings
- Scroll behavior analytics
- Client error reporting
- Management scripts in `bin/` with usage headers and dep checks (companion, build, build-all, build-apk, deploy, dev, test)

## Away Digest
Summary card on the dashboard when returning after inactivity, showing what happened while you were away.

- "While you were away" banner with relative time and event summary
- Groups events by session: completed, waiting, errors
- Per-session rows with status icons and preview text
- Dismissible with fade-in animation and per-away-period persistence (won't re-show on subsequent re-focuses)
- 2-minute minimum away duration to avoid noise on brief tab switches
- Only shows for urgent events (waiting_for_input, error_detected, worker_waiting, worker_error)
- Fetches from daemon notification history (persisted to disk)
- Works on both mobile and desktop dashboards

## Cost Dashboard
Full-screen usage and cost analytics with daily tracking and budget alerts.

- Stat cards: total cost today, this week, this month
- Daily usage bar chart (7-day or 30-day view)
- Per-model token breakdown (when Anthropic admin API key configured)
- Per-session cost estimates with USD amounts
- Configurable budget thresholds with push notification alerts
- Daemon-side daily snapshot persistence (90-day history)
- Accessible from settings navigation

## Usage Dashboard
Real-time utilization gauges using Claude Code OAuth credentials — no admin API key required.

- CSS conic-gradient gauge rings for 5-hour and 7-day utilization windows
- Color-coded thresholds: green (<50%), amber (50-75%), red (>75%) with glow effect
- Live countdown timers showing time until rate limit resets
- Subscription tier badge (MAX, Pro, etc.)
- Model-specific utilization bars (Opus, Sonnet, Cowork) when available
- Extra usage credit tracking card
- Collapsible cost breakdown section (reuses existing admin-key cost dashboard)
- Configurable threshold notifications (50%, 75%, 90%, 95%) with push escalation
- Daemon polls every 3 minutes with 3-minute cache; web auto-refreshes
- Graceful fallback when OAuth credentials not available

## Code Review 2.0
"What changed since I looked?" across sessions, with risk flags, per-turn summaries, ask-why and safe reverts. Plan: `docs/code-review-2-plan.md`.

- **Transcript ledger:** turns and exact per-edit hunks from Claude Code's JSONL (`structuredPatch`), read incrementally from byte offsets (no subprocess per update, works outside git, survives `/clear` chains); subagent edits attributed to the turn that spawned them
- **"Since you looked" checkpoints** per session (persisted, multi-device, `updatedBy`); mark all reviewed or approve single turns (approvals stay reversible; mark all reviewed folds them in); global `review_summary` events at most once a second per session. A mark sticks: it is sent for the session it was made in even if you switch sessions, close the drawer or background the app inside the 5 s undo window, marks through the server's `computedAt` (no device clock skew), and re-bases the net view so nothing already shown comes back; a failed mark says so
- **Unattributed changes are their own count** (`unattributedFiles`): repo changes no transcript claims (shell commands, other programs) show as a quiet "N other" on the strip, never as the session's unreviewed files, are cleared by a mark, and changes another session's tools made are never listed as this session's
- Ledger reads are bounded per pass, not per lifetime: sessions with 100 MB+ of subagent transcripts keep attributing new edits
- **Free turn summaries** ("Fixed echo guard: 3 files, +42 -18") from the reply, prompt or files; optional Herald-polished gists (`review_polish_summaries`, one batched call, cached, metered)
- **Net "by file" view** via checkpoint snapshot trees (temp index, never touches the user's index or refs): renames, binary, mode changes, deletions, heat ordering, trivial collapse (whitespace / lockfile / generated), lazy hunks, and an **unattributed** section for Bash-made changes; gitignored and non-git files fall back to per-edit transcript hunks
- **Risk flags** (pure `classifyChangedFile`): migrations, CI / deploy scripts, env files, secrets (paths and secret-looking added lines), agent / git hook config, permissions, auth / security code, deletions, config, dependency changes, large rewrites, lockfiles, binary, outside project, other sessions touching the same file
- **Ask why** on any hunk: sends the hunk + turn context to the session (through Herald's ask-and-report when enabled, so the answer comes back in the Herald inbox); refuses while a choice prompt is on screen
- **Revert** a hunk (works outside git) or a whole file (to HEAD or the checkpoint): preview with the exact patch, echo (tap) vs hold-to-confirm tiers, tokens bound to the connection, CAS write with backup, 10-minute undo, audit log, "[Companion] I reverted ..." note to the session; refused in the sandbox, for staged files, other sessions' changes, binary / > 2 MB files
- **Live edit stream** (`review_watch` / `review_live`) for the drawer's live feed
- **Herald:** `review_changes` tool ("what did Out4 change?", grounded, risky first, at most three files named), high-risk changes as quiet inbox news (deduped 30 min, coalesced 20 s, resolved when you mark the session reviewed)
- **Bounded git everywhere:** one GitRunner (no shell, SIGKILL timeouts, dedupe, concurrency 3, breaker); legacy `get_session_diff` rebuilt on it (no more shell per file; untracked new files no longer dropped)
- Web client: change strip, review drawer (by turn / by file), inline edit chips (with tool cards hidden: a "3 files changed · +12 −3" row under the assistant message, expandable to per-file chips and hunks), risk badges, revert dialog with undo, live feed and risk tone (see the plan's web workstream). The drawer owns the keyboard while open: focus moves into it (Tab stays inside, focus returns on close), the composer never grabs focus back (and on phones never pops the keyboard), its shortcuts work, typing in its own fields stays text, and the j/k position has a visible ring

## Mobile Session Context Menu
Long-press or right-click on a mobile session to get a full context menu.

- Open in Split, Rename, Mute/Unmute, Kill Session actions
- Replaces old inline kill-confirm UI with proper ContextMenu component
- Matches desktop sidebar context menu feature parity

## Session Jump Hotkeys
Keyboard shortcuts for fast session switching on desktop.

- Hold Ctrl/Cmd+Alt to show numbered badges (1-9) on sidebar sessions
- Ctrl/Cmd+1-9 jumps to session by position (existing)
- Ctrl+Tab / Ctrl+Shift+Tab cycles through recently used sessions (MRU)
- Jump badges animate in with scale effect
- MRU list maintained per session (resets on page reload)
- Documented in shortcut help overlay (?)

## Session Renaming
User-assigned friendly names for sessions, replacing cryptic tmux session IDs.

- Right-click "Rename" in both desktop sidebar and mobile context menus
- Friendly names persisted on daemon at `~/.companion/session-names.json`
- Display friendly name everywhere: sidebar, mobile dashboard, session cards
- Falls back to tmux session name / project path if no friendly name set
- Real-time broadcast to all connected clients on rename
- Clear friendly name by entering empty string

## Git Integration Toggle
Configurable `git` boolean in daemon config that gates all git-dependent behavior.

- `"git": true/false` in daemon config (default: true)
- Daemon sends `gitEnabled` to web clients in auth response
- When disabled: code review shows JSONL file changes without diffs, worktree/work-group endpoints return errors/empty
- When enabled: code review filters out already-committed files (no remaining diff and tracked by git)
- Web UI hides parallel workers toggle and work group controls when git is disabled
- Backward compatible: older daemons without the field default to enabled

## Mobile Toolbar Layout
Split mobile session toolbar across header and footer to prevent overflow.

- View/action buttons (Files, Search, Plan, Review) moved to mobile header alongside Back button
- Operational buttons (Cancel, Notify, Auto, Tools, Terminal) remain in bottom bar
- Desktop layout unchanged — all buttons in header
- Reduces bottom bar from up to 8 buttons to max 5

## Tool Card Visibility Toggle
Per-session toggle to show or hide tool call cards in conversation view.

- "Tools: ON/OFF" button in bottom bar (mobile) and header (desktop)
- When hidden, tool cards are completely removed from the DOM for cleaner reading
- Pending tool cards always shown (require user action like approval)
- ExitPlanMode cards always shown regardless of toggle
- State persisted per session in localStorage

## Skeleton Loading Screens
Shimmer placeholder cards for loading states instead of spinners.

- Animated skeleton cards for dashboard, sidebar, and session views
- Shimmer gradient animation with CSS keyframes
- Replaces generic spinners with layout-aware placeholders matching final content shape

## Split Snap Layouts
Draggable divider with snap zones for split-view session arrangements.

- Snap zones at 33%, 50%, and 67% width splits
- Visual snap zone indicators appear when dragging near thresholds
- Smooth snapping animation with configurable dead zones
- Persistent split ratio per session in localStorage

## Vite Code Splitting
React.lazy loading for modals and routes to reduce initial bundle size.

- Main chunk reduced from 498 KB to 332 KB
- Lazy-loaded: modals, usage dashboard, and heavy route components
- Suspense boundaries with skeleton fallbacks during chunk loading

## WebSocket Handler Modules
Daemon websocket.ts split from monolithic 4,386-line file into focused handler modules.

- Main websocket.ts reduced to 522 lines (routing + connection management)
- 8 handler modules: files, input, notifications, session, skills, tmux, usage, workgroups
- Shared handler context type for consistent dependency injection
- No behavior changes — pure refactor

## Disconnected Server Persistence
Servers remain visible in sidebar when offline instead of disappearing.

- Disconnected servers shown grayed out in sidebar and dashboard
- Connection status indicators (green/yellow/red) reflect live state
- Server summary data cached from last successful connection
- Reconnection attempts continue in background

## Agent Dismissal
Dismiss completed agents from the dispatch panel with auto-reappear on new activity.

- Dismiss button on completed agent cards in dispatch panel
- Dismissed agents reappear if new activity is detected
- Dismiss state tracked per agent, resets on new messages
- Works in both desktop tiled view and mobile card list

## Standalone Conversation Parser
Extracted the JSONL conversation parser into a standalone npm package at `/home/hexi/local/src/claude-conversation-parser/`.

- 17 exported functions: parseConversationFile, extractHighlights, detectWaitingForInput, extractTasks, extractFileChanges, getSessionStatus, and more
- 10 exported types: ConversationMessage, ToolCall, SessionStatus, TaskItem, FileChange, etc.
- Ships with Claude Code tool definitions (approval requirements, display names, summary fields)
- Zero dependencies beyond Node.js built-ins and TypeScript
- Reusable across any project that needs to read Claude Code conversation logs

## Test Suite
Comprehensive automated tests for daemon parser and web client services.

- **Daemon parser:** 96 tests across 13 functions (parseConversationFile, detectWaitingForInput, extractHighlights, detectCurrentActivityFast, detectIdle, detectCurrentActivity, getSessionStatus, getPendingApprovalTools, detectCompaction, extractUsageFromFile, extractFileChanges, parseConversationChain, getRecentActivity)
- Inline JSONL fixture builders for readable, maintainable test data
- **Web client:** Vitest + @testing-library/react + jsdom infrastructure
- ServerConnection tests (23): connection lifecycle, auth handshake, reconnection, request/response matching, message handlers, config updates
- ConnectionManager tests (14): multi-server management, snapshots, connect/disconnect, change handlers

## UX Paper-Cut Round (2026-04-29)
Batch of 11 fixes targeting friction points across session view, dashboards, costs, and platform-specific behaviors. Net -786 lines across 19 files.

- **Blank chat on session open fixed** — `MessageList` filter moved into `useMemo([highlights, hideTools])`; `SessionView` `hideTools` refactored to derived-state-during-render (was a stale-frame `useEffect` resync)
- **Stale disconnect errors cleared on reconnect** — `ServerConnection` emits `onReconnect` (with `hasConnectedBefore` flag, no double-fetch on initial mount); `useConversation` subscribes and refetches → clears red error banners
- **Agent button moved to header** — relocated from `dispatch-collapsed-bar` to header right pill for visibility
- **Voice input removed entirely** — deleted `VoiceMode.tsx`, `useSpeechRecognition.ts`, `useTextToSpeech.ts`, `useVoiceMode.ts`, `ttsPrep.ts` (~240 CSS lines too); Android `RECORD_AUDIO` / `MODIFY_AUDIO_SETTINGS` permissions removed
- **Settings modal** — new `SettingsModal.tsx` triggered from header gear icon; houses Notify/Bypass/Tools toggles. Hooks still owned by SessionView, modal is presentational
- **Bars on one row** — WaitingIndicator + WorkGroupBar wrap in flex container, 50/50 desktop, stacked at ≤768px, hidden when empty
- **New session redesign** — `NewSessionPanel` rewritten with segmented Recent/Browse tabs; per-path scrollTop cache (Map ref) restores position on back-nav; last tab persisted per server in localStorage `new-session-tab:<serverId>`
- **Scroll-jump diagnostics (telemetry only)** — new `scrollDebugger.ts` singleton (500-event ring buffer, FIFO, CSV export, gated on `localStorage.scroll-debug-enabled === 'true'`); new `ScrollDebugPanel.tsx`; 8 record sites in `MessageList`; hotkey Cmd/Ctrl+Alt+Shift+D in SessionView
- **Copy/link context menu** — removed broken "Copy selection" (only copied first word; long-press drag-select branch and `selectedText` state were dead); added "Open Link" before "Copy link" for detected URLs
- **"What's New" / AwayDigest removed** — `AwayDigest.tsx` + `useAwayDigest.ts` + CSS + `companion_last_active` storage key all gone. Daemon `get_digest` endpoint kept (referenced by a test)
- **Cost dashboard pricing fix** — root cause: existing `claude-opus-4-6-20260210` entry had Opus-3-era pricing ($15/$75) which silently undercharged via partial-match. Added base names `claude-opus-4-7`, `claude-opus-4-6`, `claude-sonnet-4-6` at correct rates ($5/$25 / $5/$25 / $3/$15); Haiku 4.5 corrected ($0.80/$4 → $1/$5); bidirectional segment-based partial-match; on miss: `console.warn` once + return zero rates (visible $0 instead of silent undercharge); tokenizer warning banner for Opus 4.7

## Cross-Daemon Dispatch (companion-remote MCP)
MCP server that lets Claude on one Companion box dispatch work to Claude on another, routed through each machine's daemon. See `mcp/` and `daemon/src/handlers/remote.ts`.

- `remote_dispatch` spawns a tmux session + Claude on a remote daemon and injects the prompt, returning `{ tmuxSessionName, sessionId }` once the JSONL file is observed
- **Prompt-readiness poll:** daemon polls `tmux capture-pane` for Claude's startup markers (prompt glyph, "for shortcuts", etc.) up to 10s before injection instead of using a fixed 500ms sleep — prevents lost keystrokes when the REPL hasn't finished initializing
- **`oneShot: true` mode:** launches `claude -p "<prompt>"` directly as the tmux window command so the session auto-terminates when Claude finishes responding — no zombie sessions for fire-and-forget prompts
- Read-only tools (`remote_read`, `remote_get_conversation`, `remote_list_servers`) and destructive tools (`remote_exec`, `remote_write`, `remote_send_input`, `remote_cancel`) gated per-daemon via `remote_capabilities` config
- Append-only audit log at `~/.companion/audit.log` with rotation, surfaced via `get_audit_log` handler
- Transport hardening: destructive ops refuse non-loopback / non-TLS connections unless explicitly marked `trustedNetwork`
- `bin/companion enable-remote` CLI for interactive capability configuration

## Mobile UX & Prompt-Handling Round (2026-06-09)
Batch of fixes across link handling, terminal-mode navigation/choices, multi-choice prompt detection, and mobile chat chrome, plus an orchestrator proof-of-concept.

- **Copy-link / Open-link reliability** — `cleanUrl` helper in `web/src/utils/urls.ts` with a widened trailing-punctuation regex (strips trailing `**`, brackets, quotes) and leading-junk strip; long-press "Open Link" / "Copy link" now resolve a clean URL in `MessageBubble.tsx` and `MarkdownRenderer.tsx`
- **Terminal-mode swipe-back fix** — `Dashboard.tsx` emits close-overlay through the shared `eventBus` instead of dispatching a raw DOM `window` event, so the Android back gesture reliably closes the terminal overlay
- **Wider multi-choice prompt detection** — `parser.ts` `parseTextChoicePrompt` now recognizes `1.` / `1)` / `(1)` / `❯` arrow / lettered list styles with false-positive guards; covered by new cases in `daemon/src/__tests__/permission-prompts.test.ts`. Web rendering hardened in `QuestionBlock.tsx` + `MessageBubble.tsx` (option normalization, empty `questions[]` handling)
- **Tappable terminal-mode choice overlay** — daemon detects an active `❯ N.` selector in the pane tail (`handlers/tmux.ts`, `types.ts`) and attaches a `choicePrompt` to `terminal_output`; new `web/src/components/TerminalChoiceOverlay.tsx` renders tappable options in `TerminalPanel.tsx` (web `types/index.ts` updated)
- **Mobile chat header buttons relocated** — header actions moved into the activity/processing row with a kebab overflow menu; new `web/src/components/SessionActionBar.tsx` + `HeaderOverflowMenu.tsx`, wired into the mobile branch of `SessionView.tsx`. Desktop layout unchanged
- **Hide Tools defaults ON** — `SessionView.tsx` `readHideTools` now treats absence as enabled (`!== '0' : true`), so tool cards are hidden by default for cleaner reading
- **Settings header safe-area hardened** — `global.css` uses `max(28px, calc(... + env(safe-area-inset-top)))` on `.form-header` and the settings modal header; overlay padding zeroed to avoid double-applying the inset

## Cross-machine sessions for other agents
The `companion-remote` MCP tools reach sessions on any paired server. (The Concierge session and its "C" button, built on them in June 2026, were removed in December 2026: Herald covers it.)

- **Cross-machine session resolver** — new `remote_list_sessions` MCP tool proxies each daemon's `get_sessions`; with `cwd` it returns `resolved` = the newest matching live sessionId (the cross-machine `bin/companion-sessions`).
- **Reliable dispatch handle** — `remote_dispatch` no longer races a 5s timeout to `null`: `resolveTimeoutMs` is threaded + clamped, the default resolve window raised, a `resolveSessionByTmuxName` fallback added, and `tmuxSessionName` is always returned as a last-resort handle
- **TLS cert pinning** — set `certFingerprint` (sha256 of the certificate) on an entry in `mcp-servers.json`; the MCP daemon-client compares `fingerprint256` on connect and rejects with `CertPinMismatch`. Optional/per-server — no fingerprint means today's behavior

## Mobile Header Refinement & Link Autolink (2026-06-09)
Follow-up fixes layered on the Mobile UX round above: walks back the activity-row header relocation in favor of a compact top button row, fixes a doubled status-bar inset, and makes URLs inside markdown emphasis tappable.

- **Compact top-row mobile header** — buttons now stay in a single top row (Back · Terminal · Plan · Bookmarks · Tools ▾ · gear); Files/Search/Skills/Review collapsed into a "Tools" dropdown. The `SessionActionBar` (which had moved buttons into the activity/processing row) was removed and the activity row is conditional again. `HeaderOverflowMenu.tsx` gained an optional `label` prop to render as "Tools ▾"; `web/src/components/SessionActionBar.tsx` deleted
- **Doubled header inset fixed** — `.dashboard` already applies `var(--safe-top)`, and `.session-header-mobile` was applying it again, creating an excessive top band. Inset now applied once plus a 6px gap (`global.css` mobile media queries)
- **Autolink URLs inside emphasis** — `MarkdownRenderer.tsx` previously stored bold/italic inner text as a raw string and never re-parsed it, so URLs inside `**…**` / `*…*` never became links. Bold/italic now carry children and recurse, so URLs (plus code/file links and nested emphasis) inside emphasis render as the accent link pill, enabling long-press → Open Link / Copy link

## Herald — session babysitter (2026-10-06)
- Give Herald a standing brief for one session (goal, direction, "never decide" notes, time limit 5 min - 8 h, default 2 h; answer cap, default 20): it answers the session's simple questions itself ("continue?" and what the brief clearly covers), so long goals stop stalling on small things
- Real judgment calls come to you as the usual "is asking" item plus a card with a suggested answer (Send / Cancel, no countdown); risky ones become hold-to-confirm; permission prompts are never answered
- Guards in code, not in the prompt: the reason must quote the brief, the danger classifier runs on question + answer, a brain that is down or over budget escalates (fails closed), the live prompt is re-checked right before sending, and your own answer always wins
- Ends by itself on time limit, answer cap, session gone, goal done or a loop; every answer is logged ("Out4 asked X, I answered Y", never spoken); briefs survive a daemon restart
- Start by telling Herald (voice or chat, behind a hold-to-confirm card) or with the Babysit button in the session view; bar with status, answers used, time left and log, sidebar badge, "Babysitting" list in the Herald menu
- Decisions use a stronger model (`herald.babysit_model`), metered at its own rate; Herald's chat stays on Haiku. In the sandbox the babysitter only suggests
- Fix: a brief no longer ends as "session closed" minutes after it starts. A flicker in the session listing is not a closed session: the brief ends as "session gone" only after a sustained absence AND a direct check that the tmux session is really gone; the watcher's tmux maps are now swapped in one step, so live sessions are never listed as closed mid-refresh
- Fix (2026-11-03): the suggested-answer card no longer vanishes right after it appears (a session busy only with background agents counted as "the question went away"); a card now comes down at once only for a different real question or an ended brief, otherwise after 2 polls / 10 s without the question
- The session's babysit bar shows the pending suggestion (question, answer, reason) with Send / Cancel (hold-to-send when risky), same confirm path as the Herald card
- The danger check now looks only at what Herald would send (the answer, or the chosen option's label and description), not the session's own narration, so a plain "continue" is answered; permission prompts, "never" notes and destructive answers still come to you

## Desktop — links open in the browser, window comes back (2026-10-06)
- Links in conversations (and "Report issue") open in the system browser on every platform; a native navigation guard keeps every Companion webview on the app, so a link can no longer strand the window on another site
- The main window can always be brought back after closing or minimising it: Dock icon click (macOS), Window > "Show Companion", the tray item and a left-click on the tray icon

## Herald — calmer tones, error and pairing news (2026-10-05)
- Tones only for what needs you by default (a question / approval waiting, a pair request); finished, risky changes, stuck and errors stay silent in the inbox unless enabled under "Tones for"
- No tone for the session on screen or within a minute of using the app; at most one tone per 2 minutes (adjustable), later arrivals folded into it; no backlog when coming back or reconnecting
- Reminders opt-in (one after 10 minutes); "Quiet for 1 hour" from the header bell, by voice ("quiet for an hour", "stop the tones", "tones back on") or the desktop tray; per-session "Mute Herald tones" in the session menu; one device and one tab play tones
- Inbox: "Out4 ended with an error: Bash: FAIL auth.test.ts" (replaces that turn's finished note; "[ended with an error]" in brief me) and pair requests

## Herald — "Hey Jarvis" in the desktop apps, Diagnostics, macOS shortcuts (2026-10-01)
- Fixed: hands-free in the Mac / Windows apps heard "Hey Jarvis" but never answered. With several servers the Herald hub connects after another one; the wake-word events stayed subscribed to the old connection, so every woken utterance was discarded. Subscriptions now follow the hub; a VAD misfire after the wake word still transcribes
- The desktop app keeps listening while its window is covered, minimised or in the tray (default on; webview background throttling and Windows occlusion off)
- Help > Diagnostics (or say "diagnostics"): live mic, level meter, echo canceller and ERLE, VAD, hands-free state and stand-down reason, speaking-elsewhere suppression, wake streaming and last score, asset status, active / speaking device, hub round trip, shortcuts and Input Monitoring; "Copy diagnostics" (redacted JSON)
- Hub logs wake streams, detections with scores and hands-free decisions (rate limited); herald-voice logs each stream's best score
- macOS shortcuts: ⌘⌥Space hold to talk, ⌘⌥⇧H toggle, ⌘⌥⇧B brief, ⌘⌥⇧S stop (never Control+Option); untouched old defaults migrate once; Mac key glyphs; a failed registration offers a free alternative in one click; button to open Input Monitoring settings

## Herald — cost control, offline fallback, hardened triggers (2026-09-30)
- Prompt caching of tools + system (~5.9K tokens) on Haiku 4.5: a warm turn costs roughly a quarter of an uncached one
- Usage meter in the Herald menu ("Today $0.04 · Month $1.10", turns, average per turn, cache hit rate) and an optional monthly budget (80% warning, fallback at 100%); "how much have you cost me" answered from the meter
- Fallback brain: when the API is down, out of credit, rate limited or over budget, Herald answers briefings, status and "what's waiting" from session data, says why once per outage, shows an offline badge and recovers on its own
- Per-device trigger tokens (create / list / rotate / revoke), mic-opening triggers only from the home network / tailnet (hairpin through the public domain counts as home), optional signed triggers (HMAC, 60 s, replay-guarded), distinct tone for remote listening

## Herald — quiet by default: voice commands, brevity, tones (2026-09-30)
- Local voice commands, whole-utterance only (1-5 words after fillers and "Herald"/"Hey Jarvis"): "stop", "repeat that" (replays cached audio), "shorter", "go on", "slower"/"faster", "what's up"; "stop the build" is still a message. Works for push-to-talk, talking over Herald and hands-free
- Spoken cap: at most two sentences / 40 words are read out, then "There's more on screen — say go on."; full text on screen. Setting: Spoken length Short / Full
- Voice-mode replies: spoken messages ask the brain for 1-2 short sentences (about 30 words); reply length setting Auto / Brief / Normal / Detailed stored on the hub (follows you across devices), also changed by saying "keep it short from now on"
- Herald never speaks up on its own: a signature tone (rising G-C-E; insistent for blocked, soft for finished) on one device only (the hands-free or most recently used one), optional reminder for unheard blocks. "Brief me" button, Ctrl+Shift+B, or "what's up" reads only what is new ("Nothing new." otherwise)
- Better recognition: session names and jargon are passed to Whisper as vocabulary hints (A/B on Kokoro clips: 20.6% -> 3.6% word errors, no added latency)
- Talking over Herald now works in hands-free mode (two fixes); Esc stops speech from anywhere on the page

## Herald — voice, Phase 2 (2026-09-30)
- Live on the production daemon (2026-09-30): Herald on Haiku over the anthropic provider, voice service runs as the `herald-voice` systemd user unit (`bin/herald-voice install-unit`, survives reboots)
- Neural voice: Kokoro TTS on a local voice service (`bin/herald-voice`, 127.0.0.1:9889), 27 English voices (default Heart), gapless per-sentence playback, falls back to browser voices per sentence if the service drops
- Push-to-talk: hold the mic button, Space in an empty composer, or Ctrl+Shift+Space (configurable); faster-whisper transcribes on release and sends (or drops it in the box for review)
- Interrupt by talking: Silero VAD stops Herald mid-sentence (client and server queues) and sends what you said
- Hands-free "Hey Jarvis": openWakeWord on the hub, audio sent only while someone is talking, chime on wake, one device at a time, always-visible indicator
- Browser never talks to the voice service; everything rides the authenticated daemon WS. `bin/herald-sandbox https` gives the sandbox a Tailscale HTTPS origin for the mic

## Herald — conversational front layer, Phase 1 (text) (2026-09-30)
- Fast, grounded chat over all coding sessions: "anything for me?", "what is X doing?", "tell X to go ahead"; brain is Claude Haiku (`claude-haiku-4-5`) via the Anthropic API, or any OpenAI-compatible local server (`herald.provider`)
- Deterministic inbox (blocked / finished) derived from session state; headlines are templated, never model-written; "heard" markers persist
- Actions never send directly: a pure danger classifier (deploy, push, prod, secrets, destructive, remote hosts, ...) picks echo (auto-sends after ~5s unless cancelled) or hard-confirm (press-and-hold, expires after 10 min); the model can only raise the tier; batches are classified per session
- Every send re-validates the live terminal right before typing (same prompt still on screen, never free text into a choice box, fails closed if the pane cannot be read)
- Web: docked desktop panel / full-screen mobile view, Ctrl/Cmd+J, streaming replies, inbox chips, countdown and hold-to-confirm cards
- Ops: `bin/companion install-secrets` (Infisical -> chmod-600 env file + systemd drop-in), `bin/companion herald-provider`, `bin/herald-sandbox` isolated test daemon (`COMPANION_SANDBOX=1`: no push, no auto-approve, shared state read-only)

## Shared-folder session mapping fix (2026-10-31)
- A second session in a folder no longer gets mapped to an old transcript: a transcript last written before the tmux session existed (or born before its new-session guard) cannot be claimed, a compaction only claims a file born after it, and a session never falls back to a transcript another session owns
- Bad mappings saved by the old rules heal themselves on the next refresh
- A saved mapping whose transcript was never loaded is now read on demand, so `get_highlights` no longer comes back empty for it

## One-line session status (2026-10-31)
- The chat window's status is one line: what the session is doing in plain words ("Running tests", "Editing src/app.ts", the question it is waiting on), elapsed time ticking while it works, and tool + file counts for the turn; works for Claude and Codex
- Tap the line to see the last five steps with their durations and failures
- `get_highlights` now returns `turn` totals (`daemon/src/turn-stats.ts`), so the counts cover the whole turn even when only a page of messages is loaded

## One-tap account login (2026-11-02)
- Settings > Accounts > Log in runs the login in a hidden tmux session and shows the link and device code in a sheet; nothing is left behind afterwards
- Success, failure, cancel and the 15 minute timeout all kill the session; leftovers of that home are reaped at the next start
- Only https links on allowed login hosts pass, and the link, device code and pasted code never reach logs, audit or errors

## Start-up prompts as a card (2026-11-02)
- Claude's real "Trust this folder?" prompt and its Bypass Permissions warning show as a card with Yes and No, and the session reads as waiting meanwhile
- Answers use the keys the prompt really takes: Claude 2.1.316 draws no digits and selects "No, exit" first, so typed digits did nothing and a stray Enter quit
- Only the user's own tap answers it; a prompt that has gone sends nothing, and one still up 3 s after the keys reports a failure

## In-app dialogs for remove and rename (2026-11-02)
- Remove Session, Rename and Delete server use in-app dialogs, because window.confirm and window.prompt do nothing in the macOS and iOS apps
- The context menu no longer closes when a live conversation auto-scrolls under it
- A removed session leaves the list right away instead of at the next 5 s poll

## Remove Session archives only its own transcript (2026-11-02)
- Remove Session archives a transcript only through a direct mapping the session owns; anything doubtful leaves the file in place
- The response says why with `archiveSkipped`, and snapshots record ownership so a dead session can still archive its own transcript

## iPad counts as mobile (2026-11-02)
- The app treats itself as mobile only when the native platform is Android or iOS; an iPad (which reports a Mac user agent) at full width counted as desktop before
- Fixes the cut-off bottom of the app on iPad when the hardware-keyboard shortcut bar showed or after a rotation (no more desktop keyboard-height hack), turns push registration on, and turns the desktop updater and autostart off there

## Failed choice/approval send feedback
- When sending a choice or approval option fails, an inline "Failed to send — tap to retry" message appears below the options; tapping retries the send, and it auto-dismisses after 5 seconds

## Mission Control overview (2026-11-03)
A phone-first overview of every session across all servers, so several sessions can be watched and answered from one screen.

- List / Overview toggle in the mobile header (remembered); one tile per session with status color, live activity or last message, and "waiting 3m"
- Single-select choice, approval and trust prompts answer straight from the tile; multi-select, "Other" and multi-question prompts open the session; a changed prompt is refused (`stale_prompt`) instead of picking the wrong option
- Stable tile order with long-press Move up/down, a "Needs you" strip, unseen dots, and the overview keeps its scroll position when you go back
- "N need you" chip in SessionView jumps to the next waiting session (oldest first) and replaces the history entry so Back lands on the overview
- Desktop keys: `]` / Mod+Alt+] next waiting session (walking all sessions moved to Mod+Alt+Shift+]), Mod+Alt+1..9 follow the tile order
- Daemon `get_server_summary` adds optional `waitingSince`, `pendingPrompt` and `lastMessage` (one derivation shared with Herald in `pending-prompt.ts`); `send_choice` adds `expectSignature` and `selectedLabels`
- "Needs you" vs "done": a waiting session that just finished and reported back is a calm green "done" tile (last message shown), not an amber "needs you"; once viewed it reads as idle. Only sessions with a prompt or a turn ending on a question count in the strip, the chip and next-waiting (daemon `attention` field, same question predicate as Herald; older daemons: waiting = needs you)
- Two sections so everything fits on one phone screen: full tiles for needs you / working / unseen done, then a compact "Quiet" list (one 44px row per idle or already-seen session); order stays put inside each section and long-press Move up/down works in both
- Safety fix: approval answers were positional against a hard-coded 3-option list while Claude Code 2.1.317 shows 4 options, so "No"/"Reject" (on the tile and in the existing chat view) selected "Yes, and switch to auto mode"; answers are now resolved by label against the box on screen and fail closed
- `send_choice` / `send_input` acknowledge the target session (cancelling its escalation push), not the daemon's active one
- "Mark done" (long-press a tile, or in the chip's Needs-you list): a per-device override when the needs you / done call is wrong; the session drops to Quiet and out of the strip, chip and next-waiting until it has anything new (more activity, working again, or a different prompt: a mark never hides a new question). Marked Quiet rows offer "Unmark"; marks for vanished sessions are pruned

## Project folders: favorites + synced recents (2026-11-15)
The new-session panel gets a Projects tab so you can start a session in a known folder without typing a path.

- Favorite roots (`favorite_dirs` in the daemon config, e.g. ~/local/src) list their subfolders; add/remove from the panel (`add_favorite_dir` / `remove_favorite_dir`)
- Recent directories now live on the daemon (`~/.companion/recent-dirs.json`) and are shared across devices; `get_project_dirs` returns recents plus favorites with their entries (older daemons fall back to the local list)
- Fix: directories of live tmux sessions are now actually merged into recents

## Aurora flair + Graphite theme (2026-11-15)
An optional flair layer on top of every theme, plus a new neutral theme.

- Flair level Off / Subtle / Full in Settings (default Full, synced to the native store): glow, gradient borders and motion on cards, status dots, waiting sessions and the Herald orb corona
- Tokens per theme x level generated by `web/scripts/gen-flair-tokens.mjs` into `flair-tokens.css`; Off has no tokens, so every rule falls back to the flat look
- New Graphite theme (charcoal and silver); the theme grid is a fixed 3 columns that fits phones

## AUQ written early to the transcript (2026-11-15)
- A pending AskUserQuestion that Claude Code flushes to the transcript before it is answered no longer skips the live tmux pane scrape, so the answerable live box still shows
- The live card replaces the transcript copy of the same question instead of showing both; a pending-AUQ fallback card shows in the web chat when no live box is available

## Mobile header fits narrow phones (2026-11-15)
- The Herald pill pushed the settings gear off screen on phones; the title now truncates, gaps tighten, and under 480px the Herald label hides (orb only)

## Codex app-compat threads + nesting (2026-12-09)
A main Codex CLI chat can spawn child Codex chats, the way the Codex desktop app does, and Companion shows them nested.

- New `companion-threads` MCP server (bin `companion-codex-app-mcp`, `mcp/dist/codex-app.js`) emulating the Codex desktop tools `list_projects`, `list_threads`, `create_thread`, `set_thread_title`
- `create_thread` spawns a child Codex chat in tmux, inheriting the caller's profile and permission mode; dedupe-safe pending creations, gated on the `dispatch` capability, 20/min rate limit, audit log
- Daemon thread store `~/.companion/session-threads.json` (parent links, titles, projects) and `threads_*` requests
- Web: child chats nest under their parent in the sidebar and the mobile dashboard (collapsible)
- Docs: `docs/codex-app-compat.md`

## Connection reliability: fast resume + diagnostics (2026-12-14)
The apps notice dead connections sooner and come back faster after the phone or laptop wakes.

- Fast reconnect on resume (3 s on mobile, 60 s on desktop) and a 2 s grace period before the "Reconnecting" UI shows, so brief blips no longer flash
- Client dead-socket detection in ~40 s, where any inbound message counts as liveness; daemon pong timeout 60 s with a 15 s check
- Diagnostics: clients send optional `clientInfo` on authenticate and a `client_reconnect_reason` message; richer daemon disconnect logs; `bin/conn-report` summarises them from the journal
- Less polling: server summary every 15 s, tasks and work groups every 30 s, and none while the page is hidden

## Per-session model + effort chooser (2026-12-14)
Each chat shows its model and effort and can use its own, so different chats can run at different levels.

- Model/effort chip in the session header; tap for a sheet with the available models and effort levels
- Claude chats switch mid-session: `/model` and `/effort` are typed only when idle (queued when busy), the confirmation box is answered, the result is verified from the transcript, and the profile's settings.json `model`/`effortLevel` keys are restored so the switch stays per-chat
- New Session panel picks model/effort at launch for Claude and Codex; saved with the session so recreate keeps them
- Codex chats switch mid-session too: one session-only `/model <slug> --reasoning=<level>` typed when idle (queued when busy), verified from Codex's answer / the rollout / the footer, Codex's error text shown when it refuses; config.toml stays untouched
- Live contract scenarios `model_switch` / `effort_switch` in `bin/test-cc-contract` with captured fixtures

## Local release pipeline (2026-12-16)
Local release pipeline: bin/release builds all platforms on hexi + Mac mini, off GitHub Actions.

- `bin/release` (job-slot wrapped): web + daemon + signed Android APK natively on hexi, Linux desktop in Docker on hexi, macOS (Developer ID, notarized, stapled) + iOS (signed IPA) on the Mac mini via macbox; the three groups run in parallel (~4 min vs 9-13 min on GitHub)
- Publishes TestFlight, then the desktop feed (all platforms or none), the APK and `ios.json`; `--dry-run` builds and verifies without publishing, `--only` picks targets, `--secrets` shows where each secret comes from (env, local file, Infisical)
- Windows still comes from a `release.yml` `windows_only` workflow_dispatch run (`--windows-run <id>`) until the cargo-xwin cross build is tested on a real PC
- `release.yml` calls the same stage scripts (`bin/release.d/`) and stays as the manual fallback; iOS CFBundleVersion is now the commit count

## Themes 2 (released in 1.0.703, 2026-12-25)
Themes as data, on top of the six classic ones, which look exactly as before. See `docs/themes.md`.

- **Gallery** (Settings > Theme > All themes): tap a theme to try it on the whole app; only Keep saves it, Back or a reload brings the old one back
- **Eight hand-made themes**: Phosphor, Blueprint, Synthwave, Noir, Nebula, Contour, Paper, Daylight
- **Six showpieces with a moving background**: Event Horizon, Liquid Chrome, Neon Rain, Borealis, Deep Sea, Holo Foil; still with reduced motion, Flair off, or without a graphics chip
- **Endless**: new themes for as long as you scroll, with filters, shuffle and "more like this"; "New look every day" (off by default) never changes anything while a question is open
- **Make a theme** from a description (Herald's AI provider, 20 an hour, within Herald's budget) or a pasted code; Darker, Calmer, Wilder and codes to share work offline
- Text stays readable, and Yes, Always and No look different, in every theme, tested over thousands of random ones

## Smart copy, answered questions, unreadable prompts (released in 1.0.716, 2026-12-29)
- **Tap inline code** in a message to copy all of it; "Copied" shows only when the copy worked. File links and URLs in code still open on tap
- **Long-press or right-click** offers the whole link, email, code, path or word under the finger; in a code block also the line and the block. The list of other links shows their paths and has no duplicates
- **Select text** opens a frozen copy of the message with the pressed item already selected; desktop right-click has "Copy selection". Works in messages, search results, tool cards, question text and the file viewers, never on answer buttons. Browser check: `bin/e2e-smart-copy`
- **Answered questions stay in the chat** with the chosen options, typed text or "Dismissed", also in old chats and with tool cards hidden; an answer that cannot be matched is shown as recorded, with nothing ticked. Invalid calls are hidden. Browser check: `bin/e2e-auq-cards`
- **Next stays visible** on phones, and an empty multi-select in a multi-question box can be skipped
- **Prompts Companion cannot read**: new sessions open 80x60, the screen is read a second time first, the reason is logged (never the text), and the chat shows the prompt's visible text. These are still answered in the terminal only. See `docs/permission-modes.md`

## Phone chat layout (1.0.717, 2026-12-29)
Phones only; tablets, desktop and phones wider than 768 px in landscape keep the old layout.
- **The header shows the session title** with one status line. Tap it for the full title, status, account and recent steps
- **One row of buttons above the message box**: Stop, Terminal, Agents, model, Tools. It hides while the keyboard is open, and stays in the terminal view and in split screen
- **Review has no bar of its own any more**: Review and Mark reviewed are in Tools, with a badge for unreviewed files, next to Files, Search, Skills, Babysit, Permissions, Bookmarks and Plan
- The chat keeps following the last message when its area shrinks. Browser check: `bin/e2e-phone-layout`

## Active and Others (1.0.718, 2026-12-31)
- **The sessions in use come first**: Active = working, needs you, finished and not seen yet, pinned, or used in the last 4 hours. Everything else folds into one "Others" line with search and project groups. Replaces the List / Overview switch on the phone and the overview's Quiet section
- **Order stays put**: saved per device, new sessions join at the end, Move up / down in the menu; needs-you is highlighted, not moved
- **Hop between them on the phone**: the swap button in a chat opens the same list as a sheet; a swipe on the title bar goes to the next or previous Active session
- **Desktop sidebar**: Active on top, each session listed once, child chats stay with their parent; clearer sidebar colours in every theme
- Checks: `bin/e2e-session-overview`

## Codex chats message each other without asking (1.0.718, 2026-12-31)
- **Opt-in hook** `bin/codex-handoff-hook`: allows only a plain message from one main chat to another recorded main chat of the same profile, both under one folder (`--root`). Anything else still asks. Tests: `bin/test-codex-handoff-hook`; setup in `docs/codex-app-compat.md`
- `list_threads` says what a waiting chat waits for (`waitingFor`: approval, choice, trust or input)
- The caller of a thread tool is found by the thread id Codex sends, not by a stale tmux pane

## Windows releases without GitHub Actions (1.0.718, 2026-12-31)
- `bin/release` publishes the Windows installer cross-built on Linux, with the NSIS marker the updater expects (`bin/release.d/mark-nsis.sh`). `--windows-run <id>` stays as a fallback
