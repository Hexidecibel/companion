---
name: companion-session-management
description: Inspect, group, recover or reconnect local Companion Codex sessions after a reboot, diagnose stale caller identity, or route a requested message to an existing worktree owner.
---

Use the bundled `scripts/workspace.py` from this skill's directory with the intended CODEX_HOME and the local daemon's tmux server. Confirm the profile, project and exact thread IDs with Companion list_threads and the Codex thread inventory. Compare CODEX_THREAD_ID and cwd against the reported caller before relying on inherited defaults. Flag disagreement and use explicit targets.

- For a named group, run `scripts/workspace.py status GROUP`. Existing snapshots are in `$CODEX_HOME/companion-workspaces` or `~/.codex/companion-workspaces`. Preserve a pre-outage snapshot during recovery.
- To record a healthy group, use `scripts/workspace.py save GROUP --root ABSOLUTE_FOLDER` with optional repeated `--exclude TMUX_NAME`. This replaces the named snapshot. Check membership against the intended worktrees. Several threads may share a directory.
- Preview with `scripts/workspace.py restore GROUP`. For authorized recovery add `--apply`. Detached means running without a terminal client. Offer `tmux attach-session -t '=NAME'` for terminal access. Leave occupied, ambiguous and running sessions alone. Check status after a timeout before retrying. Verify waiting or working state separately in Companion and report unresolved prompts.
- Without a snapshot, reconcile archived Companion metadata with local rollout history, exact original session names and live tmux panes. Never guess a missing ID or substitute create_thread for resume.
- For authorized messages, verify the unique recipient by thread ID, profile and worktree. Use Companion send_message_to_thread with threadId and message, or Codex send_message_to_thread with threadId and prompt when available. Send once. Check thread history for a reply or uncertain delivery. Never type through an approval prompt or retry through another channel after a refusal.
