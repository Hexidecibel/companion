import type { SetupStepId } from '../types/setup';

type EventMap = {
  'close-overlay': void;
  'open-add-server': void;
  'open-notification-settings': void;
  'open-new-project': void;
  'toggle-herald': void;
  /** Herald "show me": open this session (Dashboard navigates; MessageList focuses). */
  'herald-show-session': { serverId: string; sessionId: string; pending: boolean };
  /** Herald "show me the agents": open the all-sessions Agents page. */
  'herald-show-agents': void;
  'companion-in-app-notification': { title: string; body?: string; tag?: string };
  /** Open the Code Review drawer for a session (consumed via reviewNav). */
  'review-open': { serverId: string; sessionId: string };
  /** Open the setup wizard (Settings > Setup); no serverId = the first-run device flow. */
  /** step: open just this step, for a server that is already set up. */
  'open-setup': { serverId?: string; step?: SetupStepId };
  /** Themes: the gallery, or straight into flipping through themes on the whole app, or into making one. */
  'open-themes': { shuffle?: boolean; make?: boolean };
  /** Show the dashboard (a theme is tried on the real app, not on Settings). */
  'go-dashboard': void;
};

type Handler<T> = T extends void ? () => void : (data: T) => void;

const listeners = new Map<string, Set<Function>>();

export const eventBus = {
  emit<K extends keyof EventMap>(
    event: K,
    ...args: EventMap[K] extends void ? [] : [EventMap[K]]
  ): void {
    const set = listeners.get(event);
    if (!set) return;
    const data = args[0];
    for (const fn of set) {
      (fn as Function)(data);
    }
  },

  on<K extends keyof EventMap>(
    event: K,
    handler: Handler<EventMap[K]>,
  ): () => void {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set!.delete(handler);
      if (set!.size === 0) listeners.delete(event);
    };
  },

  off<K extends keyof EventMap>(
    event: K,
    handler: Handler<EventMap[K]>,
  ): void {
    const set = listeners.get(event);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) listeners.delete(event);
  },
};
