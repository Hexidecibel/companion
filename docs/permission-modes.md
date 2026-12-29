# Permission modes

Claude Code sessions only (Codex has no equivalent). Seen on Claude Code 2.1.357 and 2.1.358. Code: `daemon/src/permission-mode/`, `daemon/src/agents/claude/auto-mode-box.ts`, `daemon/src/agents/claude/run-anyway.ts`; web: `PermissionMode*.tsx`, `AutoConfirmCard.tsx`, `BlockedRow.tsx`, `RunAnywayBanner.tsx`, `hooks/useAnswerChoice.ts`. `daemon/src/permission-mode/protocol.ts` is mirrored byte for byte in `web/src/types/permissionMode.ts`.

## Modes

| Mode | App label | Behaviour |
|------|-----------|-----------|
| `bypassPermissions` | Bypass | no approval prompts; only reachable in a chat started with it |
| `auto` | Auto | a classifier blocks risky actions |
| `acceptEdits` | Accept edits | edits run, other tools ask |
| `plan` | Plan | plans first; in a chat started with bypass it does not ask before most edits or commands (the sheet shows a note) |
| `manual` | Ask first | asks |

`default` at launch means: no flag, Claude Code's own setting. A scaffolded project gets a bypass default and pre-approved whole tools only when the user chose bypass; otherwise only Read, Glob, Grep and scoped rules are pre-approved.

## Where the state comes from

Pane footer, then the last mode in the transcript, then the saved mode (the launch choice, updated by every change). The footer reading holds until the transcript records something newer: Shift+Tab in an idle session writes nothing to the transcript until the next turn.

- Transcript records from before the (re)launch or the last save do not count (`permissionModeAt`): a recreated chat still has its old transcript.
- After a daemon restart or a recreate the footer is captured once (`lookOnce`; a screen that is still starting is tried again up to 5 times, 5 s apart). Every other capture taken anyway also feeds it.
- A mode seen outside our own switch (Shift+Tab in the terminal) is saved, so a recreate does not fall back to a more permissive launch mode. Not saved: modes a switch passes through, and bypass when a switch got stuck there.
- A footer on a pane with a box on it is ignored: a command can draw one.

## Switch rules (`service.ts`)

- There is no command for it: press Shift+Tab once, read the footer, repeat until the target shows, at most one lap.
- No key while the session works, a prompt or overlay is up, there is a draft, someone types, or the pane cannot be read. The last check uses the capture taken right before the key, under the injector's send lock.
- `InputInjector.withHold`: text, choices and keys from the app, Herald or the terminal view wait during the switch (up to 8 s, then refused with a message). Interrupts (Ctrl+C, Escape) go through.
- A switch that stops partway on bypass, when bypass was neither the start nor the target, presses on to leave it, even while the session works or someone types. Never with a box on screen: then the chat stays in bypass and the answer says so.
- The reply always carries the mode the footer really shows.

## Confirmation boxes (countdowns)

"Auto mode needs your confirmation for this command" and "Dangerous rm operation on ..." exist only on the pane. Claude Code blocks the command by itself after 2 minutes; a key pressed in the box ends the countdown, the box stays.

- Detected by `parseAutoModeBox` at any width (sentences wrap). The command is hostile input: it may draw rules, titles, rows or a whole fake box. Claude Code indents it by a column, so only rules from column 0 count, and only text below the last of them is read. The whole box must have the known shape (title, two dashed rules as wide as the border, reason, question, rows 1..n with one cursor, only Yes and No rows, key hint last).
- The wording without that shape, or a box taller than the capture, is "Open terminal to answer". It never falls through to the parser for ordinary boxes. A question (`Ask · ` title or tab bar) is never taken for one of these boxes, whatever it quotes.
- Shown as a card with the command and the time left, and pushed at once (no grace delay, no rate limit; mute, bell, quiet hours and "being viewed" still apply).
- Answered by on-screen label with `expectSignature`. "No" is row 3 in one box and row 2 in the other. The signature covers the command exactly as on screen, not the countdown: `rm a b` and `rm ab` differ, and a resize that wraps the command elsewhere makes an answer stale. The injector looks again right before the key: box gone, changed, or under 2 s left means no key.
- A second box right after the first gets its own push.
- Only the user answers them. Herald, babysit, auto-approval and typed text are refused.

Auto-approval (all modes) presses "Yes" only in an ordinary approval box that a fresh capture shows. Without one it sends nothing.

## Blocked actions

Auto mode's refusals are in the transcript: a `user` entry with `toolDenialKind: "automode-blocked"`. `blocked.ts` goes by that field, never by the text, and sets `ToolCall.blocked`. The chat shows "Blocked by auto mode" with the action and the reason, also with tool cards hidden. "[No rule named]" and "Blocked by classifier" count as no reason. A retry is allowed in the terminal with `/permissions`.

### "Run anyway?"

After some blocks (seen when the block names a rule) Claude Code offers to run the command after all, in a banner directly above the prompt box:

```
╭ Run anyway? Auto mode blocked it: Destructive or Unwanted Actions
│ Claude says: Run the force push ...
│ git push --force origin main
╰ ctrl+x y always · ctrl+x o once · ctrl+x d deny · Learn more
```

- It is not a prompt that blocks: the turn is over, and messages and mode switches work. So it is no pending prompt, no status and no push. The next message removes it.
- `parseRunAnyway` reads it; `get_highlights` carries it as `runAnyway`; the chat shows "Auto mode blocked this. Open the terminal to allow it." with the command above the input. Companion never presses its keys.
- The command is hostile text. Only a whole frame from column 0 that ends right above the prompt box counts; everything in the conversation is indented.
- The first key reads "this session" or "always". A narrow terminal wraps the title onto "│" rows and drops keys from the end.

## Answering an ordinary approval

Rule: if it is not certain which box is on screen, press nothing and say so.

- `parseApprovalBox` (`daemon/src/agents/claude/approval-box.ts`) reads the title, the detail line and the command between the dashed rules; the rows are the last run that starts at "1.", below the last rule. The dim "│" before each line of a part with several lines is Claude's gutter and is removed; a "│" of the command stays. Every reader captures the same depth (`BOX_CAPTURE_LINES`).
- The plan box has a "▔" border and is indented. Its last row, "Tell Claude what to change", is a text field: the card names it as "only in the terminal" and offers the others. In the terminal view, "3" opens it and the next text is sent as feedback.
- A box taller than the terminal shows only its end and "↑ N more lines". It can be answered when Claude's own lines say what it is ("make this edit to a.txt", "create a.txt", the gutter of a shell command); the card says that the top is hidden. When the transcript has exactly one pending call that fits what is on screen, the card shows its whole request (`approval-call.ts`); that is display only and decides nothing. Only the user answers such a box (and auto-approval of a tall edit or write), not Herald or the babysitter.
- An open text field takes digits as text: a row being amended (Tab), the plan's last row, or the cursor on "don't ask again for: npm run *". The hint line then lacks "tab to amend". Such a box is "open terminal to answer".
- **Every box has an identity of its own** (`box-appearance.ts`), part of the signature of every kind of box, because two boxes can look the same (the same command twice, or tall ones with the same end). `watcher.identifyBox` / `injector.boxes` give it; whoever reads a box for a client, a push, Herald or auto-approval goes through them, with the capture recorded by its start time (`boxes.captured`). A look-alike is a new box when the screen was seen without one in between, when its "2 of 3" counter moved, or when the transcript (main or `subagents/`) says that a call it may ask for started or ended since it appeared. Claude Code 2.1.358 writes `call-started` 12-35 ms after a "Yes" in the main session, before it draws the next box; a "No", a question and a sub-agent's call show only as a tool result, up to ~150 ms later.
- In doubt the identity is new: the old card is refused and the user taps the new one. A harmless new identity (an overlay, half a repaint) keeps its `episode`, which is what pushes, `episodeKey` and Herald's lists compare, so nobody is alerted twice. Ids start with a random word per daemon process: after a restart every old card is refused.
- A key spends the identity: a second tap with the same card never presses anything. If the next box is drawn before the transcript has grown, it still carries the spent identity and is refused until the transcript line is there. If someone used the terminal less than 2 s ago, the injector waits 300 ms and looks again before it presses.
- After a key the injector watches for up to 2.5 s. Gone, or another identity = applied, also when the next box looks the same. A text field opened = `choice_not_applied`. The same box still there = `choice_unclear`: the message says that the key was sent and to check the terminal, the box gets a new identity, and the refreshed card allows a deliberate second try. Auto-approval, Herald and the babysitter never press again by themselves.
- `newRequest` marks a box that looks like the one right before it; the card then says "New request". In the web app `PromptGuard` wraps every place with answer buttons (chat, Mission Control tile, terminal rows): another signature remounts the card and it takes no tap or number key for 700 ms.
- The signature also covers title, detail, command, question and rows. A resize that wraps the text elsewhere makes an answer stale.
- The card, the Mission Control tile, the push text and Herald say what is approved (`approval`). A command over 4000 characters is cut for the clients and marked; the signature covers all of it.
- While the box is on screen the card shows its real rows and is answered by label with `promptSignature`. Approve / Always Allow / Reject is only the guess from the transcript, shown when no box could be read; it is accepted only while the box on screen is for that very command. There is no "Approve all", and a plan is answered with the rows of its own box.
- `send_choice` always captures first and requires `expectSignature` to equal the signature of the box on screen; the injector looks once more right before the key. Otherwise the reply is `stale_prompt` with a message; the chat shows it and refetches the card.
- A client that sends no signature (an app from before this) is refused with "Update or reload the app, or answer in the terminal". Only the folder-trust prompt still takes an answer without one.
- Typed text is refused while any choice box is up (`prompt_waiting`), on every route: chat, image, feedback, remote send, queued messages, Herald. The highlighted row is "Yes", so Enter after a text would approve. `otherText` is accepted only by a real question. Text is also refused when the screen cannot be read. The terminal view (`send_terminal_text`) types text + Enter, so with a box up it takes only the number of a row, as that one key without Enter; or text while the plan's field or a question's free-text row is open; or nothing (Enter itself). The reason for a refusal is shown above the input and the text stays. Chat and terminal have a draft each. The row buttons over the terminal answer with `send_choice` and the signature of the prompt they were drawn for (digit + Enter would leave the Enter to the next prompt). The key buttons (arrows, Enter, Esc, Ctrl+C) send what they say.
- Stop refuses on a box that cannot be read, and the reply says so.
- Wording of an approval in a box that cannot be read: a card "Open terminal to answer", a pending prompt and a push, no buttons (`autoConfirm.openTerminal`, `source: 'approval'`; an unreadable question has `source: 'question'`).
- **A box that cannot be read is looked at again before it is shown or pushed** (`daemon/src/unreadable-recheck.ts`): 300 ms later, and once more only if it still changed. It only reads. One run per session; readable boxes do not wait. Meanwhile the clients keep what they knew, and `onScreenChoiceFor` already gives the unreadable box, so nothing is answered. A prompt that stayed unreadable is not looked at again until the screen shows something else.
- One log line per such prompt: `Unreadable prompt in "<session>": kind=approval reason=cut_kind pane=80x24 hidden=32 rows=4 retry=no` (`retry`: `no` = still unreadable, `fixed`, `gone`, `failed` = no second capture). The reason (`unreadableReason`) is a code from the parser that gave up. Never prompt text.
- `get_highlights` adds the plain text of the box on the visible screen: `questions[0].autoConfirm.visibleText` (at most 4000 characters, its end) and `topMayBeMissing`. To read only: no options, and it is not in the pending prompt, so pushes, the summary, Herald and auto-approval never get it. `visibleBoxText` leaves out the conversation above; in doubt it starts later.
- A question or review whose title is out of the capture (also with a typed answer in place of "Type something else") is an unreadable question, never a numbered menu.
- Sessions the app creates start at 80x60 (`SESSION_COLUMNS`, `SESSION_ROWS` in `constants.ts`, applied in `startTmuxSession`), so that long commands fit. A terminal that attaches resizes the window to its own size, and it stays that size after it detaches.
- A box usually reaches the transcript only after it is answered. Its appearance on the pane makes clients refetch and alerts once per episode (`pane-choice`); a wait already announced from the transcript is not announced again.
- Auto-approval is triggered by the box itself (`box-waiting`), since the call is not in the transcript while the box is up; the session's switch also answers a box that is already waiting. From the tool list it presses "Yes" only when the box alone names a listed tool: Bash, Edit, Write, NotebookEdit, Read, WebFetch, WebSearch, also when a sub-agent asks. **Never an MCP tool**: the title in its box is chosen by the server, so `delete_note` can call itself "Add Note". Never a shell command whose top is hidden. The session's switch approves any ordinary approval box, but no plan, question, trust prompt or auto-mode confirmation. Sandboxes (`COMPANION_SANDBOX=1`) never auto-approve.
- Text typed in the terminal view goes to a numbered menu of another program (a script, `gh`) when neither Claude nor Codex runs in that pane and the menu is none of their boxes.

The shapes come from real captures of 2.1.358 in `daemon/src/__tests__/fixtures/approval/` (60, 80 and 120 columns). `box-identity.test.ts` runs all of them from the pane to the key.

## A turn the user stopped

A rejected approval, "No" on a confirmation, or Escape ends the turn with a `user` entry that Claude Code writes itself: one text block, exactly "[Request interrupted by user]" or "[Request interrupted by user for tool use]", and no `origin`. `isInterruptEntry` (`parser.ts`) matches that entry, not a message that quotes it. The session is then idle at once, with no push and no "finished" item in Herald; a message queued meanwhile starts the next turn as usual. A tool result followed directly by the end of the turn also counts as idle.

## Tests

Fixtures from real sessions: `daemon/src/__tests__/fixtures/permission-mode/`. Hostile commands and the fuzz: `daemon/src/__tests__/auto-mode-hostile.test.ts`. The banner: `run-anyway.test.ts`. Stopped turns: `turn-ended.test.ts`. Which box is answered: `box-identity.test.ts`. Answers from the chat: `web/src/components/__tests__/ApprovalAnswer.test.tsx`. Live check of the switch: `bin/test-cc-contract --only permission-mode`; set `COMPANION_CC_CONTRACT_DIR`, or it writes its result to `~/.companion/cc-contract` (docs/cc-contract-tests.md, section 4). No live scenario covers the confirmation boxes.
