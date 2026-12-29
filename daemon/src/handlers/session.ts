import { transcriptCache } from '../transcript-cache';
import * as fs from 'fs';
import * as path from 'path';
import { trackedExecAsync } from '../impact/sub';
import { HandlerContext, MessageHandler } from '../handler-context';
import { extractHighlights, parseConversationChain } from '../parser';
import { defaultAgent } from '../agents';
import { codexLaunchMode } from '../agents/codex/discovery';
import {
  WebSocketResponse,
  Question,
  ConversationHighlight,
  TurnStats,
  type LiveAuqState,
  type RunAnywayNotice,
  type TerminalChoicePrompt,
} from '../types';
import {
  approvalForClient,
  autoConfirmState,
  boxSignature,
  openTerminalState,
  unreadableSource,
} from '../pending-prompt';
import { computeTurnStats } from '../turn-stats';
import {
  SLOW_OPERATION_THRESHOLD_MS,
  DEFAULT_SEARCH_RESULT_LIMIT,
  MAX_SEARCH_RESULT_LIMIT,
  SEARCH_SNIPPET_CONTEXT_CHARS,
  DEFAULT_SEARCH_SNIPPET_LENGTH,
  DEFAULT_HIGHLIGHTS_LIMIT,
  BOX_CAPTURE_LINES,
} from '../constants';

const execAsync = trackedExecAsync('session');

/**
 * Resolve a sessionId to a tmux session name.
 */
async function resolveTmuxSession(ctx: HandlerContext, sessionId: string): Promise<string | null> {
  const tmuxSessions = await ctx.tmux.listSessions();
  if (tmuxSessions.some((ts) => ts.name === sessionId)) {
    return sessionId;
  }

  const status = ctx.watcher.getStatus(sessionId);
  if (status?.projectPath) {
    const match = tmuxSessions.find((ts) => ts.workingDir === status.projectPath);
    if (match) return match.name;
  }

  return null;
}

/**
 * Escape a string for safe use as a shell argument (single-quote wrapping).
 */
function shellEscape(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * Derive a content-sensitive id for a synthetic live AskUserQuestion highlight.
 *
 * A single AskUserQuestion tool_use can contain multiple question groups. Claude
 * Code shows them one at a time in the terminal and usually flushes the whole tool_use
 * to JSONL only once every question is answered (sometimes earlier, still pending), so
 * while the prompt is live the tmux pane is the source of truth. When the user answers Q1, the terminal advances
 * to Q2 but the JSONL is unchanged — get_highlights re-captures the pane and rebuilds
 * the synthetic highlight from Q2's content.
 *
 * The id MUST differ between Q1 and Q2 so the web client treats Q2 as a brand-new
 * highlight: the list keys bubbles by id, so a new id remounts the QuestionBlock and
 * clears any selection/"sending" state left over from Q1. The id MUST stay stable
 * across repeated pane captures of the SAME question so it isn't duplicated. Keying on
 * a hash of (header + question + option labels) satisfies both.
 */
/** The chat card's view of a live AskUserQuestion box (Question.live). */
export function liveAuqState(choice: TerminalChoicePrompt, signature: string): LiveAuqState {
  const a = choice.auq!;
  const count = a.tabs?.length;
  return {
    signature,
    screen: a.screen,
    ...(count && count > 1
      ? { questionIndex: Math.min(a.activeTab ?? 0, count), questionCount: count }
      : {}),
    ...(a.tabs ? { tabs: a.tabs.map((t) => ({ ...t })) } : {}),
    ...(a.preview ? { preview: true } : {}),
    ...(a.other ? { allowOther: true } : {}),
    ...(a.other?.text ? { otherText: a.other.text } : {}),
    ...(a.other?.checked ? { otherChecked: true } : {}),
    ...(a.submitRow ? { submitRow: a.submitRow } : {}),
    ...(a.review ? { review: a.review.map((r) => ({ ...r })) } : {}),
    ...(a.incomplete ? { incomplete: true } : {}),
  };
}

export function liveChoiceHighlightId(
  sessionId: string,
  q: { header?: string; question?: string; options: { label: string }[] },
  /** What a permission box is about: another command is another card. */
  about = ''
): string {
  const sig = [
    q.header || '',
    q.question || '',
    ...q.options.map((o) => o.label),
    ...(about ? [about] : []),
  ].join('\0');
  // FNV-1a -> base36: compact, deterministic, no crypto dependency.
  let h = 0x811c9dc5;
  for (let i = 0; i < sig.length; i++) {
    h ^= sig.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `live-choice-${sessionId}-${(h >>> 0).toString(36)}`;
}

/**
 * Fill option descriptions the live pane did not show (e.g. a preview box draws none)
 * from the transcript's copy of the same question. Display only: labels, order and the
 * key-driving signature stay exactly as the pane has them. Matches the question by its
 * text and each option by its exact label; anything unsure is left alone.
 */
function fillFromTranscript(live: Question, transcript: Question[]): void {
  const tq = transcript.find((q) => q.question === live.question);
  if (!tq) return;
  for (const o of live.options) {
    if (o.description) continue;
    const match = tq.options.find((t) => t.label === o.label);
    if (match?.description) o.description = match.description;
  }
}

/** Explanation shown for Codex sessions: the switch cannot change a running Codex. */
const CODEX_BYPASS_NOTE =
  'Codex takes this as a launch flag, so it cannot change while the session runs. ' +
  'New sessions from Companion start Codex with it on.';

/**
 * Bypass state of a Codex session as it was LAUNCHED: from the running
 * process's argv, else the saved spawn config. Never reads .claude/settings.
 */
async function codexBypassState(
  ctx: HandlerContext,
  sessionId: string
): Promise<{
  enabled: boolean;
  agent: 'codex';
  readOnly: true;
  launchedWith: 'bypass' | 'default' | 'unknown';
  note: string;
}> {
  let launchedWith: 'bypass' | 'default' | 'unknown' = 'unknown';
  const argv = await ctx.watcher.agentArgv(sessionId).catch(() => null);
  if (argv) launchedWith = codexLaunchMode(argv);
  else {
    const saved = ctx.tmuxSessionConfigs.get(sessionId);
    if (saved?.agent === 'codex' && saved.startCli)
      launchedWith = saved.permissionMode === 'bypassPermissions' ? 'bypass' : 'default';
  }
  const state =
    launchedWith === 'bypass'
      ? 'This Codex session was started without approval prompts or sandbox.'
      : launchedWith === 'default'
        ? 'This Codex session was started with its own approval prompts.'
        : 'Could not tell how this Codex session was started.';
  return {
    enabled: launchedWith === 'bypass',
    agent: 'codex',
    readOnly: true,
    launchedWith,
    note: `${state} ${CODEX_BYPASS_NOTE}`,
  };
}

export function registerSessionHandlers(ctx: HandlerContext): Record<string, MessageHandler> {
  return {
    subscribe(client, payload, requestId) {
      const subscribePayload = payload as { sessionId?: string } | undefined;
      client.subscribed = true;
      if (subscribePayload?.sessionId) {
        client.subscribedSessionId = subscribePayload.sessionId;
      } else {
        client.subscribedSessionId = ctx.watcher.getActiveSessionId() || undefined;
      }
      console.log(
        `WebSocket: Client subscribed (${client.id}) to session ${client.subscribedSessionId}`
      );
      const sessions = ctx.watcher.getSessions();
      ctx.send(client.ws, {
        type: 'subscribed',
        success: true,
        sessionId: client.subscribedSessionId,
        sessions,
        requestId,
      } as WebSocketResponse);
    },

    unsubscribe(client, _payload, requestId) {
      client.subscribed = false;
      ctx.send(client.ws, {
        type: 'unsubscribed',
        success: true,
        requestId,
      });
    },

    async get_highlights(client, payload, requestId) {
      const hlParams = payload as
        | { limit?: number; offset?: number; sessionId?: string }
        | undefined;
      const t0 = Date.now();
      const hlSessionId =
        hlParams?.sessionId || client.subscribedSessionId || ctx.watcher.getActiveSessionId();
      const limit = hlParams?.limit && hlParams.limit > 0 ? hlParams.limit : 0;
      const offset = hlParams?.offset || 0;

      let chain = hlSessionId ? ctx.watcher.getConversationChain(hlSessionId) : [];

      // If no chain found, try on-demand loading (conversation may exist on
      // disk but was skipped by the watcher's initial age filter)
      if (chain.length === 0 && hlSessionId) {
        if (ctx.watcher.ensureConversationLoaded(hlSessionId)) {
          chain = ctx.watcher.getConversationChain(hlSessionId);
        }
      }

      let resultHighlights: ReturnType<typeof extractHighlights>;
      let total: number;
      let hasMore: boolean;
      let turn: TurnStats | undefined;

      if (chain.length > 1 && limit > 0) {
        const result = parseConversationChain(
          chain,
          limit,
          offset,
          (f) => transcriptCache.getSync(f)?.messages() ?? [],
          (f) => transcriptCache.getSync(f)?.recaps() ?? []
        );
        resultHighlights = result.highlights;
        total = result.total;
        hasMore = result.hasMore;
        turn = result.turn;
      } else {
        // The latest page (offset 0) must reflect on-disk state immediately rather
        // than trusting the watcher's in-memory cache. A pending AskUserQuestion
        // tool_use is written to the JSONL ~seconds before it is answered; if a
        // file-watch event is missed/dropped, the cache stays frozen on a stale
        // message and the choice never reaches the client. A fresh re-parse of the
        // resolved conversation file guarantees the pending choice surfaces (routed
        // through the same extractHighlights that already handles it correctly).
        const messages =
          offset === 0
            ? ctx.watcher.getFreshMessages(hlSessionId || undefined)
            : ctx.watcher.getMessages(hlSessionId || undefined);
        const allHighlights = extractHighlights(
          messages,
          ctx.watcher.getRecaps(hlSessionId || undefined)
        );
        total = allHighlights.length;
        turn = computeTurnStats(allHighlights);

        if (limit > 0) {
          const startIdx = Math.max(0, total - offset - limit);
          const endIdx = total - offset;
          resultHighlights = allHighlights.slice(startIdx, endIdx);
          hasMore = startIdx > 0;
        } else {
          resultHighlights = allHighlights;
          hasMore = false;
        }
      }

      // Suppress approval options when session is actively running
      const sessionStatus = ctx.watcher.getStatus(hlSessionId || undefined);
      if (!sessionStatus.isWaitingForInput && resultHighlights.length > 0) {
        const last = resultHighlights[resultHighlights.length - 1];
        if (last.isWaitingForChoice && !last.questions) {
          resultHighlights[resultHighlights.length - 1] = {
            ...last,
            options: undefined,
            isWaitingForChoice: false,
          };
        }
      }

      // Inject pending sent messages that haven't appeared in JSONL yet.
      // hlSessionId is usually a tmux session NAME (the same id used above for
      // getConversationChain/getStatus/getFreshMessages, all of which resolve via
      // resolveConversationForSession(sessionName)), but can also be a conversation
      // UUID. getTmuxSessionForConversation is a reverse lookup that expects a UUID and
      // returns null for a tmux name — which previously nulled tmuxNameForPending and
      // silently killed the live AskUserQuestion capture branch below. Resolve both:
      // try the UUID reverse-lookup, then fall back to treating hlSessionId as a tmux
      // session name (synchronous + non-throwing so get_highlights never fails here).
      let tmuxNameForPending: string | null = null;
      if (hlSessionId) {
        tmuxNameForPending = ctx.watcher.getTmuxSessionForConversation(hlSessionId);
        if (!tmuxNameForPending && ctx.watcher.getSessions().some((s) => s.name === hlSessionId)) {
          tmuxNameForPending = hlSessionId;
        }
      }
      if (tmuxNameForPending) {
        const pending = ctx.pendingSentMessages.get(tmuxNameForPending);
        if (pending && pending.length > 0) {
          const now = Date.now();
          const unconfirmed = pending.filter((p) => {
            if (now - p.sentAt > ctx.PENDING_SENT_TTL) return false;
            return !resultHighlights.some(
              (h) => h.type === 'user' && h.content.trim() === p.content.trim()
            );
          });
          ctx.pendingSentMessages.set(tmuxNameForPending, unconfirmed);

          // At its send time (same clock as the transcript), not appended: an
          // unconfirmed send must not sit pinned below replies that came after it.
          for (const p of unconfirmed) {
            let at = resultHighlights.length;
            while (at > 0 && resultHighlights[at - 1].timestamp > p.sentAt) at--;
            resultHighlights.splice(at, 0, {
              id: p.clientMessageId,
              type: 'user' as const,
              content: p.content,
              timestamp: p.sentAt,
              isWaitingForChoice: false,
            });
          }
          total += unconfirmed.length;
        }
      }

      // Live AskUserQuestion / terminal choice prompt. The tmux pane is the source of
      // truth for a pending AUQ: Claude Code USUALLY writes the AUQ tool_use to JSONL
      // only once it is answered, but sometimes flushes it early, while the box is
      // still on screen. Either way the pane decides:
      //   - no tappable card from the transcript: capture; an active selector becomes a
      //     synthetic pending question (liveSourced).
      //   - a pending AUQ from the transcript (questions, not live): still capture; a
      //     live AUQ box REPLACES that card (one card, driven by keys via send_choice).
      //     Without a live box the transcript card stays (the web never types labels).
      //   - a tool approval from the transcript: its yes / always / no are a guess; the
      //     rows of the box on screen take their place. Without a box they stay.
      // NOTE: do NOT gate this on sessionStatus.isWaitingForInput: while a buffered AUQ
      // box is on screen isWaitingForInput is false. Gate only on offset/tmux
      // availability and let detectActiveChoicePrompt decide.
      let runAnyway: RunAnywayNotice | null = null;
      if (offset === 0 && tmuxNameForPending) {
        const lastHl = resultHighlights[resultHighlights.length - 1];
        const transcriptAuq =
          !!lastHl &&
          lastHl.isWaitingForChoice &&
          !lastHl.liveSourced &&
          (lastHl.questions?.length ?? 0) > 0
            ? lastHl
            : null;
        const toolCard =
          !transcriptAuq && lastHl?.isWaitingForChoice && lastHl.options?.length ? lastHl : null;
        try {
          let paneText = await ctx.injector.captureTmuxPane(tmuxNameForPending, BOX_CAPTURE_LINES, {
            ansi: true,
          });
          // The capture also tells whether the agent's trust prompt is up (status).
          if (paneText) {
            ctx.watcher.noteFooter?.(tmuxNameForPending, paneText);
            ctx.watcher.noteStartupPane?.(tmuxNameForPending, paneText);
            // A prompt that could not be read is looked at again before it is shown.
            paneText = (await ctx.watcher.settledPane?.(tmuxNameForPending)) ?? paneText;
          }
          const { terminal } = ctx.watcher.agentFor(tmuxNameForPending);
          const seenBox = terminal.detectActiveChoicePrompt(paneText);
          const choice =
            ctx.watcher.identifyBox?.(tmuxNameForPending, seenBox, paneText) ?? seenBox;
          runAnyway = terminal.parseRunAnyway?.(paneText) ?? null;
          const auto = choice?.autoMode;
          const unreadable = unreadableSource(choice);
          // The box's own signature: the transcript may hold another prompt, or
          // another question of the same picker.
          const signature = boxSignature(choice) ?? '';
          const prompt = ctx.watcher.pendingPromptFor?.(tmuxNameForPending);
          const ordinary =
            !choice || (!auto && !choice.auq && !unreadable && choice.kind !== 'trust');
          if (toolCard && ordinary) {
            const rows = (choice?.options.length ?? 0) >= 2 ? choice!.options : null;
            resultHighlights[resultHighlights.length - 1] = {
              ...toolCard,
              ...(rows
                ? {
                    // The first one describes the action (web: above the buttons).
                    options: rows.map((o, i) => ({
                      label: o.label,
                      description: (i === 0 && toolCard.options![0].description) || '',
                    })),
                    liveSourced: true,
                  }
                : {}),
              ...(rows && choice!.approval
                ? { approval: approvalForClient(choice!.approval) }
                : {}),
              ...(rows && choice!.appearance?.repeat ? { newRequest: true } : {}),
              ...(rows
                ? { promptSignature: signature }
                : prompt?.kind === 'approval'
                  ? { promptSignature: prompt.signature }
                  : {}),
            };
          } else if (
            choice &&
            (choice.options.length >= 2 || unreadable) &&
            // A transcript question gives way only to a box that is known for what it is.
            (!transcriptAuq || choice.auq || auto || choice.approval)
          ) {
            const liveQuestion: Question = {
              question: choice.question || 'Select an option',
              header: choice.header || '',
              options: choice.options.map((o) => ({
                label: o.label,
                description: o.description || '',
                ...(choice.auq && choice.multiSelect ? { selected: !!o.selected } : {}),
              })),
              multiSelect: choice.multiSelect || false,
              ...(choice.kind ? { kind: choice.kind } : {}),
            };
            if (ordinary || choice.kind === 'trust') liveQuestion.promptSignature = signature;
            if (choice.appearance?.repeat) liveQuestion.newRequest = true;
            if (choice.approval && !unreadable)
              liveQuestion.approval = approvalForClient(choice.approval);
            // Codex takes feedback in place of an approval; Claude's boxes take no text.
            if (ordinary && terminal.requiresLiveChoiceBox) liveQuestion.allowOther = true;
            if (transcriptAuq) fillFromTranscript(liveQuestion, transcriptAuq.questions!);
            if (unreadable) {
              liveQuestion.autoConfirm = {
                ...openTerminalState(choice),
                // Only here, to read: not in the pending prompt that pushes and Herald use.
                ...(await ctx.watcher.unreadableText?.(tmuxNameForPending, choice)),
              };
            } else if (choice.auq) {
              liveQuestion.live = liveAuqState(choice, signature);
              ctx.watcher.followLiveChoice?.(tmuxNameForPending, choice);
            }
            if (auto && !unreadable) {
              const seen = ctx.watcher.onScreenChoiceFor?.(tmuxNameForPending)?.autoMode ?? auto;
              liveQuestion.autoConfirm = autoConfirmState(seen, signature);
            }
            const liveHighlight: ConversationHighlight = {
              id: liveChoiceHighlightId(
                hlSessionId ?? tmuxNameForPending,
                liveQuestion,
                choice.autoMode?.command ?? choice.identity
              ),
              type: 'assistant',
              // A start-up prompt is all card (old clients read the question block).
              content: choice.kind === 'trust' ? '' : liveQuestion.question,
              timestamp: Date.now(),
              isWaitingForChoice: true,
              multiSelect: liveQuestion.multiSelect,
              questions: [liveQuestion],
              liveSourced: true,
            };
            const replaced = transcriptAuq ?? toolCard;
            if (replaced) {
              // Replace, not append: one card. Keep the transcript's text, tool calls and time.
              resultHighlights[resultHighlights.length - 1] = {
                ...liveHighlight,
                timestamp: replaced.timestamp,
                ...(toolCard ? { content: toolCard.content } : {}),
                ...(replaced.toolCalls ? { toolCalls: replaced.toolCalls } : {}),
              };
            } else {
              resultHighlights.push(liveHighlight);
              total += 1;
            }
            console.log(
              `WebSocket: get_highlights surfaced live choice prompt for ${hlSessionId} (${liveQuestion.options.length} options, multiSelect: ${liveQuestion.multiSelect}${transcriptAuq ? ', replaced transcript AUQ' : ''})`
            );
          }
        } catch (err) {
          // best-effort; ignore capture/parse failures
        }
      }

      const t1 = Date.now();
      if (t1 - t0 > SLOW_OPERATION_THRESHOLD_MS) {
        console.log(
          `WebSocket: get_highlights - ${t1 - t0}ms (slow), chain: ${chain.length} files, returning ${resultHighlights.length}/${total}`
        );
      }
      ctx.send(client.ws, {
        type: 'highlights',
        success: true,
        payload: {
          highlights: resultHighlights,
          total,
          hasMore,
          ...(turn ? { turn } : {}),
          ...(runAnyway ? { runAnyway } : {}),
        },
        sessionId: hlSessionId,
        requestId,
      } as WebSocketResponse);
    },

    get_full(client, payload, requestId) {
      const fullParams = payload as { sessionId?: string } | undefined;
      const t0 = Date.now();
      const fullSessionId =
        fullParams?.sessionId || client.subscribedSessionId || ctx.watcher.getActiveSessionId();
      const fullMessages = ctx.watcher.getMessages(fullSessionId || undefined);
      const t1 = Date.now();
      console.log(
        `WebSocket: get_full - getMessages: ${t1 - t0}ms, ${fullMessages.length} msgs, session: ${fullSessionId}`
      );
      ctx.send(client.ws, {
        type: 'full',
        success: true,
        payload: { messages: fullMessages },
        sessionId: fullSessionId,
        requestId,
      } as WebSocketResponse);
    },

    get_status(client, payload, requestId) {
      const statusParams = payload as { sessionId?: string } | undefined;
      const t0 = Date.now();
      const statusSessionId =
        statusParams?.sessionId || client.subscribedSessionId || ctx.watcher.getActiveSessionId();
      const status =
        typeof ctx.watcher.getClientStatus === 'function'
          ? ctx.watcher.getClientStatus(statusSessionId || undefined)
          : ctx.watcher.getStatus(statusSessionId || undefined);
      const t1 = Date.now();
      // Polled by every client: log only when slow.
      if (t1 - t0 > SLOW_OPERATION_THRESHOLD_MS)
        console.log(
          `WebSocket: get_status - ${t1 - t0}ms - waiting: ${status.isWaitingForInput}, running: ${status.isRunning}, session: ${statusSessionId}`
        );

      ctx.send(client.ws, {
        type: 'status',
        success: true,
        payload: status,
        sessionId: statusSessionId,
        requestId,
      } as WebSocketResponse);
    },

    async get_server_summary(client, _payload, requestId) {
      try {
        const tmuxSessions = await ctx.tmux.listSessions();
        const summary = await ctx.watcher.getServerSummary(tmuxSessions);
        const friendlyNames = ctx.sessionNameStore.getAll();
        for (const session of summary.sessions) {
          const fn = friendlyNames[session.id];
          if (fn) (session as Record<string, unknown>).friendlyName = fn;
          const thread = ctx.threads?.sessionInfo(session.id);
          if (thread) (session as Record<string, unknown>).thread = thread;
          if (ctx.subAgentWatcher) {
            const convInfo = ctx.watcher.getConversationInfo(session.id);
            if (convInfo) {
              const basename = convInfo.path.split('/').pop()?.replace('.jsonl', '');
              if (basename) {
                const tree = ctx.subAgentWatcher.getAgentTree([basename]);
                if (tree.totalAgents > 0) {
                  (session as Record<string, unknown>).subagentRunning = tree.runningCount;
                  (session as Record<string, unknown>).subagentTotal = tree.totalAgents;
                }
              }
            }
          }
        }
        ctx.send(client.ws, {
          type: 'server_summary',
          success: true,
          payload: summary,
          requestId,
        });
      } catch (err) {
        console.error('Failed to get server summary:', err);
        ctx.send(client.ws, {
          type: 'server_summary',
          success: false,
          error: 'Failed to get server summary',
          requestId,
        });
      }
    },

    get_sessions(client, _payload, requestId) {
      const sessions = ctx.watcher.getSessions();
      const activeSessionId = ctx.watcher.getActiveSessionId();
      ctx.send(client.ws, {
        type: 'sessions',
        success: true,
        payload: { sessions, activeSessionId },
        requestId,
      });
    },

    async get_tasks(client, payload, requestId) {
      const tasksPayload = payload as { sessionId?: string } | undefined;
      const tasksSessionId = tasksPayload?.sessionId || ctx.watcher.getActiveSessionId();
      if (tasksSessionId) {
        const sessionSessions = ctx.watcher.getSessions();
        const session = sessionSessions.find((s) => s.id === tasksSessionId);
        if (session?.conversationPath) {
          try {
            // Polled every 5 s per client: the shared incremental cache reads
            // only bytes appended since the last read (async, never the whole file).
            const snap = await transcriptCache.get(session.conversationPath);
            if (!snap) throw new Error('unreadable');
            const tasks = snap.tasks();
            ctx.send(client.ws, {
              type: 'tasks',
              success: true,
              payload: { tasks, sessionId: tasksSessionId },
              requestId,
            });
          } catch (err) {
            ctx.send(client.ws, {
              type: 'tasks',
              success: false,
              error: 'Failed to read session file',
              requestId,
            });
          }
        } else {
          ctx.send(client.ws, {
            type: 'tasks',
            success: true,
            payload: { tasks: [], sessionId: tasksSessionId },
            requestId,
          });
        }
      } else {
        ctx.send(client.ws, {
          type: 'tasks',
          success: false,
          error: 'No session specified',
          requestId,
        });
      }
    },

    async switch_session(client, payload, requestId) {
      const switchPayload = payload as { sessionId: string | null; epoch?: number } | undefined;

      // Clear subscription when sessionId is null
      if (switchPayload && switchPayload.sessionId === null) {
        client.subscribedSessionId = undefined;
        console.log('WebSocket: Cleared session subscription');
        ctx.send(client.ws, {
          type: 'session_switched',
          success: true,
          payload: { sessionId: null },
          requestId,
        });
        return;
      }

      if (!switchPayload?.sessionId) {
        ctx.send(client.ws, {
          type: 'session_switched',
          success: false,
          error: 'Missing sessionId',
          requestId,
        });
        return;
      }

      const { sessionId, epoch } = switchPayload;
      console.log(`WebSocket: Switching to session ${sessionId} (epoch: ${epoch})`);

      client.subscribedSessionId = sessionId;

      const tmuxName = await resolveTmuxSession(ctx, sessionId);
      if (tmuxName) {
        ctx.injector.setActiveSession(tmuxName);
      }

      ctx.send(client.ws, {
        type: 'session_switched',
        success: true,
        payload: {
          sessionId,
          tmuxSession: tmuxName || sessionId,
          epoch,
        },
        sessionId,
        requestId,
      } as WebSocketResponse);

      // Acknowledge session — user is viewing it, cancel push escalation
      ctx.escalation.acknowledgeSession(sessionId);
    },

    get_agent_tree(client, payload, requestId) {
      if (!ctx.subAgentWatcher) {
        ctx.send(client.ws, {
          type: 'agent_tree',
          success: false,
          error: 'Sub-agent watcher not initialized',
          requestId,
        });
        return;
      }

      const treePayload = payload as { sessionId?: string } | undefined;

      try {
        let sessionIds: string[] | undefined;
        if (treePayload?.sessionId) {
          const convInfo = ctx.watcher.getConversationInfo(treePayload.sessionId);
          if (convInfo) {
            const basename = convInfo.path.split('/').pop()?.replace('.jsonl', '');
            if (basename) sessionIds = [basename];
          }
          if (!sessionIds || sessionIds.length === 0) sessionIds = [treePayload.sessionId];
        }
        const tree = ctx.subAgentWatcher.getAgentTree(sessionIds);
        ctx.send(client.ws, {
          type: 'agent_tree',
          success: true,
          payload: tree,
          requestId,
        });
      } catch (err) {
        console.error('Failed to get agent tree:', err);
        ctx.send(client.ws, {
          type: 'agent_tree',
          success: false,
          error: 'Failed to get agent tree',
          requestId,
        });
      }
    },

    async get_agent_detail(client, payload, requestId) {
      if (!ctx.subAgentWatcher) {
        ctx.send(client.ws, {
          type: 'agent_detail',
          success: false,
          error: 'Sub-agent watcher not initialized',
          requestId,
        });
        return;
      }

      const detailPayload = payload as { agentId: string } | undefined;
      if (!detailPayload?.agentId) {
        ctx.send(client.ws, {
          type: 'agent_detail',
          success: false,
          error: 'Missing agentId',
          requestId,
        });
        return;
      }

      try {
        const detail = await ctx.subAgentWatcher.getAgentDetail(detailPayload.agentId);
        if (!detail) {
          ctx.send(client.ws, {
            type: 'agent_detail',
            success: false,
            error: 'Agent not found',
            requestId,
          });
          return;
        }

        ctx.send(client.ws, {
          type: 'agent_detail',
          success: true,
          payload: detail,
          requestId,
        });
      } catch (err) {
        console.error('Failed to get agent detail:', err);
        ctx.send(client.ws, {
          type: 'agent_detail',
          success: false,
          error: 'Failed to get agent detail',
          requestId,
        });
      }
    },

    async search_conversations(client, payload, requestId) {
      const searchPayload = payload as { query: string; limit?: number } | undefined;
      if (!searchPayload?.query || !searchPayload.query.trim()) {
        ctx.send(client.ws, {
          type: 'search_conversations',
          success: false,
          error: 'Missing query',
          requestId,
        });
        return;
      }

      const query = searchPayload.query.trim();
      const resultLimit = Math.min(
        searchPayload.limit || DEFAULT_SEARCH_RESULT_LIMIT,
        MAX_SEARCH_RESULT_LIMIT
      );

      try {
        const activeSessionId = ctx.watcher.getActiveSessionId();
        if (!activeSessionId) {
          ctx.send(client.ws, {
            type: 'search_conversations',
            success: true,
            payload: { results: [] },
            requestId,
          });
          return;
        }

        const sessions = ctx.watcher.getSessions();
        const activeSession = sessions.find((s) => s.id === activeSessionId);
        if (!activeSession?.conversationPath) {
          ctx.send(client.ws, {
            type: 'search_conversations',
            success: true,
            payload: { results: [] },
            requestId,
          });
          return;
        }

        const projectDir = path.dirname(activeSession.conversationPath);

        let files: { path: string; name: string; mtime: number }[];
        try {
          const entries = fs.readdirSync(projectDir);
          files = entries
            .filter((f) => f.endsWith('.jsonl'))
            .map((f) => {
              const fullPath = path.join(projectDir, f);
              try {
                const stats = fs.statSync(fullPath);
                return { path: fullPath, name: f, mtime: stats.mtimeMs };
              } catch {
                return null;
              }
            })
            .filter((f): f is { path: string; name: string; mtime: number } => f !== null)
            .sort((a, b) => b.mtime - a.mtime);
        } catch {
          files = [];
        }

        const escaped = shellEscape(query);
        const results: Array<{
          filePath: string;
          fileName: string;
          lastModified: number;
          snippet: string;
          matchCount: number;
        }> = [];

        for (const file of files) {
          if (results.length >= resultLimit) break;

          try {
            const { stdout: countOut } = await execAsync(
              `grep -i -c ${escaped} ${shellEscape(file.path)}`,
              { timeout: 3000 }
            ).catch((err) => {
              if (err.code === 1) return { stdout: '0' };
              throw err;
            });
            const matchCount = parseInt(countOut.trim(), 10);
            if (!matchCount || matchCount === 0) continue;

            const { stdout: matchOut } = await execAsync(
              `grep -i -m 5 ${escaped} ${shellEscape(file.path)}`,
              { timeout: 3000 }
            ).catch(() => ({ stdout: '' }));

            let snippet = '';
            const matchLines = matchOut.trim().split('\n').filter(Boolean);
            const lowerQuery = query.toLowerCase();
            for (const matchLine of matchLines) {
              try {
                const entry = JSON.parse(matchLine);
                const msg = entry.message;
                if (!msg?.content) continue;
                let text = '';
                if (typeof msg.content === 'string') {
                  text = msg.content;
                } else if (Array.isArray(msg.content)) {
                  text = msg.content
                    .filter((b: { type: string; text?: string }) => b.type === 'text' && b.text)
                    .map((b: { text: string }) => b.text)
                    .join(' ');
                }
                if (!text.trim()) continue;
                const lowerText = text.toLowerCase();
                const idx = lowerText.indexOf(lowerQuery);
                if (idx >= 0) {
                  const start = Math.max(0, idx - SEARCH_SNIPPET_CONTEXT_CHARS);
                  const end = Math.min(
                    text.length,
                    idx + query.length + SEARCH_SNIPPET_CONTEXT_CHARS
                  );
                  snippet =
                    (start > 0 ? '...' : '') +
                    text.slice(start, end).replace(/\n/g, ' ') +
                    (end < text.length ? '...' : '');
                } else {
                  snippet = text.slice(0, DEFAULT_SEARCH_SNIPPET_LENGTH).replace(/\n/g, ' ');
                }
                break;
              } catch {
                continue;
              }
            }

            results.push({
              filePath: file.path,
              fileName: file.name,
              lastModified: file.mtime,
              snippet,
              matchCount,
            });
          } catch {
            continue;
          }
        }

        ctx.send(client.ws, {
          type: 'search_conversations',
          success: true,
          payload: { results },
          requestId,
        });
      } catch (err) {
        ctx.send(client.ws, {
          type: 'search_conversations',
          success: false,
          error: String(err),
          requestId,
        });
      }
    },

    get_conversation_file(client, payload, requestId) {
      const filePayload = payload as
        | { filePath: string; limit?: number; offset?: number }
        | undefined;
      if (!filePayload?.filePath) {
        ctx.send(client.ws, {
          type: 'conversation_file',
          success: false,
          error: 'Missing filePath',
          requestId,
        });
        return;
      }

      // Any Claude profile's projects dir (the default code_home first).
      const projectsDirs = [
        defaultAgent().transcript.projectsDir(ctx.config.codeHome),
        ...(ctx.watcher.profiles?.ofAgent('claude') ?? [])
          .filter((p) => !p.isDefault)
          .map((p) => defaultAgent().transcript.projectsDir(p.home)),
      ];
      const resolved = path.resolve(filePayload.filePath);
      if (!projectsDirs.some((d) => resolved.startsWith(d + path.sep))) {
        ctx.send(client.ws, {
          type: 'conversation_file',
          success: false,
          error: 'Invalid file path',
          requestId,
        });
        return;
      }

      if (!fs.existsSync(resolved)) {
        ctx.send(client.ws, {
          type: 'conversation_file',
          success: false,
          error: 'File not found',
          requestId,
        });
        return;
      }

      try {
        const snapshot = transcriptCache.getSync(resolved);
        const messages = snapshot?.messages() ?? [];
        const allHighlights = extractHighlights(messages, snapshot?.recaps());
        const total = allHighlights.length;
        const limit = filePayload.limit || DEFAULT_HIGHLIGHTS_LIMIT;
        const offset = filePayload.offset || 0;
        const startIdx = Math.max(0, total - offset - limit);
        const endIdx = Math.max(total - offset, 0);
        const highlights = allHighlights.slice(startIdx, endIdx);
        const hasMore = startIdx > 0;

        ctx.send(client.ws, {
          type: 'conversation_file',
          success: true,
          payload: { highlights, total, hasMore, filePath: resolved },
          requestId,
        });
      } catch (err) {
        ctx.send(client.ws, {
          type: 'conversation_file',
          success: false,
          error: String(err),
          requestId,
        });
      }
    },

    rename_session(client, payload, requestId) {
      const renamePayload = payload as { sessionId: string; name: string } | undefined;
      if (!renamePayload?.sessionId) {
        ctx.send(client.ws, {
          type: 'session_renamed',
          success: false,
          error: 'Missing sessionId',
          requestId,
        });
        return;
      }
      if (renamePayload.name) {
        ctx.sessionNameStore.set(renamePayload.sessionId, renamePayload.name);
      } else {
        ctx.sessionNameStore.delete(renamePayload.sessionId);
      }
      // A renamed thread keeps its title in step (list_threads reads the store).
      if (ctx.threads?.store.get(renamePayload.sessionId)) {
        ctx.threads.store.update(renamePayload.sessionId, {
          title: renamePayload.name ? renamePayload.name.trim().slice(0, 200) : undefined,
        });
      }
      ctx.send(client.ws, {
        type: 'session_renamed',
        success: true,
        payload: { sessionId: renamePayload.sessionId, friendlyName: renamePayload.name || null },
        requestId,
      });
      ctx.broadcast('session_renamed', {
        sessionId: renamePayload.sessionId,
        friendlyName: renamePayload.name || null,
      });
    },

    async remove_session(client, payload, requestId) {
      const removePayload = payload as { sessionId: string } | undefined;
      if (!removePayload?.sessionId) {
        ctx.send(client.ws, {
          type: 'session_removed',
          success: false,
          error: 'Missing sessionId',
          requestId,
        });
        return;
      }

      const sessionId = removePayload.sessionId;
      console.log(`WebSocket: remove_session "${sessionId}"`);

      // Decide BEFORE the kill and the forget: the check reads the mapping and
      // the running process. Never getConversationInfo here: its fallbacks can
      // name a transcript this session does not own.
      const owned = await ctx.watcher.resolveRemovableTranscript(sessionId);
      const conversationPath = owned.path;
      let archiveSkipped: string | undefined = owned.path === null ? owned.reason : undefined;
      if (owned.path === null) {
        console.log(
          `WebSocket: remove_session leaving transcript in place for "${sessionId}": ${owned.reason}`
        );
      }

      // Step 1: best-effort tmux kill (ignore "already dead").
      let tmuxKilled = false;
      try {
        const exists = await ctx.tmux.sessionExists(sessionId);
        if (exists) {
          const result = await ctx.tmux.killSession(sessionId);
          tmuxKilled = result.success;
          if (!result.success) {
            console.log(
              `WebSocket: remove_session tmux kill failed for "${sessionId}": ${result.error}`
            );
          }
          const tmuxConfig = ctx.tmuxSessionConfigs.get(sessionId);
          if (tmuxConfig?.isWorktree && tmuxConfig.mainRepoDir) {
            await ctx.tmux.removeWorktree(tmuxConfig.mainRepoDir, tmuxConfig.workingDir);
          }
        } else {
          console.log(`WebSocket: remove_session tmux session "${sessionId}" already gone`);
        }
      } catch (err) {
        console.log(`WebSocket: remove_session tmux check error: ${err}`);
      }

      // Step 2 & 3: drop persisted snapshot, conversations, mappings.
      const forgot = ctx.watcher.forgetSession(sessionId);

      // Drop friendly name + tmux session config too — these are session-bound.
      ctx.sessionNameStore.delete(sessionId);
      if (ctx.tmuxSessionConfigs.delete(sessionId)) {
        ctx.saveTmuxSessionConfigs();
      }
      ctx.autoApproveSessions.delete(sessionId);

      // Step 4: archive the JSONL by renaming with a `.removed` suffix.
      // The watcher's chokidar pattern is `*.jsonl` so `.jsonl.removed` is
      // outside the glob and will not be re-discovered.
      let jsonlArchived = false;
      let archivePath: string | undefined;
      if (conversationPath) {
        try {
          if (fs.existsSync(conversationPath)) {
            const ts = Date.now();
            archivePath = `${conversationPath}.${ts}.removed`;
            fs.renameSync(conversationPath, archivePath);
            jsonlArchived = true;
            console.log(`WebSocket: remove_session archived JSONL → ${archivePath}`);
          } else {
            archiveSkipped = 'file_missing';
            console.log(`WebSocket: remove_session JSONL already missing: ${conversationPath}`);
          }
        } catch (err) {
          archiveSkipped = 'archive_failed';
          console.error(`WebSocket: remove_session failed to archive JSONL: ${err}`);
        }
      }

      ctx.send(client.ws, {
        type: 'session_removed',
        success: true,
        payload: {
          sessionId,
          tmuxKilled,
          persistedRemoved: forgot.persistedRemoved,
          conversationsRemoved: forgot.conversationsRemoved,
          mappingRemoved: forgot.mappingRemoved,
          jsonlArchived,
          archivePath: jsonlArchived ? archivePath : undefined,
          ...(archiveSkipped ? { archiveSkipped } : {}),
        },
        requestId,
      });

      // Notify other connected clients so dashboards can refresh promptly.
      ctx.broadcast('session_removed', { sessionId });
      ctx.broadcast('tmux_sessions_changed', {
        action: 'removed',
        sessionName: sessionId,
      });
    },

    set_auto_approve(client, payload, requestId) {
      const autoApprovePayload = payload as { enabled: boolean; sessionId?: string };
      const targetSessionId = autoApprovePayload?.sessionId || ctx.watcher.getActiveSessionId();
      const enabled = autoApprovePayload?.enabled ?? false;

      if (targetSessionId) {
        if (enabled) {
          ctx.autoApproveSessions.add(targetSessionId);
        } else {
          ctx.autoApproveSessions.delete(targetSessionId);
        }
        console.log(
          `Auto-approve ${enabled ? 'enabled' : 'disabled'} for session ${targetSessionId} (${ctx.autoApproveSessions.size} sessions active)`
        );
      }

      ctx.send(client.ws, {
        type: 'auto_approve_set',
        success: true,
        payload: { enabled, sessionId: targetSessionId },
        requestId,
      });

      if (enabled && targetSessionId) {
        ctx.watcher.checkAndEmitPendingApproval(targetSessionId);
      }
    },

    async set_bypass_permissions(client, payload, requestId) {
      const bypassPayload = payload as { enabled: boolean; sessionId?: string };
      const bypassSessionId = bypassPayload?.sessionId || ctx.watcher.getActiveSessionId();
      const bypassEnabled = bypassPayload?.enabled ?? false;

      if (!bypassSessionId) {
        ctx.send(client.ws, {
          type: 'bypass_permissions_set',
          success: false,
          error: 'No active session',
          requestId,
        });
        return;
      }

      if (ctx.watcher.agentFor(bypassSessionId).id === 'codex') {
        // Never write Claude's settings for a Codex project: report the launch state.
        ctx.send(client.ws, {
          type: 'bypass_permissions_set',
          success: false,
          error: CODEX_BYPASS_NOTE,
          payload: await codexBypassState(ctx, bypassSessionId),
          requestId,
        });
        return;
      }

      const convInfo = ctx.watcher.getConversationInfo(bypassSessionId);
      if (!convInfo?.projectPath) {
        ctx.send(client.ws, {
          type: 'bypass_permissions_set',
          success: false,
          error: 'No project path found',
          requestId,
        });
        return;
      }

      try {
        const settingsDir = path.join(convInfo.projectPath, '.claude');
        const settingsPath = path.join(settingsDir, 'settings.json');

        if (bypassEnabled) {
          if (!fs.existsSync(settingsDir)) fs.mkdirSync(settingsDir, { recursive: true });
          let existing: Record<string, unknown> = {};
          if (fs.existsSync(settingsPath)) {
            try {
              existing = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
            } catch {
              existing = {};
            }
          }
          const perms = (existing.permissions || {}) as Record<string, unknown>;
          perms.allow = perms.allow || [
            'Bash',
            'Edit',
            'Write',
            'Read',
            'Glob',
            'Grep',
            'WebFetch',
            'WebSearch',
            'Task',
            'NotebookEdit',
          ];
          perms.defaultMode = 'bypassPermissions';
          existing.permissions = perms;
          fs.writeFileSync(settingsPath, JSON.stringify(existing, null, 2), 'utf-8');
        } else {
          if (fs.existsSync(settingsPath)) {
            let existing: Record<string, unknown> = {};
            try {
              existing = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
            } catch {
              existing = {};
            }
            const perms = (existing.permissions || {}) as Record<string, unknown>;
            // Another mode (plan, acceptEdits, ...) is not ours to remove.
            if (perms.defaultMode === 'bypassPermissions') {
              delete perms.defaultMode;
              existing.permissions = perms;
              fs.writeFileSync(settingsPath, JSON.stringify(existing, null, 2), 'utf-8');
            }
          }
        }

        console.log(
          `Bypass permissions ${bypassEnabled ? 'enabled' : 'disabled'} for ${convInfo.projectPath}`
        );
        ctx.send(client.ws, {
          type: 'bypass_permissions_set',
          success: true,
          payload: { enabled: bypassEnabled, projectPath: convInfo.projectPath },
          requestId,
        });
      } catch (err) {
        console.error('Failed to set bypass permissions:', err);
        ctx.send(client.ws, {
          type: 'bypass_permissions_set',
          success: false,
          error: String(err),
          requestId,
        });
      }
    },

    async get_bypass_permissions(client, payload, requestId) {
      const getBypassPayload = payload as { sessionId?: string };
      const getBypassSessionId = getBypassPayload?.sessionId || ctx.watcher.getActiveSessionId();

      if (!getBypassSessionId) {
        ctx.send(client.ws, {
          type: 'bypass_permissions',
          success: true,
          payload: { enabled: false },
          requestId,
        });
        return;
      }

      if (ctx.watcher.agentFor(getBypassSessionId).id === 'codex') {
        ctx.send(client.ws, {
          type: 'bypass_permissions',
          success: true,
          payload: await codexBypassState(ctx, getBypassSessionId),
          requestId,
        });
        return;
      }

      const getConvInfo = ctx.watcher.getConversationInfo(getBypassSessionId);
      if (!getConvInfo?.projectPath) {
        ctx.send(client.ws, {
          type: 'bypass_permissions',
          success: true,
          payload: { enabled: false },
          requestId,
        });
        return;
      }

      try {
        const settingsPath = path.join(getConvInfo.projectPath, '.claude', 'settings.json');
        if (fs.existsSync(settingsPath)) {
          const content = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
          const mode = content?.permissions?.defaultMode;
          ctx.send(client.ws, {
            type: 'bypass_permissions',
            success: true,
            payload: { enabled: mode === 'bypassPermissions' },
            requestId,
          });
        } else {
          ctx.send(client.ws, {
            type: 'bypass_permissions',
            success: true,
            payload: { enabled: false },
            requestId,
          });
        }
      } catch {
        ctx.send(client.ws, {
          type: 'bypass_permissions',
          success: true,
          payload: { enabled: false },
          requestId,
        });
      }
    },

    client_error(client, payload, requestId) {
      const errorPayload = payload as {
        message: string;
        stack?: string;
        componentStack?: string;
        timestamp: number;
      };

      console.error('Client error:', errorPayload.message);
      if (errorPayload.stack) {
        console.error('Stack:', errorPayload.stack);
      }

      const error = {
        message: errorPayload.message,
        stack: errorPayload.stack,
        componentStack: errorPayload.componentStack,
        timestamp: errorPayload.timestamp || Date.now(),
        deviceId: client.deviceId,
      };

      ctx.clientErrors.unshift(error);
      if (ctx.clientErrors.length > ctx.MAX_CLIENT_ERRORS) {
        ctx.clientErrors.length = ctx.MAX_CLIENT_ERRORS;
      }

      ctx.send(client.ws, {
        type: 'client_error',
        success: true,
        requestId,
      });
    },

    get_client_errors(client, _payload, requestId) {
      ctx.send(client.ws, {
        type: 'client_errors',
        success: true,
        payload: {
          errors: ctx.clientErrors,
          count: ctx.clientErrors.length,
        },
        requestId,
      });
    },

    scroll_log(_client, payload, _requestId) {
      const logPayload = payload as { event: string; ts: number; [key: string]: unknown };
      ctx.scrollLogs.push(logPayload);
      if (ctx.scrollLogs.length > ctx.MAX_SCROLL_LOGS) {
        ctx.scrollLogs.length = ctx.MAX_SCROLL_LOGS;
      }
      console.log(`[SCROLL] ${logPayload.event}:`, JSON.stringify(logPayload));
    },

    get_scroll_logs(client, _payload, requestId) {
      ctx.send(client.ws, {
        type: 'scroll_logs',
        success: true,
        payload: {
          logs: ctx.scrollLogs,
          count: ctx.scrollLogs.length,
        },
        requestId,
      });
    },

    clear_scroll_logs(client, _payload, requestId) {
      ctx.scrollLogs.length = 0;
      ctx.send(client.ws, { type: 'scroll_logs_cleared', success: true, requestId });
    },
  };
}
