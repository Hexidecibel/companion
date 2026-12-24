# Notifications

Push notifications, escalation tiers, quiet hours, and per-session controls.

## Overview

Companion uses a 2-tier model to tell you when a session needs you:

1. **In-app / browser / OS notification**: immediate, on connected clients
2. **Push notification** (FCM on Android, APNs on iOS): after a grace delay (default 45 s), only when the send rules below allow it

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
   - **Rate limit** backstop per session (default 60 s, capped at 60 s on migration). A new prompt (`needs_input`) within the window is held, not dropped: one push when the window ends, for the last prompt, after a look whether it is still up. Answered, replaced, muted or being viewed = no push. Another session's push does not take a held one along: each waits for its own window and is looked at before it goes out. For a prompt in the terminal the episode is one appearance of its box (see `docs/permission-modes.md`): an identical request right after it is a new episode, the same box drawn again is not.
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

## Push Notifications

Push notifications reach your phone even when the app is closed. Android uses Firebase Cloud Messaging (FCM); iOS uses Apple Push Notification service (APNs) directly from the daemon (`daemon/src/apns.ts`), with no Firebase in the iOS app. Each registered device carries a `tokenType` (`fcm` / `expo` / `apns`) and `push.ts` routes per device; devices registered before this field existed are treated as FCM (or Expo, by token prefix).

### Android: Firebase Setup

1. Create a project at [Firebase Console](https://console.firebase.google.com)
2. Add an Android app with package name `com.hexidecibel.companion`
3. Download the service account credentials JSON
4. Place it on your server (e.g., `~/.companion/fcm-service-account.json`, mode 0600)
5. Set the path in your daemon config:
   ```json
   {
     "fcm_credentials_path": "~/.companion/fcm-service-account.json"
   }
   ```
6. Restart the daemon

The app's `google-services.json` comes from the `GOOGLE_SERVICES_JSON_B64` secret (`inf://prod/companion/...`): `bin/release.d/android.sh` and CI decode it, and `desktop/scripts/setup-android.sh` writes it into `gen/android/app/` when the variable is set. It is not kept in `desktop/`.

### iOS: APNs (token auth)

The daemon signs an ES256 provider JWT with an APNs auth key (`.p8`) and talks HTTP/2 to `api.push.apple.com` (production) or `api.sandbox.push.apple.com` (sandbox). Environment variables (daemon env; `bin/companion install-secrets` materializes them into `~/.companion/herald.env`, which the unit loads):

| Var | Required | Default |
|-----|----------|---------|
| `APNS_KEY_P8` | yes | PEM text of the `.p8`, or base64 of it |
| `APNS_KEY_ID` | yes | |
| `APNS_TEAM_ID` | no | `8NXF7SYHC3` |
| `APNS_TOPIC` | no | `com.hexidecibel.companion` (the bundle id) |

The repo's `.cush-secrets` has `APNS_KEY_P8` and `APNS_KEY_ID` (`inf://prod/companion/...`); `bin/companion install-secrets` puts them in place (then restart the daemon). Without them the daemon logs `APNs not configured` and APNs devices count as failed sends (FCM is unaffected). Sandbox daemons (`COMPANION_SANDBOX=1`) never send.

**The current key is production-only.** Apple answers `403 BadEnvironmentKeyInToken` on the sandbox host, so only TestFlight / App Store builds (aps-environment `production`) get pushes; Xcode development builds (`/ios`, aps-environment `development`) register a sandbox token that cannot be delivered. Use a key enabled for "Sandbox & Production" to test dev builds.

Delivery details:
- The app reports `apnsEnv` (read from its embedded provisioning profile). If APNs says `BadDeviceToken`, the daemon retries once on the other host and, when that works, stores the corrected environment. `410 Unregistered` (or `BadDeviceToken` on both hosts) removes the device.
- Config errors (`InvalidProviderToken`, `DeviceTokenNotForTopic`, `BadEnvironmentKeyInToken`, ...) are logged once per send and keep the device; `429` / `5xx` / timeouts are retryable.
- Payload: `aps.alert {title, body}`, `sound`, `thread-id` = sessionId, plus `type`, `sessionId`, `sessionName`, `timestamp`; trimmed to 4 KB. `apns-collapse-id` is the session id.

Check the key without a device (on hexi, after a daemon build):

```bash
cd daemon && npm run build
set -a; . ~/.companion/herald.env; set +a   # or however APNS_* are loaded
node scripts/apns-send.js --check            # fake token: expects 400 BadDeviceToken from production
node scripts/apns-send.js --token <hex> [--env sandbox] [--title T] [--body B]   # real device
```

### Custom Tauri Plugin

The `fcm` plugin (`desktop/src-tauri/plugins/tauri-plugin-fcm/`) has a Kotlin side (Firebase Messaging, Android) and a Swift side (`ios/Sources/PushPlugin.swift`, native APNs). Commands: `get_push_token` (returns `{token, type: "fcm"|"apns", env?, platform}`), the older `get_fcm_token`, `request_notification_permission`, `is_notification_permission_granted`. Events (`tokenRefresh`, `notificationReceived`, iOS `notificationTapped`) reach the web layer through `addPluginListener('fcm', ...)`. The web side (`web/src/services/push.ts`) sends `register_push { deviceId, fcmToken, tokenType, apnsEnv?, platform? }`.

On iOS the plugin adds `application:didRegisterForRemoteNotificationsWithDeviceToken:` / `didFailToRegister...` to the app delegate class at runtime (chaining any existing implementation), since Tauri owns the delegate. The app needs the `aps-environment` entitlement: `desktop/scripts/setup-ios.sh` writes it (`COMPANION_APS_ENVIRONMENT`, default `development`; release passes `production`), and the release script and CI fail if the signed app lacks `aps-environment=production`.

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

The daemon tracks registered push devices. You can view and remove devices via the escalation settings screen in the app; each shows how it is reached (FCM, Expo, or APNs with its environment).

## Away Digest

When you return after 5+ minutes of inactivity, a "While you were away" banner summarizes what happened — completed sessions, waiting sessions, and errors. This is built from the daemon's notification history (persisted to disk).
