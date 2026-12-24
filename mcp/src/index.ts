#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import { loadConfig } from './config';
import { DaemonPool } from './daemon-client';
import { McpRemoteError } from './errors';
import { getOrCreateOrigin } from './origin';
import { remoteListServers } from './tools/remote_list_servers';
import { remoteRead } from './tools/remote_read';
import { remoteGetConversation } from './tools/remote_get_conversation';
import { remoteListSessions } from './tools/remote_list_sessions';
import { remoteDispatch } from './tools/remote_dispatch';
import { remoteSendInput } from './tools/remote_send_input';
import { remoteCancel } from './tools/remote_cancel';
import { remoteExec } from './tools/remote_exec';
import { remoteWrite } from './tools/remote_write';
import { remoteSubagentStatus } from './tools/remote_subagent_status';

const config = loadConfig();
const origin = getOrCreateOrigin();
const pool = new DaemonPool(config.servers, origin);

const server = new Server(
  { name: 'companion-remote', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

const TOOLS = [
  {
    name: 'remote_list_servers',
    description:
      'List Companion daemons configured in ~/.companion/mcp-servers.json, ' +
      'including current connection state and cached capabilities.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'remote_read',
    description: 'Read a file on a remote Companion daemon (proxies read_file).',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string', description: 'Server name from mcp-servers.json' },
        path: { type: 'string', description: 'Absolute path or ~-prefixed path on the remote' },
      },
      required: ['server', 'path'],
      additionalProperties: false,
    },
  },
  {
    name: 'remote_get_conversation',
    description:
      'Fetch a conversation from a remote daemon. Mode "highlights" (default) returns ' +
      'the curated view; "full" returns every raw message.',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string' },
        sessionId: { type: 'string' },
        mode: { type: 'string', enum: ['highlights', 'full'] },
      },
      required: ['server', 'sessionId'],
      additionalProperties: false,
    },
  },
  {
    name: 'remote_list_sessions',
    description:
      "List a remote daemon's live watched sessions; optionally resolve cwd→sessionId " +
      '(newest wins, resolved:null if none) — cross-machine equivalent of bin/companion-sessions.',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string', description: 'Server name from mcp-servers.json' },
        cwd: {
          type: 'string',
          description:
            'Optional absolute project path; when given, resolved = newest matching sessionId (or null).',
        },
      },
      required: ['server'],
      additionalProperties: false,
    },
  },
  {
    name: 'remote_subagent_status',
    description:
      "Where a remote daemon's dispatched subagents are at (read-only, from its subagent tracker): " +
      'a deterministic rollup ("3 of 5 done, 2 running. Bob is running tests ...") plus per session ' +
      'and per agent status, current activity, elapsed / idle time, checklist step, tests, files touched ' +
      'and stuck headline. No transcript text. Omit session for every session with running or recently ' +
      'finished agents.',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string', description: 'Server name from mcp-servers.json' },
        session: {
          type: 'string',
          description:
            'Optional tmux session name (as in remote_list_sessions) or conversation id; only its agents.',
        },
      },
      required: ['server'],
      additionalProperties: false,
    },
  },
  {
    name: 'remote_dispatch',
    description:
      'Spawn a new Claude (or, with agent "codex", Codex CLI) session on a remote Companion daemon inside tmux. Requires the ' +
      'daemon to have the "dispatch" capability enabled. Returns the tmux session name, ' +
      'creation timestamp, resolved JSONL sessionId, and the absolute path of the claude ' +
      'binary used. A null sessionId is now rare; if it happens, re-resolve via ' +
      'remote_list_sessions({server, cwd}).',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string', description: 'Server name from mcp-servers.json' },
        prompt: { type: 'string', description: 'Initial prompt for the spawned session' },
        cwd: { type: 'string', description: 'Absolute working directory on the remote host' },
        sessionName: {
          type: 'string',
          description: 'Optional tmux session name; daemon picks one if omitted',
        },
        oneShot: {
          type: 'boolean',
          description:
            'If true, runs claude in headless/print mode with the prompt as a CLI argument; ' +
            'the tmux session auto-terminates after the response completes. No REPL injection ' +
            'occurs. sessionId may be null if the tmux session exits before the watcher ' +
            'observes the JSONL file. Default: false (interactive REPL).',
        },
        resolveTimeoutMs: {
          type: 'number',
          description:
            'Optional max time (ms) the daemon waits to resolve the JSONL sessionId before ' +
            'returning. Clamped server-side to ≤60000. Larger values make a non-null sessionId ' +
            'far more likely.',
        },
        agent: {
          type: 'string',
          enum: ['claude', 'codex'],
          description:
            'Optional coding agent: "claude" (default) or "codex" (OpenAI Codex CLI; oneShot ' +
            'runs `codex exec`).',
        },
        profileId: {
          type: 'string',
          description:
            'Optional account profile id on the remote daemon (its agent wins; an explicit ' +
            'agent that disagrees is refused).',
        },
        permissionMode: {
          type: 'string',
          enum: ['default', 'bypassPermissions', 'auto', 'acceptEdits', 'plan', 'manual'],
          description:
            'Permission mode the session starts in. "bypassPermissions": no approval prompts. ' +
            'Claude only: "auto" (a classifier blocks risky actions), "acceptEdits", "plan", ' +
            '"manual" (asks first). "default" or omitted: no launch flag, the agent\'s own setting. ' +
            'Older daemons may not honour the Claude-only modes (they start the session in its ' +
            'default mode without an error), and honour "bypassPermissions" only for interactive ' +
            'Codex / profile dispatch.',
        },
      },
      required: ['server', 'prompt', 'cwd'],
      additionalProperties: false,
    },
  },
  {
    name: 'remote_send_input',
    description:
      'Send input text to a dispatched session on a remote daemon (proxies send_input). ' +
      'Requires the "dispatch" capability.',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string' },
        sessionId: { type: 'string', description: 'JSONL session uuid' },
        input: { type: 'string' },
      },
      required: ['server', 'sessionId', 'input'],
      additionalProperties: false,
    },
  },
  {
    name: 'remote_cancel',
    description:
      'Cancel the current input/run on a dispatched session on a remote daemon ' +
      '(proxies cancel_input). Requires the "dispatch" capability.',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string' },
        sessionId: { type: 'string' },
      },
      required: ['server', 'sessionId'],
      additionalProperties: false,
    },
  },
  {
    name: 'remote_exec',
    description:
      'Execute a shell command on a remote Companion daemon (proxies exec_command). ' +
      'Runs under /bin/sh -c on the target. Requires the "exec" capability. ' +
      'cwd must fall under the daemon\'s allowedPaths. timeout is in ms (default 30000, ' +
      'capped at 300000). stdout/stderr are truncated to 1 MiB each.',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string', description: 'Server name from mcp-servers.json' },
        command: { type: 'string', description: 'Shell command to execute' },
        cwd: { type: 'string', description: 'Optional absolute working directory' },
        timeout: {
          type: 'number',
          description: 'Optional timeout in ms (default 30000, max 300000)',
        },
      },
      required: ['server', 'command'],
      additionalProperties: false,
    },
  },
  {
    name: 'remote_write',
    description:
      'Write a file on a remote Companion daemon (proxies write_file). The path must be ' +
      'absolute and fall under one of the daemon\'s configured write roots. Requires the ' +
      '"write" capability.',
    inputSchema: {
      type: 'object',
      properties: {
        server: { type: 'string', description: 'Server name from mcp-servers.json' },
        path: { type: 'string', description: 'Absolute path on the remote host' },
        content: { type: 'string', description: 'File contents (utf8 or base64 per encoding)' },
        encoding: {
          type: 'string',
          enum: ['utf8', 'base64'],
          description: 'Encoding of content (default utf8)',
        },
        createDirs: {
          type: 'boolean',
          description: 'Create parent directories if missing (default false)',
        },
      },
      required: ['server', 'path', 'content'],
      additionalProperties: false,
    },
  },
] as const;

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    let result: unknown;
    switch (name) {
      case 'remote_list_servers':
        result = remoteListServers(pool);
        break;
      case 'remote_read':
        result = await remoteRead(pool, args as { server: string; path: string });
        break;
      case 'remote_get_conversation':
        result = await remoteGetConversation(
          pool,
          args as { server: string; sessionId: string; mode?: 'highlights' | 'full' }
        );
        break;
      case 'remote_list_sessions':
        result = await remoteListSessions(
          pool,
          args as { server: string; cwd?: string }
        );
        break;
      case 'remote_subagent_status':
        result = await remoteSubagentStatus(pool, args as { server: string; session?: string });
        break;
      case 'remote_dispatch':
        result = await remoteDispatch(
          pool,
          args as {
            server: string;
            prompt: string;
            cwd: string;
            sessionName?: string;
            oneShot?: boolean;
            resolveTimeoutMs?: number;
            agent?: 'claude' | 'codex';
            profileId?: string;
            // Passed on as is: the daemon checks it against its own list of modes.
            permissionMode?: 'default' | 'bypassPermissions';
          }
        );
        break;
      case 'remote_send_input':
        result = await remoteSendInput(
          pool,
          args as { server: string; sessionId: string; input: string }
        );
        break;
      case 'remote_cancel':
        result = await remoteCancel(
          pool,
          args as { server: string; sessionId: string }
        );
        break;
      case 'remote_exec':
        result = await remoteExec(
          pool,
          args as { server: string; command: string; cwd?: string; timeout?: number }
        );
        break;
      case 'remote_write':
        result = await remoteWrite(
          pool,
          args as {
            server: string;
            path: string;
            content: string;
            encoding?: 'utf8' | 'base64';
            createDirs?: boolean;
          }
        );
        break;
      default:
        throw new Error(`Unknown tool: ${name}`);
    }

    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    const code = err instanceof McpRemoteError ? err.code : 'error';
    const message = err instanceof Error ? err.message : String(err);
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({ error: message, code }, null, 2),
        },
      ],
    };
  }
});

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(
    `[companion-remote-mcp] Ready. ${config.servers.length} server(s) configured. Origin: ${origin}\n`
  );
}

function shutdown(): void {
  pool.closeAll();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch((err) => {
  process.stderr.write(`[companion-remote-mcp] Fatal: ${String(err)}\n`);
  process.exit(1);
});
