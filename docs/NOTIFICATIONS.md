# Notifications

Push notifications, escalation tiers, quiet hours, and per-session controls.

## Overview

Companion uses a 2-tier model to tell you when a session needs you:

1. **In-app / browser / OS notification**: immediate, on connected clients
2. **Push notification** (FCM): after a grace delay (default 45 s), only when the send rules below allow it

This lets you catch things quickly if you're at your desk, while still getting a phone buzz if you've walked away.

## Send Rules (push)

Events are decided in `daemon/src/escalation.ts` (`handleEvent`), in this order:

1. **Type toggle / bell off**: the event type is disabled in settings, or the session's bell is `off`: nothing at all (no in-app, no push).
2. **Once per episode**: an episode is one "needs you" moment (the pending prompt / tool call / turn). The same episode never notifies twice; it ends when the session works again or you interact with it.
3. **In-app tier**: recorded in history and shown on clients right away.
4. **Push gate** (any reason keeps it in-app only, logged as `in-app only (<reason>)`):
   - `needs_input` (a permission prompt, AskUserQuestion, plan approval, a pane approval box) can push. A plain finished turn (`waiting_for_input`, "done") pushes only with **Push when a turn finishes** (`pushOnDone`, default off). A session in bypass-permissions mode whose tool is just running is not a prompt.
   - **Being viewed**: a connected client reports the session on screen and the app visible + focused (`client_presence`).
   - **Session bell**: `on` pushes; `auto` (default) pushes only while armed; `work_group_ready` and `usage_warning` are not tied to a session and skip this check.
   - **Rate limit** backstop per session (default 60 s, capped at 60 s on migration).
5. **Grace delay** (`pushDelaySeconds`, default 45 s). The scheduled push is cancelled if you interact with the session or open it (presence) in the meantime, and re-checked against presence when it fires.
6. **Quiet hours** suppress the push when it fires. Pushes pending at the same time are consolidated into one message.

History records a push only when at least one device actually received it; dead tokens are dropped, and a token re-registering under a new device id replaces the old entry.

### Session bell (off / on / auto)

- **auto** (default): armed for `bellAutoWindowMinutes` (default 120, set in Notification Settings > Auto Bell Window) after you type into the session: `send_input` (also remote MCP `remote_send_input`), `send_choice`, images, feedback, `cancel_input`. Herald voice and auto-approval do not arm it.
- **on**: push whenever the session needs you.
- **off**: the old per-session mute, no notifications at all.
- Set it from the session row menu (Bell: Auto/On/Off), or the session settings (Auto/On/Off). Row icon (tooltip says which): on, auto while armed, off (struck through); nothing for idle auto. `Cmd/Ctrl+Alt+Shift+M` toggles off/auto.
- Protocol: `get_session_bells`, `set_session_bell {sessionId, mode}`, broadcast `session_bell_changed {sessionId, mode, armedUntil?}`. The legacy `get_muted_sessions` / `set_session_muted` / `session_mute_changed` stay and stay in sync (muted = off). Stored in `notification-state.json` `sessionBells` (schema v3 migrated `mutedSessions` to off).

### Presence (no push while viewed)

The web client sends `client_presence {sessionId, sessionIds?, visible}` to each daemon (`web/src/services/presence.ts`): the session(s) on screen (main + split; none while the Herald screen covers them on mobile) and whether the app is visible and focused. It is re-sent on session switch, visibility / focus / blur, Tauri resume/pause, and after every reconnect. The daemon keeps it per socket, so it is gone when the client disconnects (dead sockets close after 90 s without a pong).

## Browser Notifications

Desktop and web clients send native OS notifications immediately when a session enters the "waiting for input" state. These use the browser Notification API (web) or native OS notifications via Tauri (desktop — macOS Notification Center, Linux libnotify).

No setup required — just allow notifications when prompted.

## Push Notifications (FCM)

Push notifications reach your phone even when the app is closed. They use Firebase Cloud Messaging (FCM) on Android and APNs (via FCM) on iOS.

### Firebase Setup

1. Create a project at [Firebase Console](https://console.firebase.google.com)
2. Add an Android app with package name `com.companion.app`
3. Download the service account credentials JSON
4. Place it on your server (e.g., `~/.companion/fcm-service-account.json`, mode 0600)
5. Set the path in your daemon config:
   ```json
   {
     "fcm_credentials_path": "~/.companion/fcm-service-account.json"
   }
   ```
6. Restart the daemon

The mobile app registers its FCM token automatically on connect via the `register_push` message.

### Custom Tauri Plugin

The Android and iOS apps use a custom Tauri plugin (`desktop/src-tauri/plugins/tauri-plugin-fcm/`) to handle FCM token registration and incoming push messages natively.

## Quiet Hours

Schedule a window where push notifications are suppressed. Browser notifications still fire.

Configure via the escalation settings in the app or through the daemon API:

```json
{
  "quietHoursStart": "22:00",
  "quietHoursEnd": "08:00"
}
```

## Per-Server Preferences

Each server connection can have its own notification preferences (instant vs delayed, quiet hours). Configure in the server edit screen.

## Usage Threshold Alerts

The usage dashboard can send push notifications when utilization crosses configurable thresholds (50%, 75%, 90%, 95%). These use the same FCM pipeline as session notifications.

## Devices

The daemon tracks registered push devices. You can view and remove devices via the escalation settings screen in the app.

## Away Digest

When you return after 5+ minutes of inactivity, a "While you were away" banner summarizes what happened — completed sessions, waiting sessions, and errors. This is built from the daemon's notification history (persisted to disk).
