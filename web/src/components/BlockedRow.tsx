/** A tool call auto mode refused (ToolCall.blocked). Shown also when tool cards are hidden. */
import type { ToolCall } from '../types';

/** What was refused, on one line: the command, file, address or pattern. */
export function blockedAction(tool: ToolCall): string {
  const { command, file_path, notebook_path, url, query, pattern, description } = tool.input ?? {};
  const what = [command, file_path, notebook_path, url, query, pattern, description].find(
    (v): v is string => typeof v === 'string' && !!v.trim()
  );
  return what ? `${tool.name}: ${what.replace(/\s+/g, ' ').trim()}` : tool.name;
}

export function BlockedRow({ tool }: { tool: ToolCall }) {
  return (
    <div className="blocked-row" data-testid="blocked-row">
      <div className="blocked-row-title">Blocked by auto mode</div>
      <code className="blocked-row-action">{blockedAction(tool)}</code>
      <div className="blocked-row-reason">
        {tool.blocked?.reason ? `Reason: ${tool.blocked.reason}` : 'No reason was given.'}
      </div>
      <div className="blocked-row-hint">To allow a retry, use /permissions in the terminal.</div>
    </div>
  );
}
