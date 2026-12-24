/**
 * Around the buttons that answer a prompt in the terminal. When another prompt takes
 * the place of the one shown, the new card starts from scratch, says so if it looks
 * the same, and takes no answer for a moment: a tap meant for the one before must not
 * land on it. `slot`: the place on screen, whatever component draws the prompt in it.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export const NEW_REQUEST_TEXT = 'New request: it looks like the one before, but it is another one.';

export const SWAP_BLOCK_MS = 700;
/** A card that left longer ago than this is not what the finger was going for. */
const RECENT_MS = 3000;

const slots = new Map<string, { signature: string; shown: number; at: number }>();
/** Tests: no prompt was up before. */
export const forgetShownPrompts = () => slots.clear();
const Blocked = createContext(false);

/** True while the prompt around it takes no answer yet (for keyboard shortcuts). */
export const usePromptBlocked = () => useContext(Blocked);

interface Props {
  slot: string;
  /** Which prompt it is; undefined: an older daemon, nothing to tell them apart by. */
  signature: string | undefined;
  /** Looks like the request right before it. */
  isNew?: boolean;
  children: ReactNode;
}

export function PromptGuard({ slot, signature, isNew, children }: Props) {
  const current = useRef<{ signature?: string; until: number }>({ until: 0 });
  const [, redraw] = useState(0);
  if (signature !== current.current.signature) {
    const last = slots.get(slot);
    const swapped =
      !!last && !!signature && last.signature !== signature &&
      (last.shown > 0 || Date.now() - last.at < RECENT_MS);
    current.current = { signature, until: swapped ? Date.now() + SWAP_BLOCK_MS : 0 };
  }

  useEffect(() => {
    if (!signature) return;
    const last = slots.get(slot);
    slots.set(slot, { signature, shown: (last?.shown ?? 0) + 1, at: Date.now() });
    return () => {
      const s = slots.get(slot);
      if (s) slots.set(slot, { ...s, shown: Math.max(0, s.shown - 1), at: Date.now() });
    };
  }, [slot, signature]);

  const { until } = current.current;
  useEffect(() => {
    if (until <= Date.now()) return;
    const t = setTimeout(() => redraw((n) => n + 1), until - Date.now() + 1);
    return () => clearTimeout(t);
  }, [until]);

  const blocked = Date.now() < until;
  return (
    <Blocked.Provider value={blocked}>
      <div
        key={signature}
        className={`prompt-guard${blocked ? ' prompt-guard--blocked' : ''}`}
        data-testid="prompt-guard"
        aria-busy={blocked || undefined}
        onClickCapture={(e) => {
          if (Date.now() < current.current.until) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        {isNew && (
          <div className="prompt-guard-new" role="status">
            {NEW_REQUEST_TEXT}
          </div>
        )}
        {children}
      </div>
    </Blocked.Provider>
  );
}
