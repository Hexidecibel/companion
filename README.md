# Companion

[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Watch and drive your Claude Code and Codex CLI sessions from a phone, a browser or a desktop app. A small daemon runs next to your coding agents in tmux, reads their transcripts as they are written, and tells you when one needs you: a question, a permission prompt, a failed turn, a session that looks stuck. You answer from wherever you are, and the answer is typed into the real terminal.

![Companion in a browser: eight sessions in the sidebar, and the orchard session asking which harbours to include, with three options, a field for another answer, and Back and Next](docs/screenshots/web-desk.jpg)

## Quick start

```bash
curl -fsSL https://raw.githubusercontent.com/Hexidecibel/companion/main/install.sh | bash
```

The [installer](install.sh) runs on Linux, macOS and WSL. It asks whether to run Companion in Docker or directly on your machine, starts it, and prints the address to open. It never runs `sudo`: if something is missing, it prints the command and stops. Running it again updates the checkout and keeps your settings. For the options, such as `--docker`, `--host`, `--yes` and `--dry-run`, use `... | bash -s -- --help`.

A setup wizard in the web page does the rest: pair this browser, check Claude Code, pick your project folders, start a first session, get the apps.

<img src="docs/screenshots/setup-wizard.jpg" alt="The setup wizard at step 6 of 12, Projects: the folder ~/src is added" width="640">

### Docker, by hand

You need Docker with Compose 2.24 or newer.

```bash
git clone https://github.com/Hexidecibel/companion.git && cd companion
cp .env.example .env        # set COMPANION_PROJECTS, and PUID / PGID (id -u / id -g)
bin/docker up               # pulls ghcr.io/hexidecibel/companion
```

Open `http://localhost:9877/web/`, choose **Pair with a code**, and run `bin/docker pair-code` to see the code. The wizard installs Claude Code into a volume; sign in once with `bin/docker claude`, then `/login`. The image does not include Codex. Upgrades, backups, Tailscale and everything else: [docs/docker.md](docs/docker.md).

**What Docker isolates, and what it does not.** Sessions run in the container as a normal user, and of your files they see only the projects folder you mount, which they can change and delete. They do have network access, including to your local network, and the Claude login stored in the container. Mounting `~/.ssh` for `git push` (off by default) hands them those keys too.

### On the host, by hand

You need git, tmux, and Node.js 20, or 22 and newer. Sessions run as you, with everything your user can reach.

```bash
git clone https://github.com/Hexidecibel/companion.git && cd companion
bin/companion setup               # builds it and writes ~/.companion/config.json
bin/companion start               # or, to start at every login: bin/companion autostart enable
```

Open `http://localhost:9877/web/`. A browser on the same machine pairs without a code. On a Linux server without a screen, run `loginctl enable-linger` once, so that the autostart service keeps running after you log out.

### More devices

In an app or another browser, choose **Add Server**. The apps list servers on the same network; otherwise type the address. Then enter the 6-digit code from `bin/companion pair` (or `bin/docker pair-code`), or approve the device from one that is already paired. From elsewhere, scan the QR code from Settings > Devices. You can revoke each device there.

### Turn on Herald (optional)

Herald is an assistant for all your sessions: it can brief you, answer questions about them and, with your approval, act on them. It is off, and not shown in the app, until you turn it on: **Settings > Herald > Set up**, or the wizard's Herald step. Choose the Claude API with your own key, or a local OpenAI-compatible model. It works at once, without a restart.

Local voice (speech in and out, wake word) is a separate extra:

```bash
docker compose --profile voice up -d                          # Docker
bin/herald-voice install && bin/herald-voice install-unit     # Linux host
```

More: [docs/herald.md](docs/herald.md).

## What it does

| Sessions | Mission Control | A question |
|---|---|---|
| <img src="docs/screenshots/web-phone.jpg" alt="Session list on a phone: three sessions waiting, two working, one of them marked Stuck?, one with an error and two idle" width="240"> | <img src="docs/screenshots/mission-control-phone.jpg" alt="Mission Control on a phone: the lighthouse tile asks which storage to use, with the buttons SQLite and Postgres" width="240"> | <img src="docs/screenshots/auq-card.jpg" alt="The question card: question 2 of 3, three options with descriptions, one of them picked, and a field for another answer" width="300"> |

- **One list for all sessions.** Every Claude Code and Codex session that Companion started or adopted, on every paired server, with its state (waiting, working, idle, error) and what it is doing now. Running subagents count as working.
- **Answer from anywhere.** Questions, plan approvals, tool permissions and start-up prompts show as cards or buttons. Claude Code's multiple-choice questions work with single and multiple choice, several questions and your own text. A prompt that changed in the meantime is refused, not answered wrongly.
- **Mission Control.** On a phone, a tile per session and a strip that says which ones need you. Simple prompts can be answered from the tile.
- **Notifications.** In the app or browser at once, then as a push if you have not looked, with a bell per session and quiet hours ([docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md)). Push needs some setup, see [Apps and updates](#apps-and-updates).
- **Stuck detection, without an LLM.** The same test failing again and again, repeated tool calls, edits undone and redone, no progress, a hung command ([docs/stuck-detection.md](docs/stuck-detection.md)).
- **Code review per turn.** Edits grouped by the turn that made them, with risk flags, mark as reviewed, and revert ([docs/code-review-2.md](docs/code-review-2.md)).
- **Subagents.** An Agents page shows what each one is doing, across all sessions.
- **Start sessions.** Claude Code or Codex, from a favorite or recent folder, with any of your accounts ([docs/profiles.md](docs/profiles.md)).
- **Terminal, files and search** for each session ([docs/SESSION-CONTROLS.md](docs/SESSION-CONTROLS.md)).
- **Tools for other agents.** The MCP server in [mcp/](mcp/README.md) lets Claude Code list, read and message sessions on your paired servers, and start new ones where you allow it.
- **Themes.** Six classic ones, six with moving backgrounds, eight with their own fonts and textures, and an endless supply of generated ones. With Herald's AI provider set up, you can describe one ([docs/themes.md](docs/themes.md)).

<img src="docs/screenshots/themes.jpg" alt="The theme gallery: Event Horizon, Liquid Chrome, Neon Rain, Borealis, Deep Sea and Holo Foil with moving backgrounds, and three of the styled themes below" width="560">

*The pictures show the real app with made-up sessions (`bin/readme-shots`).*

Limits: previews that Claude Code attaches to a question are shown only in the terminal, and multiple-choice boxes with more than 9 rows have to be answered there.

## Apps and updates

The web app at `http://<host>:9877/web/` needs no installation. The same app is also available for Android (APK), macOS (Apple silicon), Windows and Linux (AppImage, deb). The **Your devices** step of the setup wizard links the current installers; you can open the wizard again from Settings > Setup. The files on GitHub Releases are old (v0.2.5, February 2026).

- **Updates.** The Android app and the macOS, Windows and AppImage builds find new versions by themselves. A deb install does not.
- **iOS** builds go to TestFlight. There is no public invitation; without one, use the web app or build it yourself.
- **Push.** Android uses Firebase (FCM) and iOS uses Apple's service (APNs), sent straight from your daemon. The credentials have to belong to the app build, so with the ready-made apps push does not work for your own server; for that you build the apps with your own Firebase project or Apple key ([docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md), [docs/desktop-mobile.md](docs/desktop-mobile.md)).

## Configuration

`~/.companion/config.json`, written on the first run. Most of it can be changed in the app or with `bin/companion config set`.

| Option | Default | Description |
|--------|---------|-------------|
| `port` | 9877 | Port of the web page and the WebSocket API |
| `token` | (generated) | Old all-powerful server token; paired devices have their own |
| `name` | host name | Name shown in the apps |
| `pairing` | true | Allow new devices to pair |
| `pairing_allow_public` | false | Allow pairing by code from outside your network or tailnet |
| `tls` | false | HTTPS, with `cert_path` and `key_path` |
| `tmux_session` | "main" | Default tmux session name |
| `code_home` | "~/.claude" | Claude Code's directory |
| `mdns_enabled` | true | Let apps on the same network find the server |

With `tls` off, traffic is not encrypted. For access from outside your network, use Tailscale or an HTTPS proxy.

## Service management

```bash
bin/companion autostart enable    # install as a user service (systemd / launchd)
bin/companion autostart disable   # remove the service
bin/companion start [-f]          # start the daemon (-f: in the foreground)
bin/companion stop | restart
bin/companion status
bin/companion logs
bin/companion config              # show or set config values
bin/companion pair [--qr]         # approve or deny devices, or print a pairing QR
bin/companion devices             # paired devices: list | revoke | rename
```

To uninstall, run `bin/companion autostart disable` and `bin/companion stop`, then delete `~/.companion` and the checkout. With Docker, `docker compose down -v` also deletes the volumes: the Claude login, transcripts and paired devices.

## How it works

```mermaid
flowchart LR
  Apps["Web, desktop and<br/>mobile apps"] <-- "WebSocket :9877" --> Daemon
  MCP["mcp/<br/>other agents"] <--> Daemon
  Daemon["Daemon<br/>Node.js + TypeScript"] -- "send-keys" --> Tmux["tmux sessions<br/>claude / codex"]
  Tmux -- "write" --> Logs[("transcripts<br/>~/.claude, ~/.codex")]
  Logs -- "watch" --> Daemon
  Daemon -. "FCM / APNs" .-> Phone["push"]
```

- **Transcripts first.** The daemon reads the JSONL files the CLIs write, and only what was appended. It looks at the terminal for what is not in them, such as a pending question.
- **Never type over you.** Before it types, the daemon checks the prompt box, and refuses if there is a draft in it, someone is typing, or a prompt is on screen.
- **Pairing.** A code is valid for 2 minutes and 5 tries, and is refused from public networks by default; a QR code works once, for 10 minutes. Each device gets its own token, stored as a hash.
- **Tested against the real Claude Code.** Its question box is not a public API, so `bin/test-cc-contract` asks and answers questions in the installed version ([docs/cc-contract-tests.md](docs/cc-contract-tests.md)).

```
daemon/     Node.js daemon
web/        React + Vite client, also the UI of the apps
desktop/    Tauri 2 shell for the desktop and mobile apps
mcp/        MCP servers
voice/      Herald's local voice service (Python)
triggers/   Herald remote triggers for macOS and Windows
docker/     image entrypoint and helpers
```

## Development

```bash
bin/test                  # everything: type checks, lint, tests, web build
bin/test --fast [files]   # only the tests related to what changed
bin/test-install          # the installer, with stand-ins for Docker and Node.js
```

[CI](.github/workflows/ci.yml) checks the daemon and the web client on every push and pull request to `main`, and the [Docker workflow](.github/workflows/docker.yml) builds the images when their files change. Publishing an image is a manual run of that workflow. App releases are built with `bin/release` on the maintainer's machines, with [release.yml](.github/workflows/release.yml) for Windows and as a fallback.

## Documentation

| Doc | Description |
|-----|-------------|
| [Docker](docs/docker.md) | First run, volumes, upgrades, backups, Tailscale, voice |
| [Features](FEATURES.md) | Full feature list |
| [Session controls](docs/SESSION-CONTROLS.md) | Conversation, files, terminal, keyboard shortcuts |
| [Notifications](docs/NOTIFICATIONS.md) | Send rules, bells, push setup |
| [Permission modes](docs/permission-modes.md) | Claude Code's permission modes from the app |
| [Account profiles](docs/profiles.md) | Several Claude or Codex logins |
| [Codex](docs/codex.md) | Codex CLI support |
| [Herald](docs/herald.md) | The assistant, voice and remote triggers |
| [Themes](docs/themes.md) | How themes are made and checked |
| [Desktop and mobile](docs/desktop-mobile.md) | Building, signing and updating the apps |
| [Architecture](docs/ARCHITECTURE.md) | System design and WebSocket protocol |
| [Development](docs/DEVELOPMENT.md) | Building, testing, troubleshooting |

## Privacy

Companion is self-hosted: no telemetry and no analytics. Your data goes to your own devices, to Google or Apple if you set up push, and to the AI provider you choose if you turn on Herald. The setup wizard asks the maintainer's update feed for the app installers (`COMPANION_APP_FEED_URL=` turns that off), and the installed apps check it for updates. See [PRIVACY.md](PRIVACY.md).

## License

MIT. See [LICENSE](LICENSE).

Companion is an independent project, not affiliated with or endorsed by Anthropic or OpenAI. It runs the Claude Code and Codex CLIs you installed, signed in with your own account.
