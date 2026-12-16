import { SESSION_MRU_KEY } from './storageKeys';
import { syncToStore } from './persistentStorage';
import { parseMru, type MruEntry } from '../utils/sessionMru';

export function loadSessionMru(): MruEntry[] {
  try {
    return parseMru(localStorage.getItem(SESSION_MRU_KEY));
  } catch {
    return [];
  }
}

export function saveSessionMru(list: MruEntry[]): void {
  try {
    const json = JSON.stringify(list);
    localStorage.setItem(SESSION_MRU_KEY, json);
    syncToStore(SESSION_MRU_KEY, json);
  } catch {
    // ignore (quota / private mode)
  }
}
