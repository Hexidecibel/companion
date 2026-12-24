/**
 * "Describe it" from the app's side: which server can make themes, and asking it.
 * The AI provider is the one Herald uses on that server (daemon/src/theme).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ThemeErrorCode, ThemeFailure, ThemeGenerateRequest, ThemeGenerateResponse, ThemeMakerStatus } from '../types/theme';
import { connectionManager } from './ConnectionManager';

/** A little more than the server's own limit, so that its answer comes first. */
const WAIT_MS = 36_000;
/** The same key as Herald's own choice of host (context/HeraldContext.tsx). */
const HERALD_HOST_KEY = 'herald_host_server_id';

export interface MakerServer {
  id: string;
  name: string;
  /** null: still asking. 'old': the server does not know themes yet. */
  status: ThemeMakerStatus | 'old' | null;
}

const isOld = (error?: string) => /unknown message type/i.test(error ?? '');

/** The connected servers and what they can do; asks again after a reconnect or `refresh`. */
export function useMakerServers(): { servers: MakerServer[]; refresh: () => void } {
  const [servers, setServers] = useState<MakerServer[]>([]);
  const known = useRef(new Map<string, MakerServer['status']>());
  const alive = useRef(true);

  const sync = useCallback(() => {
    const up = connectionManager.getSnapshots().filter((s) => s.state.status === 'connected');
    for (const id of [...known.current.keys()]) if (!up.some((s) => s.serverId === id)) known.current.delete(id);
    const show = () => { if (alive.current) setServers(up.filter((s) => known.current.has(s.serverId)).map((s) => ({ id: s.serverId, name: s.serverName, status: known.current.get(s.serverId) ?? null }))); };
    for (const { serverId } of up) {
      if (known.current.has(serverId)) continue;
      known.current.set(serverId, null);
      const conn = connectionManager.getConnection(serverId);
      void (async () => {
        let status: MakerServer['status'];
        try {
          const res = await conn!.sendRequest('theme_status', {});
          status = res.success && res.payload ? (res.payload as ThemeMakerStatus) : isOld(res.error) ? 'old' : { available: false, message: res.error };
        } catch {
          status = { available: false, code: 'failed', message: 'This server did not answer.' };
        }
        if (!known.current.has(serverId)) return; // gone meanwhile
        known.current.set(serverId, status);
        sync();
      })();
    }
    show();
  }, []);

  useEffect(() => {
    alive.current = true;
    sync();
    const off = connectionManager.onChange(sync);
    return () => { alive.current = false; off(); };
  }, [sync]);

  const refresh = useCallback(() => { known.current.clear(); sync(); }, [sync]);
  return { servers, refresh };
}

export const canMake = (s: MakerServer): boolean => typeof s.status === 'object' && !!s.status?.available;

/** The user's choice, else Herald's own server, else the first that can. */
export function pickServer(servers: readonly MakerServer[], chosen: string | null): MakerServer | null {
  const own = servers.find((s) => s.id === chosen);
  if (own) return own;
  let host: string | null = null;
  try {
    host = localStorage.getItem(HERALD_HOST_KEY);
  } catch { /* storage blocked */ }
  const able = servers.filter(canMake);
  return able.find((s) => s.id === host) ?? able[0] ?? servers.find((s) => s.id === host) ?? servers[0] ?? null;
}

export class MakerError extends Error {
  constructor(message: string, readonly code?: ThemeErrorCode) { super(message); }
}

/** The raw themes of the answer (check them with threeOf). Throws MakerError with a sentence for the user. */
export async function askForThemes(server: MakerServer, req: ThemeGenerateRequest): Promise<unknown[]> {
  let res;
  try {
    const conn = connectionManager.getConnection(server.id);
    if (!conn) throw new Error('gone');
    res = await conn.sendRequest('theme_generate', req, WAIT_MS);
  } catch (err) {
    throw new MakerError(/timeout/i.test(String(err)) ? `${server.name} did not answer in time.` : `The connection to ${server.name} was lost.`);
  }
  if (res.success) return (res.payload as ThemeGenerateResponse | undefined)?.themes ?? [];
  if (isOld(res.error)) throw new MakerError(oldText(server.name));
  const { code, retryAfterMs } = (res.payload ?? {}) as Partial<ThemeFailure>;
  const wait = retryAfterMs ? ` Next one in ${Math.max(1, Math.ceil(retryAfterMs / 60_000))} min.` : '';
  throw new MakerError(`${res.error || 'That did not work.'}${wait}`, code);
}

/** Stops the request on the server too, so that nothing more is spent on it. */
export function cancelThemes(serverId: string): void {
  connectionManager.getConnection(serverId)?.send({ type: 'theme_cancel', payload: {} }).catch(() => undefined);
}

export const oldText = (name: string): string => `Companion on ${name} is too old for this. Update it there first.`;
