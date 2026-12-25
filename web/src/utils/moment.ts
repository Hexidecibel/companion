/** Is this a moment to change what is on screen without being asked to? */

/** Everything that waits for an answer: approvals, questions, plans, trust, auto mode, Herald's actions, dialogs. A test holds it against the components. */
export const DECISIONS = '.prompt-guard, [data-decision], .plan-card .tool-status-pending, .herald-action, .modal-overlay';

export const decisionOpen = (): boolean => document.querySelector(DECISIONS) !== null;

const TOUCHES = ['pointerdown', 'touchstart', 'keydown', 'wheel', 'input'] as const;

/** Watches for the first touch, key or scroll from now on. Call `stop` when done. */
export function watchTouch(): { touched: () => boolean; stop: () => void } {
  let seen = false;
  const on = () => { seen = true; };
  for (const t of TOUCHES) window.addEventListener(t, on, { capture: true, passive: true });
  return {
    touched: () => seen,
    stop: () => { for (const t of TOUCHES) window.removeEventListener(t, on, { capture: true }); },
  };
}

/** Runs `act` once nothing waits for an answer and nobody has touched the app for `quiet` ms. Returns a function that calls it off. */
export function whenCalm(act: () => void, quiet: number): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let watch = watchTouch();
  const stop = () => { clearTimeout(timer); watch.stop(); };
  const look = () => {
    const calm = !watch.touched() && !decisionOpen();
    watch.stop();
    if (calm) return act();
    watch = watchTouch();
    timer = setTimeout(look, quiet);
  };
  timer = setTimeout(look, quiet);
  return stop;
}
