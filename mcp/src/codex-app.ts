#!/usr/bin/env node
/**
 * companion-codex-app MCP server: the Codex desktop app's thread tools
 * (list_projects, list_threads, create_thread, set_thread_title, send_message_to_thread) for Codex
 * CLI sessions that Companion runs. Register it in a Codex profile's
 * config.toml; see docs/codex-app-compat.md.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { loadConfig } from './config';
import { DaemonClient } from './daemon-client';
import { McpRemoteError } from './errors';
import { getOrCreateOrigin } from './origin';
import { resolveLocalDaemon } from './codex-app/local-config';
import { CODEX_APP_TOOLS, callCodexAppTool, callerThreadId, type CallerHint } from './codex-app/tools';

function callerHint(meta: unknown): CallerHint {
  return {
    pid: process.pid,
    threadId: callerThreadId(meta, process.env),
    ...(process.env.TMUX_PANE ? { tmuxPane: process.env.TMUX_PANE } : {}),
    ...(process.env.COMPANION_THREAD_SESSION ? { sessionName: process.env.COMPANION_THREAD_SESSION } : {}),
    cwd: process.cwd(),
  };
}

async function main(): Promise<void> {
  const daemon = resolveLocalDaemon(process.env, undefined, () => loadConfig().servers);
  const client = new DaemonClient(daemon, getOrCreateOrigin());

  const server = new Server(
    { name: 'companion-codex-app', version: '0.1.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [...CODEX_APP_TOOLS] }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    try {
      if (req.params.name === 'send_message_to_thread') {
        await client.ensureConnected();
        client.requireCapability('dispatch');
      }
      return await callCodexAppTool(req.params.name, req.params.arguments, {
        request: (type, payload, timeoutMs) =>
          client.sendRequest<{ success?: boolean; error?: string; payload?: unknown }>(type, payload, timeoutMs),
        caller: callerHint(req.params._meta),
      });
    } catch (err) {
      const code = err instanceof McpRemoteError ? err.code : 'internal_error';
      const message = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: 'text', text: JSON.stringify({ error: code, detail: message }, null, 2) }],
        isError: true,
      };
    }
  });

  await server.connect(new StdioServerTransport());
  process.stderr.write(`[companion-codex-app] serving on stdio (daemon ${daemon.host}:${daemon.port})\n`);
}

main().catch((err) => {
  process.stderr.write(`[companion-codex-app] fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
