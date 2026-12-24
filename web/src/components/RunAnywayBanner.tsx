import type { RunAnywayNotice } from '../types';

/** Auto mode's "Run anyway?" in the terminal. No buttons: Companion never answers it. */
export function RunAnywayBanner({ notice }: { notice: RunAnywayNotice }) {
  return (
    <div className="run-anyway-banner" role="status" data-testid="run-anyway-banner">
      <div>Auto mode blocked this. Open the terminal to allow it.</div>
      <code>{notice.command}</code>
    </div>
  );
}
