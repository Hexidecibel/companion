#!/usr/bin/env bash
# Companion installer.
#
#   curl -fsSL https://raw.githubusercontent.com/Hexidecibel/companion/main/install.sh | bash
#
# Asks whether to run Companion in Docker (sandboxed) or directly on this
# machine, then sets it up. Never runs sudo, never overwrites an existing .env
# or config, never touches local changes; safe to run again. Options: --help.
# Works with the bash 3.2 of macOS. Everything is in functions and main() is
# called on the last line, so a cut-off download does nothing. Test: bin/test-install.
set -euo pipefail

REPO_URL="${COMPANION_REPO:-https://github.com/Hexidecibel/companion.git}"
DEFAULT_PORT="${COMPANION_INSTALL_DEFAULT_PORT:-9877}"

usage() {
  cat <<'USAGE'
Companion installer

  curl -fsSL https://raw.githubusercontent.com/Hexidecibel/companion/main/install.sh | bash
  curl -fsSL .../install.sh | bash -s -- [options]

  --docker          Run in Docker: sessions see only the projects folder you pick
  --host            Run directly on this machine
  --dir PATH        Where to put Companion (default: ~/companion)
  --projects PATH   Docker: the folder with your projects (default: ~/projects)
  --port N          Port of the web page (default: 9877, or the next free one)
  --yes             Ask nothing, take the suggested answers
  --dry-run         Show what would be done, change nothing
  --help            This text
USAGE
}

say() { printf '%s\n' "$*"; }
die() { printf '\n%s\n' "$*" >&2; exit 1; }

# Run a command, or only show it with --dry-run. Children never read our stdin (it is the script).
run() {
  if [ "$DRY" = 1 ]; then say "  would run: $*"; else "$@" </dev/null; fi
}

# ask QUESTION DEFAULT -> $ANSWER. Reads the terminal, since stdin is the download.
ask() {
  ANSWER="$2"
  [ "$ASK" = 1 ] || return 0
  printf '%s [%s] ' "$1" "$2" >&3
  local line=""
  IFS= read -r line <&3 || die "No answer; nothing was changed."
  [ -z "$line" ] || ANSWER="$line"
}

port_open() { (exec 4<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

health() {
  curl -fsS -m 3 "http://127.0.0.1:$1/health" 2>/dev/null || curl -fsSk -m 3 "https://127.0.0.1:$1/health" 2>/dev/null
}

wait_health() {
  local i=0
  while [ "$i" -lt 60 ]; do
    if health "$1" >/dev/null; then return 0; fi
    sleep 1
    i=$((i + 1))
  done
  return 1
}

# The port for a new install: --port, else the default or the next free one.
choose_port() {
  PORT="${OPT_PORT:-$DEFAULT_PORT}"
  port_open "$PORT" || return 0
  [ -z "$OPT_PORT" ] || die "Port $PORT is already in use. Pick another one with --port."
  while port_open "$PORT"; do
    PORT=$((PORT + 1))
    [ "$PORT" -le 65535 ] || die "No free port found. Pick one with --port."
  done
  say "Port $DEFAULT_PORT is in use on this machine, so Companion will use $PORT."
}

# Sets DOCKER_PROBLEM to why Docker cannot be used ("" = it can).
check_docker() {
  DOCKER_PROBLEM=""
  if ! command -v docker >/dev/null 2>&1; then
    DOCKER_PROBLEM="Docker is not installed (https://docs.docker.com/get-docker/)"; return
  fi
  local v major minor
  v="$(docker compose version --short 2>/dev/null </dev/null || true)"
  v="${v#v}"; major="${v%%.*}"; minor="${v#*.}"; minor="${minor%%.*}"
  case "$major$minor" in
    ''|*[!0-9]*) DOCKER_PROBLEM="Docker Compose v2 is missing (https://docs.docker.com/compose/install/)"; return ;;
  esac
  # env_file "required: false" in docker-compose.yml needs 2.24.
  if [ "$major" -lt 2 ] || { [ "$major" -eq 2 ] && [ "$minor" -lt 24 ]; }; then
    DOCKER_PROBLEM="Docker Compose is version $v; 2.24 or newer is needed"; return
  fi
  if ! docker info >/dev/null 2>&1 </dev/null; then
    DOCKER_PROBLEM="Docker does not answer: start it, or allow your user to use it"
  fi
}

node_ok() {
  local v
  v="$(node -v 2>/dev/null </dev/null || true)"
  v="${v#v}"; v="${v%%.*}"
  case "$v" in ''|*[!0-9]*) return 1 ;; esac
  [ "$v" -eq 20 ] || [ "$v" -ge 22 ]
}

# How to install system packages here; "" when the system is not known.
package_command() {
  if [ "$OS" = Darwin ]; then
    if command -v brew >/dev/null 2>&1; then echo "brew install"; fi
  elif command -v apt-get >/dev/null 2>&1; then echo "sudo apt-get install -y"
  elif command -v dnf >/dev/null 2>&1; then echo "sudo dnf install -y"
  elif command -v pacman >/dev/null 2>&1; then echo "sudo pacman -S --needed"
  elif command -v zypper >/dev/null 2>&1; then echo "sudo zypper install -y"
  elif command -v apk >/dev/null 2>&1; then echo "sudo apk add"
  fi
}

# Stop with the exact commands when something is missing. Nothing is installed for you.
check_tools() {
  local missing="" pkg tool node_missing=0
  for tool in "$@"; do
    command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
  done
  if [ "$MODE" = host ]; then
    if ! node_ok || ! command -v npm >/dev/null 2>&1; then node_missing=1; fi
  fi
  [ -n "$missing" ] || [ "$node_missing" = 1 ] || return 0

  say ""
  say "Something is missing. Run this, then start the installer again:"
  say ""
  if [ -n "$missing" ]; then
    pkg="$(package_command)"
    if [ -n "$pkg" ]; then
      say "  $pkg$missing"
    elif [ "$OS" = Darwin ]; then
      say "  Install Homebrew (https://brew.sh), then: brew install$missing"
    else
      say "  Install with your package manager:$missing"
    fi
  fi
  if [ "$node_missing" = 1 ]; then
    if [ "$OS" = Darwin ] && command -v brew >/dev/null 2>&1; then
      say "  brew install node"
    elif [ "$OS" = Linux ] && command -v apk >/dev/null 2>&1; then
      say "  sudo apk add nodejs npm"
    else
      # Many distributions still package an older Node.js.
      say "  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash"
      say "  (open a new terminal)"
      say "  nvm install 22"
    fi
    say ""
    if command -v node >/dev/null 2>&1; then
      say "Companion needs Node.js 20, or 22 and newer, with npm. Found: $(node -v 2>/dev/null </dev/null || echo unknown)"
    else
      say "Companion needs Node.js 20, or 22 and newer, with npm."
    fi
  fi
  exit 1
}

full_path() {
  case "$1" in
    "~") printf '%s' "$HOME" ;;
    "~/"*) printf '%s' "$HOME/${1#\~/}" ;;
    /*) printf '%s' "$1" ;;
    *) printf '%s' "$PWD/$1" ;;
  esac
}

get_code() {
  say ""
  if [ -e "$DIR/bin/companion" ] && [ -e "$DIR/.git" ]; then
    say "Companion is already in $DIR."
    if [ -n "$(git -C "$DIR" status --porcelain --untracked-files=no </dev/null)" ]; then
      say "It has local changes, so it was not updated."
    elif ! run git -C "$DIR" pull --ff-only --quiet; then
      say "It could not be updated (see above); going on with the version that is there."
    fi
    return 0
  fi
  if [ -e "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then
    die "$DIR exists and is not a Companion checkout. Pick another folder with --dir."
  fi
  say "Getting Companion into $DIR ..."
  run git clone --quiet "$REPO_URL" "$DIR" || die "Could not download Companion from $REPO_URL."
}

# KEY=value lines over .env.example. Values travel in the environment, so no character in them is special.
write_env() {
  local tmp="$DIR/.env.new.$$"
  (
    umask 077
    P="$PROJECTS" U="$(id -u)" G="$(id -g)" N="$PORT" awk '
      /^COMPANION_PROJECTS=/ { v = ENVIRON["P"]; if (v ~ /[^A-Za-z0-9\/._-]/) v = "\047" v "\047"; print "COMPANION_PROJECTS=" v; next }
      /^PUID=/ { print "PUID=" ENVIRON["U"]; next }
      /^PGID=/ { print "PGID=" ENVIRON["G"]; next }
      /^COMPANION_PORT=/ { print "COMPANION_PORT=" ENVIRON["N"]; next }
      { print }' "$DIR/.env.example" >"$tmp"
  )
  mv "$tmp" "$DIR/.env"
}

choose_projects() {
  ask "Which folder holds your projects? Sessions will see only this folder" "${OPT_PROJECTS:-$HOME/projects}"
  PROJECTS="$(full_path "$ANSWER")"
  while [ "$PROJECTS" != / ] && [ "${PROJECTS%/}" != "$PROJECTS" ]; do PROJECTS="${PROJECTS%/}"; done
  case "$PROJECTS" in
    *\'*|*:*|*\\*|*$'\n'*) die "Docker cannot use a folder with a quote, colon or backslash in its name: $PROJECTS" ;;
  esac
  if [ "$PROJECTS" = / ] || [ "$PROJECTS" = "$HOME" ]; then
    die "$PROJECTS holds your keys and logins too. Pick a folder that holds only projects."
  fi
}

addresses() {
  local ip=""
  if [ "$OS" = Darwin ]; then
    ip="$(ipconfig getifaddr en0 2>/dev/null || true)"
  else
    ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  fi
  say "  On this machine:     http://localhost:$PORT/web/"
  [ -z "$ip" ] || say "  From other devices:  http://$ip:$PORT/web/"
}

closing() {
  say ""
  say "Herald, the assistant for all your sessions, is optional and off until you turn it on in Settings > Herald (or in the setup wizard)."
}

pair_code() { "$DIR/bin/docker" pair-code 2>/dev/null </dev/null | sed -n 's/^ *Pairing code: *//p' || true; }

# A code exists only after a device has asked for one: wait for it.
wait_pair_code() {
  local old new i=0
  old="$(pair_code)"
  say ""
  say "Open the address and choose \"Pair with a code\". The code will appear here (Ctrl-C stops waiting)."
  while [ "$i" -lt 90 ]; do
    new="$(pair_code)"
    if [ -n "$new" ] && [ "$new" != "$old" ]; then
      say ""
      say "  Pairing code: $new"
      return 0
    fi
    sleep 2
    i=$((i + 1))
  done
  say "No device asked for a code yet."
}

install_docker() {
  local answer
  if [ -f "$DIR/.env" ]; then
    PORT="$(sed -n 's/^COMPANION_PORT=//p' "$DIR/.env" | tail -1 | tr -d "\"'")"
    PORT="${PORT:-9877}"
    say "Keeping your settings in $DIR/.env (port $PORT)."
    [ -z "$OPT_PORT$OPT_PROJECTS" ] || say "--port and --projects were not used; change them in that file."
  else
    choose_port
    if [ "$DRY" = 1 ]; then
      say "  would create the folder $PROJECTS if it is missing"
      say "  would write $DIR/.env: COMPANION_PROJECTS=$PROJECTS PUID=$(id -u) PGID=$(id -g) COMPANION_PORT=$PORT"
    else
      mkdir -p "$PROJECTS"
      write_env
      say "Wrote $DIR/.env (projects: $PROJECTS, port $PORT)."
    fi
  fi

  say ""
  say "Starting Companion (the first time downloads the image) ..."
  run "$DIR/bin/docker" up || die "Docker could not start Companion (see above). Try again with: $DIR/bin/docker up"
  if [ "$DRY" = 1 ]; then closing; return 0; fi
  wait_health "$PORT" || die "Companion started but does not answer on port $PORT. Look at: $DIR/bin/docker logs"

  say ""
  say "Companion is running."
  addresses
  answer="$(health "$PORT" || true)"
  case "$answer" in
    *'"setupComplete":true'*) ;;
    *) [ "$ASK" = 0 ] || wait_pair_code ;;
  esac
  say ""
  say "  Pairing code for a device:  $DIR/bin/docker pair-code   (after choosing \"Pair with a code\")"
  say "  Stop / start:               $DIR/bin/docker down | up"
  say ""
  say "The setup wizard in the web page installs Claude Code in the container and helps you sign in."
  closing
}

config_port() {
  node -e '
    try {
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      process.stdout.write(String(c.port || (c.listeners && c.listeners[0] && c.listeners[0].port) || 9877));
    } catch (e) { process.stdout.write("9877"); }' "$1" </dev/null
}

install_host() {
  local config="${COMPANION_CONFIG:-$HOME/.companion/config.json}" autostart=0
  if [ -f "$config" ]; then
    PORT="$(config_port "$config")"
    say "Keeping your settings in $config (port $PORT)."
    [ -z "$OPT_PORT" ] || say "--port was not used; change it with: $DIR/bin/companion config set port N"
    if health "$PORT" >/dev/null; then
      say ""
      say "Companion is already running, and was left alone."
      addresses
      say "  To build and use a newer version:  $DIR/bin/companion restart"
      closing
      return 0
    fi
    if port_open "$PORT"; then
      die "Another program uses port $PORT. Stop it, or change the port: $DIR/bin/companion config set port N"
    fi
  else
    choose_port
  fi

  # Builds, and writes the config on the first run (COMPANION_PORT counts only then).
  # Companion is not running here, so setup returns instead of waiting for devices.
  say ""
  say "Building Companion (a few minutes the first time) ..."
  run env COMPANION_PORT="$PORT" COMPANION_SKIP_POSTINSTALL=1 "$DIR/bin/companion" setup ||
    die "The build failed (see above). Try again with: $DIR/bin/companion setup"

  if [ "$OS" = Darwin ] || systemctl --user show-environment >/dev/null 2>&1 </dev/null; then
    ask "Start Companion by itself when you log in? (y/n)" y
    case "$ANSWER" in [Yy]*) autostart=1 ;; esac
  fi
  if [ "$autostart" = 1 ]; then
    run "$DIR/bin/companion" autostart enable
  else
    run "$DIR/bin/companion" start || die "Companion did not start (see above)."
  fi
  if [ "$DRY" = 1 ]; then closing; return 0; fi
  wait_health "$PORT" || die "Companion does not answer on port $PORT. Look at: $DIR/bin/companion logs"

  say ""
  say "Companion is running. Open the web page to finish the setup:"
  addresses
  say ""
  say "  A browser on this machine pairs by itself. For other devices:  $DIR/bin/companion pair"
  if [ "$autostart" = 1 ] && [ "$OS" = Darwin ]; then
    say "  It starts by itself when you log in."
  elif [ "$autostart" = 1 ]; then
    say "  A server without a screen: 'loginctl enable-linger' once keeps it running after you log out."
  else
    say "  After a restart of this machine:  $DIR/bin/companion start"
  fi
  closing
}

choose_mode() {
  [ -z "$MODE" ] || return 0
  check_docker
  if [ "$ASK" = 0 ]; then
    if [ -z "$DOCKER_PROBLEM" ]; then MODE=docker; else MODE=host; fi
    return 0
  fi
  local suggested=1
  say ""
  say "How do you want to run Companion?"
  say ""
  if [ -z "$DOCKER_PROBLEM" ]; then
    say "  1) In Docker, sandboxed (recommended). Sessions see only the projects folder you pick."
  else
    say "  1) In Docker, sandboxed. Not possible yet: $DOCKER_PROBLEM"
    suggested=2
  fi
  say "  2) On this machine. Sessions run as you, with everything you can reach."
  say ""
  while :; do
    ask "1 or 2?" "$suggested"
    case "$ANSWER" in
      1) MODE=docker; return 0 ;;
      2) MODE=host; return 0 ;;
    esac
  done
}

need_value() { [ -n "${2:-}" ] || die "$1 needs a value (see --help)."; }

main() {
  MODE="" OPT_DIR="" OPT_PROJECTS="" OPT_PORT="" YES=0 DRY=0 ASK=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --docker) MODE=docker ;;
      --host) MODE=host ;;
      --dir) need_value "$@"; OPT_DIR="$2"; shift ;;
      --projects) need_value "$@"; OPT_PROJECTS="$2"; shift ;;
      --port) need_value "$@"; OPT_PORT="$2"; shift ;;
      --yes|-y) YES=1 ;;
      --dry-run) DRY=1 ;;
      --help|-h) usage; return 0 ;;
      *) die "Unknown option: $1 (see --help)." ;;
    esac
    shift
  done
  case "$OPT_PORT" in
    '') ;;
    *[!0-9]*|0*|??????*) die "--port needs a number from 1 to 65535." ;;
    *) [ "$OPT_PORT" -le 65535 ] || die "--port needs a number from 1 to 65535." ;;
  esac

  OS="$(uname -s)"
  case "$OS" in
    Linux|Darwin) ;;
    *) die "This installer is for Linux and macOS. On Windows, run it inside WSL." ;;
  esac
  [ "$(id -u)" != 0 ] || die "Run this as your normal user, not as root: Claude Code refuses to run Companion's sessions as root."

  if [ "$YES" = 0 ]; then
    if (exec 3<>/dev/tty) 2>/dev/null; then
      exec 3<>/dev/tty
      ASK=1
    elif [ -z "$MODE" ]; then
      die "There is no terminal to ask in. Choose with --docker or --host (or --yes for the suggested one)."
    fi
  fi

  say "Companion installer"
  choose_mode
  if [ "$MODE" = docker ]; then
    check_docker
    [ -z "$DOCKER_PROBLEM" ] || die "$DOCKER_PROBLEM"
    check_tools git curl
  else
    [ -z "$OPT_PROJECTS" ] || say "--projects is only for Docker and was not used."
    check_tools git curl tmux
  fi

  # Run from a checkout: use that one. From the web: ~/companion.
  local here=""
  if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
    here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    [ -e "$here/bin/companion" ] || here=""
  fi
  if [ -n "$OPT_DIR" ]; then DIR="$(full_path "$OPT_DIR")"
  elif [ -n "$here" ]; then DIR="$here"
  else
    ask "Where should Companion go?" "$HOME/companion"
    DIR="$(full_path "$ANSWER")"
  fi
  if [ "$MODE" = docker ] && [ ! -f "$DIR/.env" ]; then choose_projects; fi

  get_code
  if [ "$MODE" = docker ]; then install_docker; else install_host; fi
}

main "$@"
