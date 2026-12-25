# Privacy Policy

**Companion**
Last updated: December 2026

## Overview

Companion is a self-hosted application. Your data stays on your own server and devices. We do not collect any of it. Data reaches other companies only through the optional features described below: push notifications and Herald.

## How Companion Works

Companion consists of a daemon (server component) that you run on your own machine, and client apps (Android, iOS, web, desktop) that connect to your daemon over your local network or the internet. All communication happens directly between your devices and your self-hosted server.

## Data Collection

**We do not collect any data.** Specifically:

- No analytics or telemetry
- No crash reporting sent to us
- No usage tracking
- No advertising
- No user accounts on our servers
- No data shared with third parties

## Data Stored on Your Devices

The client apps store the following locally on your device:

- **Server connection details** (IP address, port, authentication token) in local storage or the platform keychain
- **Push notification tokens** (if you enable push notifications) — sent only to your own daemon server
- **UI preferences** (theme, layout settings, muted sessions) in local storage

## Data Stored on Your Server

The daemon you run on your own server stores:

- **Configuration** (port, token, TLS settings) at `~/.companion/config.json`
- **Session mappings** and **notification history** at `~/.companion/`
- **Push notification device tokens** (if push is configured) — stored only on your server

All of this data lives on hardware you control.

## Push Notifications

Push notifications are optional. The app works fully without them. If you set them up, your own server sends them directly to:

- **Google** (Firebase Cloud Messaging) for Android, using a Firebase project that you control
- **Apple** (Apple Push Notification service) for iPhone and iPad, using an Apple push key

The credentials are stored on **your** server, and each device sends its push token only to **your** server.

A notification contains the session's name and a short text of up to about 200 characters. That text can come from the session itself, for example the question it is asking. It passes through Google or Apple on its way to your device. See [Google's privacy policy](https://policies.google.com/privacy) and [Apple's privacy policy](https://www.apple.com/legal/privacy/).

## Herald

Herald, the optional assistant, is off until you turn it on. It then sends what it needs to answer you, including parts of your sessions, to the AI provider you choose: Anthropic, with your own API key, or a model server of your own. Describing a theme in words uses the same provider. Herald's voice service runs on your own server.

## Network Communication

All network traffic between your devices and your daemon uses WebSocket connections. TLS encryption is supported and recommended for connections over the internet. The setup wizard and the installed apps also ask the project's update feed for new versions, as any download does; no session data is part of that. In the Docker image, `COMPANION_APP_FEED_URL=` turns the wizard's lookup off.

## Third-Party Services

Companion does not integrate with any third-party analytics, advertising, or tracking services. The external services it can use are the ones above: push notifications, Herald's AI provider and the update feed. Claude Code and Codex talk to their own providers, under your accounts and their terms.

## Children's Privacy

Companion is a developer tool and is not directed at children under 13. We do not knowingly collect information from children.

## Changes to This Policy

If this privacy policy changes, the updated version will be published in the project repository.

## Contact

For questions about this privacy policy, open an issue at [github.com/Hexidecibel/companion](https://github.com/Hexidecibel/companion/issues).
