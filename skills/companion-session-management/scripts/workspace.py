#!/usr/bin/env python3
"""Save, inspect or resume a named group of local Companion Codex sessions."""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

BIN = Path(__file__).resolve().parents[3] / "bin"
HOME = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").resolve()
UUID = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
NAME = re.compile(r"[a-zA-Z0-9_][a-zA-Z0-9_-]*")


def inventory():
    rows = json.loads(
        subprocess.check_output([BIN / "companion-sessions", "--json"], timeout=15)
    )
    result = subprocess.run(
        [
            "tmux",
            "list-panes",
            "-a",
            "-F",
            "#S\t#{session_attached}\t#{pane_current_command}\t#{pane_start_command}",
        ],
        capture_output=True,
        text=True,
        timeout=5,
    )
    if result.returncode and not (
        result.stderr.startswith("no server running")
        or (
            result.stderr.startswith("error connecting to")
            and "No such file" in result.stderr
        )
    ):
        raise RuntimeError(result.stderr.strip())
    panes = {}
    for line in result.stdout.splitlines():
        name, attached, command, start = line.split("\t", 3)
        panes.setdefault(name, []).append((int(attached), command, start))
    live = {}
    for row in rows:
        name = row["name"]
        if name not in panes or row.get("inactive"):
            continue
        path = Path(row.get("conversationPath") or "").resolve()
        tid = path.stem[-36:]
        if UUID.fullmatch(tid) and path.is_relative_to(HOME / "sessions"):
            live[name] = dict(
                name=name, thread=tid, cwd=row["projectPath"], rollout=str(path)
            )
    return panes, live


def status(item, panes, live):
    name, tid = item["name"], item["thread"]
    path = Path(item["rollout"]).resolve()
    if (
        not NAME.fullmatch(name)
        or not UUID.fullmatch(tid)
        or not path.is_relative_to(HOME / "sessions")
        or not path.name.endswith(tid + ".jsonl")
        or not path.is_file()
        or not Path(item["cwd"]).is_absolute()
        or not Path(item["cwd"]).is_dir()
    ):
        return "invalid-path-or-profile"
    if any(n != name and row["thread"] == tid for n, row in live.items()) or any(
        n != name and tid in start for n, ps in panes.items() for _, _, start in ps
    ):
        return "other-name-or-duplicate"
    if name not in panes:
        return "missing"
    if live.get(name) != item or len(panes[name]) != 1:
        return "occupied-or-unverified"
    attached, command, _ = panes[name][0]
    if command != "codex":
        return "check-process"
    return "attached" if attached else "detached"


def launch(item):
    name = item["name"]
    codex = shutil.which("codex")
    if not codex:
        raise RuntimeError("codex is missing from PATH")
    subprocess.run(
        [
            "tmux",
            "new-session",
            "-d",
            "-s",
            name,
            "-c",
            item["cwd"],
            "-e",
            "COMPANION_APP=1",
            "-e",
            f"CODEX_HOME={HOME}",
            "-e",
            f"COMPANION_THREAD_SESSION={name}",
            codex,
            "resume",
            item["thread"],
        ],
        check=True,
        timeout=10,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["save", "status", "restore"])
    parser.add_argument("group")
    parser.add_argument("--root", type=Path, help="save sessions in this folder tree")
    parser.add_argument(
        "--exclude",
        action="append",
        default=[],
        help="omit exact tmux name when saving",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="actually launch missing sessions during restore",
    )
    args = parser.parse_args()
    if not NAME.fullmatch(args.group):
        parser.error("use letters, numbers, underscores or hyphens for group names")
    if args.action != "save" and (args.root or args.exclude):
        parser.error("--root and --exclude apply only to save")
    file = HOME / "companion-workspaces" / (args.group + ".json")
    panes, live = inventory()
    if args.action == "save":
        if not args.root or not args.root.is_dir():
            parser.error("save requires an existing --root")
        items = [
            row
            for name, row in live.items()
            if name not in args.exclude
            and Path(row["cwd"]).resolve().is_relative_to(args.root.resolve())
        ]
        if not items or any(
            status(i, panes, live) not in ("attached", "detached") for i in items
        ):
            raise RuntimeError("empty or ambiguous group, previous snapshot preserved")
        file.parent.mkdir(mode=0o700, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            mode="w", dir=file.parent, delete=False
        ) as tmp:
            json.dump(items, tmp, indent=2)
        os.replace(tmp.name, file)
    else:
        items = json.loads(file.read_text())
    failed = False
    for item in items:
        state = status(item, panes, live)
        if args.action == "restore" and args.apply and state == "missing":
            panes, live = inventory()
            state = status(item, panes, live)
            if state == "missing":
                launch(item)
                for _ in range(20):
                    time.sleep(0.5)
                    panes, live = inventory()
                    state = status(item, panes, live)
                    if state in ("attached", "detached"):
                        break
        print(state, item["name"], item["thread"], item["cwd"], sep="\t", flush=True)
        failed |= state not in ("attached", "detached")
    return int(failed)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (
        OSError,
        RuntimeError,
        ValueError,
        subprocess.SubprocessError,
        KeyError,
    ) as exc:
        sys.exit(str(exc))
