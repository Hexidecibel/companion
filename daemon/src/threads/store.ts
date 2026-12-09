/**
 * Persisted thread facts: parent / child links, titles, project membership,
 * pending creations and project labels, keyed by tmux session name.
 * File: <configDir>/session-threads.json (~/.companion; a sandbox has its own
 * HOME). With COMPANION_SANDBOX=1 and HOME pointing at the real home the
 * store never writes (memory only), so a sandbox can never touch production state.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { atomicWriteFileSync } from '../utils';
import { isSandbox } from '../sandbox';

export type ThreadRecordState = 'spawning' | 'started' | 'ready' | 'failed';

export interface ThreadRecord {
  sessionName: string;
  /** Parent tmux session name. */
  parentSession?: string;
  title?: string;
  /** Main repo root (project source folder). */
  projectRoot?: string;
  cwd: string;
  agent: string;
  profileId?: string;
  createdAt: number;
  state: ThreadRecordState;
  /** Codex thread (rollout) id once known. */
  threadId?: string;
  /** Dedupe key of the create_thread request that made it. */
  createKey?: string;
  error?: string;
  /** Last time the tmux session was seen alive (archived detection). */
  lastSeenAt?: number;
  model?: string;
}

interface StoreFile {
  version: 1;
  threads: Record<string, ThreadRecord>;
  projectLabels: Record<string, string>;
}

const MAX_RECORDS = 500;

export class ThreadStore {
  private filePath: string;
  private data: StoreFile = { version: 1, threads: {}, projectLabels: {} };
  readonly persistent: boolean;

  constructor(configDir: string, opts: { persistent?: boolean; env?: NodeJS.ProcessEnv } = {}) {
    this.filePath = path.join(configDir, 'session-threads.json');
    this.persistent = opts.persistent ?? defaultPersistent(configDir, opts.env);
    this.load();
  }

  private load(): void {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<StoreFile>;
      this.data = {
        version: 1,
        threads: parsed.threads && typeof parsed.threads === 'object' ? parsed.threads : {},
        projectLabels:
          parsed.projectLabels && typeof parsed.projectLabels === 'object'
            ? parsed.projectLabels
            : {},
      };
    } catch {
      /* no file yet */
    }
  }

  private save(): void {
    if (!this.persistent) return;
    this.prune();
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      atomicWriteFileSync(this.filePath, JSON.stringify(this.data, null, 2));
    } catch (err) {
      console.log(`[threads] failed to save ${this.filePath}: ${String(err)}`);
    }
  }

  /** Oldest records beyond MAX_RECORDS go first (failed / archived first). */
  private prune(): void {
    const all = Object.values(this.data.threads);
    if (all.length <= MAX_RECORDS) return;
    all.sort((a, b) => (a.lastSeenAt ?? a.createdAt) - (b.lastSeenAt ?? b.createdAt));
    for (const r of all.slice(0, all.length - MAX_RECORDS)) delete this.data.threads[r.sessionName];
  }

  get(sessionName: string): ThreadRecord | undefined {
    return this.data.threads[sessionName];
  }

  all(): ThreadRecord[] {
    return Object.values(this.data.threads);
  }

  put(record: ThreadRecord): void {
    this.data.threads[record.sessionName] = record;
    this.save();
  }

  update(sessionName: string, patch: Partial<ThreadRecord>): ThreadRecord | undefined {
    const cur = this.data.threads[sessionName];
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.data.threads[sessionName] = next;
    this.save();
    return next;
  }

  /** Update without an immediate write (bulk lastSeenAt bumps); call flush(). */
  touch(sessionName: string, patch: Partial<ThreadRecord>): void {
    const cur = this.data.threads[sessionName];
    if (cur) this.data.threads[sessionName] = { ...cur, ...patch };
  }

  flush(): void {
    this.save();
  }

  delete(sessionName: string): void {
    if (this.data.threads[sessionName]) {
      delete this.data.threads[sessionName];
      this.save();
    }
  }

  projectLabel(root: string): string | undefined {
    return this.data.projectLabels[root];
  }

  setProjectLabel(root: string, label: string): void {
    if (label) this.data.projectLabels[root] = label;
    else delete this.data.projectLabels[root];
    this.save();
  }
}

function defaultPersistent(configDir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!isSandbox(env)) return true;
  // A sandbox must have its own HOME; if its config dir sits in the real
  // user's home, keep everything in memory.
  let realHome = '';
  try {
    realHome = os.userInfo().homedir;
  } catch {
    return false;
  }
  const real = path.resolve(realHome, '.companion');
  return path.resolve(configDir) !== real;
}
