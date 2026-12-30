import type { ConversationHighlight } from '../types';

/** The latest plan has no answer yet, and nothing was said since. */
export function planWaiting(highlights: ConversationHighlight[]): boolean {
  for (let i = highlights.length - 1; i >= 0; i--) {
    const h = highlights[i];
    const plan = h.toolCalls?.filter((t) => t.name === 'ExitPlanMode').pop();
    if (plan) return plan.status === 'pending' || plan.status === 'running';
    if (h.type === 'user') return false;
  }
  return false;
}
