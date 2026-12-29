/**
 * A prompt that cannot be read is looked at again before anybody hears of it: the
 * capture may have caught Claude Code in the middle of drawing. This only reads the
 * screen, it never sends a key.
 *
 *  - Readable prompts pass at once.
 *  - One run per session at a time; whoever sees the box meanwhile waits for that run.
 *  - A run looks again after RECHECK_DELAY_MS, and once more only when the box still
 *    changed. Then the prompt counts as unreadable and is passed on, until the screen
 *    shows something else. Captures have the injector's timeout.
 *  - One log line per prompt, with codes and numbers only.
 */
import { unreadableFacts, type UnreadableFacts } from './agents/claude/unreadable-box';
import { unreadableSource } from './pending-prompt';
import type { TerminalChoicePrompt } from './types';

export const RECHECK_DELAY_MS = 300;
export const RECHECK_MAX = 2;
/** Log lines per session until its screen shows no prompt. */
const MAX_LOGGED = 10;

export interface UnreadableRecheckDeps {
  /** The same capture every reader of boxes takes; null when it fails. */
  capture(session: string): Promise<string | null>;
  detect(session: string, pane: string): TerminalChoicePrompt | null;
  /** Pane size for the log; null when not known. */
  size(session: string): Promise<{ width: number; height: number } | null>;
  /** Feed the last capture to the watcher's caches (calls `hold` again). */
  note(session: string, pane: string): void;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

interface Entry {
  /** The box while it is looked at again. */
  held: TerminalChoicePrompt | null;
  run: Promise<string> | null;
  /** Key of the prompt that stayed unreadable. */
  settled: string | null;
  logged: Set<string>;
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });

export class UnreadableRecheck {
  private entries = new Map<string, Entry>();

  constructor(private deps: UnreadableRecheckDeps) {}

  /** What a capture shows. True: say nothing about it yet, it is being looked at again. */
  hold(session: string, box: TerminalChoicePrompt | null, pane: string): boolean {
    let e = this.entries.get(session);
    if (!box || !unreadableSource(box)) {
      if (e) {
        e.held = null;
        e.settled = null;
        if (!box) e.logged.clear();
      }
      return false;
    }
    if (!e) {
      e = { held: null, run: null, settled: null, logged: new Set() };
      this.entries.set(session, e);
    }
    const facts = unreadableFacts(box, pane);
    if (facts.key === e.settled) return false;
    e.held = box;
    if (!e.run) e.run = this.run(session, e, facts, pane);
    return true;
  }

  /** The box being looked at again, or null. */
  held(session: string): TerminalChoicePrompt | null {
    return this.entries.get(session)?.held ?? null;
  }

  /** Waits for a running second look. Its last capture, or null when none runs. */
  async settledPane(session: string): Promise<string | null> {
    return (await this.entries.get(session)?.run) ?? null;
  }

  forget(session: string): void {
    this.entries.delete(session);
  }

  /** Sessions with an entry (to forget the ones that are gone). */
  sessions(): string[] {
    return [...this.entries.keys()];
  }

  clear(): void {
    this.entries.clear();
  }

  private async run(
    session: string,
    e: Entry,
    first: UnreadableFacts,
    firstPane: string
  ): Promise<string> {
    let facts = first;
    let pane = firstPane;
    let retry: 'no' | 'fixed' | 'gone' | 'failed' = 'failed';
    try {
      for (let i = 0; i < RECHECK_MAX; i++) {
        await (this.deps.sleep ?? wait)(RECHECK_DELAY_MS);
        const next = await this.deps.capture(session);
        if (!next) continue;
        pane = next;
        const box = this.deps.detect(session, next);
        if (!box || !unreadableSource(box)) {
          retry = box ? 'fixed' : 'gone';
          break;
        }
        const before = facts.key;
        facts = unreadableFacts(box, next);
        retry = 'no';
        if (facts.key === before) break;
      }
    } catch {
      // Not looked at again: it stays what it was.
    }
    const current = this.entries.get(session) === e;
    e.held = null;
    e.settled = retry === 'no' || retry === 'failed' ? facts.key : null;
    e.run = null;
    if (!current) return pane;
    try {
      this.deps.note(session, pane);
    } finally {
      void this.report(session, e, facts, retry);
    }
    return pane;
  }

  private async report(
    session: string,
    e: Entry,
    facts: UnreadableFacts,
    retry: string
  ): Promise<void> {
    const id = `${facts.key}|${retry}`;
    if (e.logged.has(id) || e.logged.size >= MAX_LOGGED) return;
    // A screen without a prompt has just cleared the list: nothing left to repeat.
    if (retry !== 'gone') e.logged.add(id);
    const size = await this.deps.size(session).catch(() => null);
    (this.deps.log ?? console.log)(
      `Unreadable prompt in "${session}": kind=${facts.kind} reason=${facts.reason}` +
        ` pane=${size ? `${size.width}x${size.height}` : '?'} hidden=${facts.hiddenLines}` +
        ` rows=${facts.rows} retry=${retry}`
    );
  }
}
