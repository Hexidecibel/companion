import { expect, it } from 'vitest';
import type { ConversationHighlight } from '../../types';
import { planWaiting } from '../planWaiting';

const plan = (status: 'pending' | 'completed'): ConversationHighlight => ({ id: `p-${status}`, type: 'assistant', content: '', timestamp: 1, toolCalls: [{ id: 't', name: 'ExitPlanMode', input: {}, status }] });
const said = (type: 'user' | 'assistant'): ConversationHighlight => ({ id: type, type, content: 'x', timestamp: 2 });

it('waits only while the latest plan is unanswered and nothing was said since', () => {
  expect(planWaiting([])).toBe(false);
  expect(planWaiting([plan('pending')])).toBe(true);
  expect(planWaiting([plan('pending'), said('assistant')])).toBe(true);
  expect(planWaiting([plan('pending'), said('user')])).toBe(false);
  expect(planWaiting([plan('pending'), plan('completed')])).toBe(false);
});
