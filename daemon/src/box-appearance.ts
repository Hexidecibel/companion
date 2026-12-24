/**
 * Which box is on screen, not only what it says.
 *
 * Two boxes can look the same: tall ones with the same visible end, or the same
 * command twice. So every box gets an id of its own when it appears. The id is part
 * of its signature (choiceSignature), which every answer has to bring back.
 *
 * A box that looks like the last one is a new one when
 *  - the screen was seen without it in between, or its "2 of 3" counter moved on;
 *  - the transcript says that the last one was answered: a tool that this box may
 *    ask for started ("call-started") or got its result after the box appeared.
 *    Claude Code 2.1.358 writes "call-started" before it draws the next box, a "No"
 *    or an answered question within ~150 ms;
 *  - a key was sent for it and nobody can tell what it did (renew).
 *
 * Doubt makes a new id: then an old card is refused, and the user taps the new one.
 * The ids start with a random word per process, so none survives a daemon restart.
 */
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { TerminalChoicePrompt } from './types';
import { mayBeFor } from './agents/claude/box-tools';
import { choiceSignature } from './pending-prompt';

/** A call that got going or ended: the box that asked for it was answered. */
interface Answered {
  id: string;
  at: number;
  name: string;
  input: Record<string, unknown>;
}

/** Bytes read from the end of a transcript not read before. */
const TAIL_BYTES = 1024 * 1024;
const MAX_ANSWERS = 300;
const MAX_LOOKS = 30;
const MAX_IDS = 5000;
/** Nobody waits for the outcome of a raw key: after this the box counts as still open. */
const RAW_KEY_SETTLE_MS = 2500;

/** Follows a session's transcripts (its own and its sub-agents') for answered calls. */
class AnswerLog {
  answers: Answered[] = [];
  private offsets = new Map<string, number>();
  private calls = new Map<string, { name: string; input: Record<string, unknown> }>();
  private known = new Set<string>();

  /** `since`: a sub-agent's file not read before is read only when written after that. */
  read(transcript: string, since: number): void {
    for (const file of [transcript, ...agentFiles(transcript)]) {
      try {
        const st = fs.statSync(file);
        const from = this.offsets.get(file) ?? Math.max(0, st.size - TAIL_BYTES);
        if (st.size === from) continue;
        if (file !== transcript && !this.offsets.has(file) && st.mtimeMs < since) continue;
        this.offsets.set(file, this.readFrom(file, st.size < from ? 0 : from, st.size));
      } catch {
        // gone or not readable: no news
      }
    }
    if (this.answers.length > MAX_ANSWERS) this.answers = this.answers.slice(-MAX_ANSWERS);
    for (const m of [this.known, this.calls])
      for (const k of m.keys()) if (m.size > MAX_IDS) m.delete(k);
  }

  /** Reads whole lines only; returns where the next read starts. */
  private readFrom(file: string, from: number, to: number): number {
    const buf = Buffer.alloc(Math.min(to - from, 8 * TAIL_BYTES));
    const fd = fs.openSync(file, 'r');
    let n: number;
    try {
      n = fs.readSync(fd, buf, 0, buf.length, to - buf.length);
    } finally {
      fs.closeSync(fd);
    }
    const end = buf.lastIndexOf(10, n - 1) + 1;
    if (end === 0) return from;
    for (const line of buf.toString('utf8', 0, end).split('\n')) this.take(line);
    return to - buf.length + end;
  }

  private take(line: string): void {
    if (!/"(?:call-started|tool_use|tool_result)"/.test(line)) return;
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      return;
    }
    const at = Date.parse(e.timestamp);
    if (e.type === 'call-started') {
      this.add({ id: e.toolUseId, at, name: String(e.name ?? ''), input: e.input ?? {} });
      return;
    }
    if (!Array.isArray(e.message?.content)) return;
    for (const b of e.message.content) {
      if (b?.type === 'tool_use') this.calls.set(b.id, { name: b.name, input: b.input ?? {} });
      if (b?.type !== 'tool_result') continue;
      const call = this.calls.get(b.tool_use_id) ?? { name: '', input: {} };
      this.calls.delete(b.tool_use_id);
      this.add({ id: b.tool_use_id, at, ...call });
    }
  }

  private add(a: Answered): void {
    if (typeof a.id !== 'string' || !Number.isFinite(a.at) || this.known.has(a.id)) return;
    this.known.add(a.id);
    this.answers.push(a);
  }

  has(toolUseId: string): boolean {
    return this.known.has(toolUseId);
  }
}

function agentFiles(transcript: string): string[] {
  const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
  try {
    return fs
      .readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

/** One look a box had, and how often another box with that look came. */
interface Look {
  since: number;
  round: number;
  pressed: boolean;
  repeat: boolean;
}

interface Up {
  look: string;
  position?: number;
  id: string;
  episode: string;
  /** Its answer came after this. */
  since: number;
  repeat: boolean;
  /** A key was sent for it: this id is spent. */
  pressed?: { at: number; checked: boolean };
}

interface Session {
  up: Up | null;
  /** Start of the latest capture taken in. */
  seenAt: number;
  looks: Map<string, Look>;
  /** Look of the box before this one. */
  before: string | null;
  log: AnswerLog;
  captures: { text: string; at: number }[];
}

/** What it says, whatever its rows look like: a text field opened in it changes them. */
const lookOf = (c: TerminalChoicePrompt) =>
  c.identity ?? choiceSignature({ ...c, appearance: undefined });

export class BoxAppearances {
  private readonly boot = randomBytes(4).toString('hex');
  private n = 0;
  private sessions = new Map<string, Session>();
  /** Path of the session's transcript, null when not known. */
  transcriptOf: (session: string) => string | null = () => null;

  constructor(private now: () => number = Date.now) {}

  private session(name: string): Session {
    let s = this.sessions.get(name);
    if (!s) {
      s = {
        up: null,
        seenAt: 0,
        looks: new Map(),
        before: null,
        log: new AnswerLog(),
        captures: [],
      };
      this.sessions.set(name, s);
    }
    return s;
  }

  /** A capture was taken; `at`: when it started, so nothing on it is newer. */
  captured(name: string, text: string, at: number): void {
    const s = this.session(name);
    s.captures.push({ text, at });
    if (s.captures.length > 8) s.captures.shift();
  }

  /**
   * The box on a capture (null: none), with the id of this appearance. The same
   * capture may come by more than once.
   */
  observe(
    name: string,
    box: TerminalChoicePrompt | null,
    capture?: string
  ): TerminalChoicePrompt | null {
    if (box?.kind === 'trust') return box;
    const s = this.session(name);
    const at = [...s.captures].reverse().find((c) => c.text === capture)?.at ?? this.now();
    if (at < s.seenAt) return box && this.stamp(box, s.up?.look === lookOf(box) ? s.up : null);
    s.seenAt = at;
    if (!box) {
      if (s.up) s.before = s.up.look;
      s.up = null;
      return null;
    }
    const look = lookOf(box);
    const transcript = this.transcriptOf(name);
    if (transcript) s.log.read(transcript, s.up?.since ?? at);

    const up = s.up;
    if (up && up.look === look) {
      const proof = this.answersTo(s, box, up.since);
      // Its counter tells it from the next one in the queue: a single answer is then
      // the one before it, whose command took a while.
      const counted = box.position !== undefined && box.position === up.position;
      if ((box.position ?? 1) !== (up.position ?? 1) || proof.length > (counted ? 1 : 0)) {
        const last = proof[proof.length - 1]?.at ?? at;
        this.appear(s, box, look, Math.min(last, at), true);
      } else {
        up.position = box.position;
        if (up.pressed && !up.pressed.checked && at - up.pressed.at > RAW_KEY_SETTLE_MS)
          this.renew(name);
      }
      return this.stamp(box, s.up);
    }
    // Another look, or none before. The same as earlier without a sign of an answer
    // is the same request drawn again (an overlay, a resize): a new id, no news.
    const old = s.looks.get(look);
    const news = !old || old.pressed || !transcript || this.answersTo(s, box, old.since).length > 0;
    if (up) s.before = up.look;
    this.appear(s, box, look, at, news);
    return this.stamp(box, s.up);
  }

  private answersTo(s: Session, box: TerminalChoicePrompt, since: number): Answered[] {
    return s.log.answers.filter((a) => a.at > since && mayBeFor(box, a.name, a.input));
  }

  private appear(
    s: Session,
    box: TerminalChoicePrompt,
    look: string,
    since: number,
    news: boolean
  ): void {
    const old = s.looks.get(look);
    const round = (old?.round ?? 0) + (news && old ? 1 : 0);
    const previous = s.up?.look ?? s.before;
    // Drawn again: as new as it was.
    const repeat = news ? previous === look : !!old?.repeat;
    s.looks.delete(look);
    s.looks.set(look, { since, round, pressed: false, repeat });
    if (s.looks.size > MAX_LOOKS) s.looks.delete(s.looks.keys().next().value!);
    s.up = {
      look,
      position: box.position,
      id: this.nextId(),
      episode: `${look}#${round}`,
      since,
      repeat,
    };
    s.before = null;
  }

  private nextId(): string {
    return `${this.boot}.${++this.n}`;
  }

  private stamp(box: TerminalChoicePrompt, up: Up | null): TerminalChoicePrompt {
    return {
      ...box,
      appearance: up
        ? { id: up.id, episode: up.episode, ...(up.repeat ? { repeat: true } : {}) }
        : // An older look at a screen that has changed since: matches nothing.
          { id: this.nextId(), episode: `${lookOf(box)}#old` },
    };
  }

  /** The box now up got a key for its present id: no other answer may use it. */
  isSpent(name: string): boolean {
    return !!this.sessions.get(name)?.up?.pressed;
  }

  /**
   * A key that may answer the box is about to be sent. `checked`: the sender watches
   * what it does, and calls `renew` when that cannot be told.
   */
  pressed(name: string, checked: boolean): void {
    const s = this.sessions.get(name);
    if (!s?.up) return;
    s.up.pressed = { at: this.now(), checked };
    const look = s.looks.get(s.up.look);
    if (look) look.pressed = true;
  }

  /** Another box is up that looks like this one. */
  isReplaced(name: string, box: TerminalChoicePrompt): boolean {
    const up = this.sessions.get(name)?.up;
    return !!up && up.look === lookOf(box) && up.id !== box.appearance?.id;
  }

  /** A key was sent and the screen looks the same: a new id, so it can be tried again. */
  renew(name: string): void {
    const s = this.sessions.get(name);
    if (!s?.up?.pressed) return;
    s.up = { ...s.up, id: this.nextId(), pressed: undefined };
    const look = s.looks.get(s.up.look);
    if (look) look.pressed = false;
  }

  /** This call has started or ended: no box asks for it any more. */
  isAnswered(name: string, toolUseId: string): boolean {
    const s = this.session(name);
    const transcript = this.transcriptOf(name);
    if (transcript) s.log.read(transcript, Infinity);
    return s.log.has(toolUseId);
  }

  forget(name: string): void {
    this.sessions.delete(name);
  }
}
