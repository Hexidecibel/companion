# Codex-app thread tools for Codex CLI (`companion-codex-app` MCP)

The Codex desktop app gives a chat four tools to manage other chats: `list_projects`, `list_threads`, `create_thread` and `set_thread_title`. Prompts written for the app (for example the Guyde setup prompts, where one main chat creates about 12 child chats) use them by name. `mcp/src/codex-app.ts` provides those four tools plus `send_message_to_thread` to a Codex CLI session that Companion runs, over the LOCAL daemon's `threads_*` requests. Child chats are real Codex sessions in tmux, and the web app nests them under their parent (sidebar and mobile list, collapsible, showing the title).

## Pieces

| Piece | Where |
|---|---|
| MCP server (stdio) | `mcp/src/codex-app.ts`, `mcp/src/codex-app/{tools,local-config}.ts`, built to `mcp/dist/codex-app.js` (bin `companion-codex-app-mcp`) |
| Daemon requests | `daemon/src/handlers/threads.ts`: `threads_list_projects`, `threads_list`, `threads_create`, `threads_set_title`, `threads_set_project_label` |
| Logic | `daemon/src/threads/`: `service.ts` (list/create/title, dedupe), `caller.ts` (who is calling), `projects.ts` (git roots), `store.ts` (persistence), `wire.ts` (spawn via the normal Codex launch path) |
| Protocol | `daemon/src/threads/protocol.ts` mirrored byte for byte in `web/src/types/threads.ts` (mirror test). `SessionSummary.thread` (optional) carries `parentId`, `title`, `projectId`, `pending` |
| Web | `web/src/utils/threadTree.ts` (`nestChildSessions`), `SessionSidebar.tsx`, `MobileDashboard.tsx` |
| Live probe | `daemon/scripts/codex-threads-probe.js` (probe instance only) |

## Registration (Codex profile config.toml)

Add this to the profile's `config.toml` (for the Guyde profile, `~/.codex-guyde/config.toml`, `CODEX_HOME=/home/hexi/.codex-guyde`). Companion does not edit Codex config files itself.

```toml
[mcp_servers.companion-threads]
command = "node"
args = ["/home/hexi/local/src/companion/mcp/dist/codex-app.js"]
env_vars = ["TMUX_PANE", "CODEX_THREAD_ID"]
startup_timeout_sec = 20
tool_timeout_sec = 90
```

- No token goes in the toml. The server reads `~/.companion/config.json` (or `COMPANION_CONFIG`) and uses the first listener that has the `dispatch` remote capability (else the first listener), on 127.0.0.1. Overrides: `COMPANION_DAEMON_HOST`, `COMPANION_DAEMON_PORT`, `COMPANION_DAEMON_TOKEN`, `COMPANION_DAEMON_TLS`, or `COMPANION_MCP_SERVER=<name>` for an `~/.companion/mcp-servers.json` entry.
- `tool_timeout_sec = 90`: `create_thread` waits up to 30 s by default (max 55 s) for the new chat's real thread id.
- `env_vars = ["TMUX_PANE", "CODEX_THREAD_ID"]` is optional. Codex passes only allowlisted variables to MCP servers, so caller identity does not depend on it (see below).
- `create_thread` needs the `dispatch` remote capability on that listener (`bin/companion enable-remote`; remember that flags replace the whole block). Each creation is rate limited (20 per minute) and audit-logged as `threads_create`.
- The daemon must be running a build that has the `threads_*` handlers. An older daemon answers with an unknown-request error.

## Caller identity

The daemon works out which chat is calling, in this order:

1. `COMPANION_THREAD_SESSION` (explicit session name, if set in the MCP env).
2. **pid ancestry (primary)**: the MCP server sends its pid. The daemon walks `/proc/<pid>/status` PPid links upwards until it reaches a tmux `pane_pid` on its own tmux server. Codex starts MCP servers as its children, and Codex runs in the pane, so this works without any environment variable.
3. A unique live match for the calling thread id: `_meta.threadId`, which Codex sends with every tool call, else `CODEX_THREAD_ID`. This is the one that works with Codex's shared app-server (seen in 0.180.0), where MCP servers are children of the app-server, not of the pane, and inherit its `TMUX_PANE`. A stale or ambiguous ID prevents fallback to an inherited pane.
4. `TMUX_PANE` when available and no thread ID was supplied.

The caller's cwd is used only to pick its project when no session is found. The result names the method used (`caller.via`: `explicit` / `pid` / `thread` / `pane` / `none`). A child inherits the caller's Codex profile (for example `guyde`) and permission mode.

## Tools and schemas

The app's own schemas are not published, so the inputs are lenient: unknown keys are ignored (listed in `ignoredSettings`), and common spellings are accepted.

**`list_projects`** `{}` returns `{currentProjectId, caller, projects: [{id, name, label?, sourceFolder, folders, isGit, isCurrent, threadCount}]}`.
A project is a git root, with worktrees grouped under their main repository (`git rev-parse --git-common-dir`), or a plain folder when it is not in git. `id` = `proj_` + 12 hex of the main root, stable across restarts. The caller's project is listed first and marked `isCurrent`. A label can be set with `threads_set_project_label` (`{project, label}`, daemon request only). `project` matches an id, label, name or folder everywhere.

**`list_threads`** `{projectId?, includeArchived? = true, includeAllAgents? = false}` returns `{caller, threads, pendingCreations}`. Each thread has these fields:
`id`, `threadId`, `title`, `projectId`, `projectName`, `cwd`, `workingFolder`, `parentThreadId`, `parentSessionName?`, `archived`, `pending`, `status`, `sessionName`, `agent`, `profileId?`, `createdAt?`, `isCaller?`, `error?`.
- `id` is the Codex rollout (thread) id. While that id is not known yet, `id` is `tmux:<session>`.
- `waitingFor` (only while `status` is `waiting`) is `approval`, `choice` or `trust` when that prompt is on the chat's screen, else `input`: it is free for the next message.
- Archived means the thread is recorded but its tmux session is gone.
- Live Codex sessions that Companion did not create are listed too, with `parentThreadId: null`.
- `pendingCreations` lists creations still `spawning` or `started` without a thread id. Never create those again.

**`create_thread`** takes:

| Field | Required | Aliases | Notes |
|---|---|---|---|
| `prompt` | yes | `startupPrompt`, `startup_prompt`, `initialPrompt`, `message`, `input`, `text` | The startup prompt |
| `commandRoot` | no | `cwd`, `workingDirectory`, `working_folder`, `folder`, `directory`, `path`; may also sit inside `settings` | |
| `projectId` | no | `project`, `project_id` | |
| `title` | no | `name` | |
| `settings` | no | | `{permissionMode?: "default" \| "bypassPermissions", model?}` |
| `waitMs` | no | | |
| `location` | no | `environment`, `mode` | `local` only |

It returns `{result, threadId, ...thread, ignoredSettings?, note?}`:
- `created`: spawned, and the real thread id is known.
- `pending`: spawned, but the id is not known within `waitMs`, or the startup prompt was not sent because Codex showed a start-up screen (see Caveats). Do not retry. `list_threads` shows it under `pendingCreations`, then as a normal thread.
- `existing`: nothing was spawned, because one of these already exists:
  - a recorded, non-archived creation with the same project, cwd and title (or the same prompt when there is no title);
  - a live chat with that title in that cwd and project;
  - an identical creation still in flight (it shares that result).

  `allowDuplicate: true` skips the live-title match only.

Further rules:
- The default cwd is the caller's project folder.
- `commandRoot` must exist and be allowed by the daemon (home, `/tmp`, `/var/tmp`, or `allowedPaths`).
- A `commandRoot` outside the project's folders is allowed. The thread is still recorded in the requested project.
- `model` is recorded but not applied: the child uses the profile's model. It is reported in `ignoredSettings`.

**`set_thread_title`** `{threadId, title}`:
- `threadId` aliases: `thread_id`, `id`, `chatId`, `chat_id`, `thread`. `title` alias: `name`.
- `threadId` accepts a thread id, `tmux:<session>` or a session name.
- The title is persisted and shown in Companion: it is the session's friendly name, and renaming in the app updates it too.
- Returns `{ok: true, ...thread}`.

Errors come back as `isError` results: `{error, detail?, hint?}`. The codes are `invalid_arguments`, `invalid_payload`, `invalid_cwd`, `unknown_project`, `unknown_thread`, `spawn_failed`, `tmux_create_failed`, `capability_disabled`, `rate_limited`, `threads_unavailable`, and transport errors.

## Idempotency ("never retry an uncertain creation")

- The record is written as `spawning` before tmux is touched. Its states are `spawning`, then `started`, then `ready`, or `failed`.
- A lock serializes the check-and-record step, so two identical calls cannot both spawn.
- A record still `spawning` after 120 s with no tmux session becomes `failed`. Failed records do not block a new creation.
- Young pending records (up to 120 s) are never shown as archived. This covers the roughly 2 s tmux list cache.

## Persistence

Records are kept in `~/.companion/session-threads.json` (up to 500, oldest dropped). They hold the thread id, session name, title, parent, project, cwd, state and createKey.
- A sandbox (`COMPANION_SANDBOX=1`) whose config dir is the real `~/.companion` keeps the records in memory only.
- The probe and sandbox instances have their own HOME, so they write their own file.

## Caveats

- **Trust prompt or bypass warning:** if the new Codex shows its "Trust this folder?" prompt (a git folder it has not trusted yet) or the bypass-permissions warning, the startup prompt is NOT typed into it. The result is `pending`, with a note to answer the prompt in Companion and then send the startup prompt. The tool never answers a trust prompt itself.
- **Thread id timing:** Codex creates the rollout when the first turn starts, so a creation is `created` only after the startup prompt is accepted.
- **Visibility:** child chats are ordinary Companion sessions on the default tmux server. They show up nested under the parent in every connected app.

## Live check (probe instance only)

```bash
T=/tmp/claude-1000/cdxt; W=/tmp/claude-1000/cdxt-work; mkdir -p -m 700 $T; mkdir -p $W
env -u TMUX -u TMUX_PANE TMUX_TMPDIR=$T HERALD_SANDBOX_DISPATCH=1 bin/herald-sandbox --instance probe start
env -u TMUX -u TMUX_PANE node daemon/scripts/codex-threads-probe.js --tmux-tmpdir $T --work $W
bin/herald-sandbox --instance probe stop; env -u TMUX TMUX_TMPDIR=$T tmux kill-server; rm -rf $T $W
```

- `HERALD_SANDBOX_DISPATCH=1` (non-default instances only) turns on the dispatch capability on the probe listener.
- The work dir must be under `/tmp`, because the probe's HOME is the sandbox home.
- The probe runs one real Codex in a plain non-git folder, so there is no trust prompt. That costs one tiny turn.

## Messaging and workspace recovery

`send_message_to_thread` takes an exact `threadId` and a `message`. It requires dispatch capability and one idle or waiting Codex target. The daemon rechecks the current conversation before calling its guarded input handler. Upgrade both daemon and MCP together for this check. Delivery acknowledges input only. Check the conversation before retrying a timeout.

### Messages without a prompt each time

Codex has its own `codex_tui.send_message_to_thread` (`mcp__codex_tui__...`), separate from this server. Codex 0.180.0 fixes its approval mode to `prompt`: it asks on every call and does not remember "allow for this session" or "always allow". Do not add `[mcp_servers.codex_tui]` to `config.toml`: Codex then refuses to start its thread tools ("a configured MCP server already owns the TUI tools namespace").

`bin/codex-handoff-hook` is a Codex `PermissionRequest` hook that answers for the user when sender and recipient are both main chats under a `--root` folder; anything else still asks. It cannot judge what a message says. The recipient's own approvals are untouched. In the profile's `hooks.json`:

```json
{"hooks": {"PermissionRequest": [{
  "matcher": "^mcp__codex_tui__send_message_to_thread$",
  "hooks": [{"type": "command", "timeout": 5,
    "command": "/path/to/companion/bin/codex-handoff-hook --root /path/to/worktrees"}]
}]}}
```

Codex ignores a new or changed hook until the user trusts it with `/hooks`. Tests: `bin/test-codex-handoff-hook`.

For local Linux recovery, run these commands in the intended Codex profile with Python 3.9+, tmux, Codex and the local Companion daemon available. Use the same tmux server as the daemon. Save while the intended sessions are healthy. Saving again replaces that group with currently verified sessions. Repeat `--exclude NAME` to omit specific sessions.

```sh
bin/companion-workspace save development --root "$HOME/src/worktrees"
bin/companion-workspace status development
bin/companion-workspace restore development
bin/companion-workspace restore development --apply
```

Snapshots under `$CODEX_HOME/companion-workspaces` (default `~/.codex/companion-workspaces`) contain local paths and identifiers. Keep them private. Restore previews by default. Only missing sessions launch with the original name, directory, profile home, `COMPANION_APP=1` and `codex resume ID`. A nonzero exit indicates missing or unresolved entries. The check verifies process and Companion mapping. Review any startup prompts separately. Detached sessions need only `tmux attach-session -t '=NAME'` for terminal access.

For opt-in login recovery, invoke the absolute restore command with `--apply` from your login automation after the daemon is ready, with the correct CODEX_HOME and PATH. No startup hook is installed by default. To make the skill discoverable, symlink this checkout's `skills/companion-session-management` directory into the profile's skills directory.

Example user unit for a saved group named `development`. Adjust the checkout, profile and executable paths before enabling it. The unit waits for the local daemon to answer before attempting recovery.

```ini
[Unit]
Description=Resume Companion development sessions
After=companion.service
Requires=companion.service

[Service]
Type=oneshot
Environment=CODEX_HOME=%h/.codex
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
WorkingDirectory=%h/src/companion
ExecStartPre=/bin/sh -c 'for i in $(seq 1 30); do bin/companion-sessions --json >/dev/null && exit 0; sleep 2; done; exit 1'
ExecStart=%h/src/companion/bin/companion-workspace restore development --apply
TimeoutStartSec=10min

[Install]
WantedBy=default.target
```
