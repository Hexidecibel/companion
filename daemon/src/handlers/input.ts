import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { HandlerContext, MessageHandler } from '../handler-context';
import { BOX_CAPTURE_LINES, MAX_ATTACHMENT_FILE_SIZE_BYTES } from '../constants';
import { BoundedSet } from '../utils';
import type { ChoiceSendError, SendInputResult } from '../input-injector';
import { boxSignature, resolveChoiceLabels, unreadableSource } from '../pending-prompt';
import type { SendChoiceRequest, TerminalChoicePrompt } from '../types';

/** Wire error for a failed send: the guard's code (draft / typing / prompt waiting), else the legacy text. */
function sendErrorCode(
  r: SendInputResult,
  fallback = 'Failed to send input to session'
): string | undefined {
  if (r.ok) return undefined;
  return r.reason === 'draft' ||
    r.reason === 'typing' ||
    r.reason === 'trust' ||
    r.reason === 'choice' ||
    r.reason === 'switching'
    ? r.code
    : fallback;
}

/**
 * Wire error for a failed choice: prompt_gone / choice_not_applied /
 * unsupported (the AskUserQuestion driver) or tmux_session_not_found, else the
 * legacy text.
 */
function choiceErrorCode(error: ChoiceSendError): string {
  switch (error) {
    case 'prompt_gone':
    case 'choice_not_applied':
    case 'choice_unclear':
    case 'unsupported':
      return error;
    case 'no_session':
      return 'tmux_session_not_found';
    default:
      return 'Failed to send choice to session';
  }
}

// Known image file extensions (lowercase, with leading dot).
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);

// Fallback mimeType -> extension mapping for deriving an on-disk extension
// when the supplied filename has none.
const MIME_EXTENSION_MAP: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'application/json': '.json',
  'text/csv': '.csv',
};

/**
 * Sanitize a client-supplied filename into a safe on-disk base name.
 * Strips any directory components (path traversal), control characters, and
 * leading-dot traversal sequences. Returns '' if nothing usable remains.
 */
function sanitizeFilename(name: string): string {
  if (!name) return '';
  // Take only the final path component — defeats "../../etc/passwd" and "a/b.txt".
  let base = path.basename(name);
  // Strip control chars and path separators that basename may not catch.
  // eslint-disable-next-line no-control-regex
  base = base.replace(/[\x00-\x1f/\\]/g, '');
  // Collapse any leading dots to avoid hidden/traversal-style names like "..".
  base = base.replace(/^\.+/, '');
  // Allow only a conservative set of filename characters.
  base = base.replace(/[^A-Za-z0-9._-]/g, '_');
  return base;
}

/** True if the attachment is an image, by mimeType or known extension. */
function isImageAttachment(mimeType: string | undefined, ext: string): boolean {
  if (mimeType && mimeType.startsWith('image/')) return true;
  return IMAGE_EXTENSIONS.has(ext.toLowerCase());
}

/**
 * Resolve a sessionId to a tmux session name.
 * If sessionId already matches a tmux session, return it directly.
 * Otherwise, look up the session's projectPath and find the matching tmux session.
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

export function registerInputHandlers(ctx: HandlerContext): Record<string, MessageHandler> {
  /** Cards that had their answer (session|signature): a second tap is never taken. */
  const spent = new BoundedSet<string>(500);
  return {
    async send_input(client, payload, requestId) {
      const inputPayload = payload as
        | {
            input: string;
            expectedThreadId?: string;
            sessionId?: string;
            tmuxSessionName?: string;
            clientMessageId?: string;
          }
        | undefined;

      if (!inputPayload?.input) {
        ctx.send(client.ws, {
          type: 'input_sent',
          success: false,
          error: 'Missing input',
          requestId,
        });
        return;
      }

      let sessionToUse: string;
      if (inputPayload.tmuxSessionName) {
        sessionToUse = inputPayload.tmuxSessionName;
      } else if (inputPayload.sessionId) {
        const resolved = await resolveTmuxSession(ctx, inputPayload.sessionId);
        sessionToUse = resolved || inputPayload.sessionId;
      } else {
        sessionToUse = ctx.injector.getActiveSession();
      }

      const sessionExists = await ctx.injector.checkSessionExists(sessionToUse);

      if (!sessionExists) {
        const savedConfig = ctx.tmuxSessionConfigs.get(sessionToUse);

        ctx.send(client.ws, {
          type: 'input_sent',
          success: false,
          error: 'tmux_session_not_found',
          payload: {
            sessionName: sessionToUse,
            canRecreate: !!savedConfig,
            savedConfig: savedConfig
              ? {
                  name: savedConfig.name,
                  workingDir: savedConfig.workingDir,
                }
              : undefined,
          },
          requestId,
        });
        return;
      }

      if (
        inputPayload.expectedThreadId !== undefined &&
        ctx.watcher.getConversationIdsForSession(sessionToUse).slice(-1)[0] !==
          inputPayload.expectedThreadId
      ) {
        ctx.send(client.ws, {
          type: 'input_sent',
          success: false,
          error: 'thread_changed',
          requestId,
        });
        return;
      }

      const sendResult = await ctx.injector.sendInputDetailed(inputPayload.input, sessionToUse);
      const success = sendResult.ok;

      if (success && inputPayload.clientMessageId) {
        const pending = ctx.pendingSentMessages.get(sessionToUse) || [];
        pending.push({
          clientMessageId: inputPayload.clientMessageId,
          content: inputPayload.input,
          sentAt: Date.now(),
        });
        ctx.pendingSentMessages.set(sessionToUse, pending);
      }

      ctx.send(client.ws, {
        type: 'input_sent',
        success,
        error: sendResult.ok ? undefined : sendErrorCode(sendResult),
        // The id: a message queued while the app was offline has no request waiting for this.
        ...(sendResult.ok
          ? {}
          : {
              payload: {
                message: sendResult.message,
                ...(inputPayload.clientMessageId
                  ? { clientMessageId: inputPayload.clientMessageId }
                  : {}),
              },
            }),
        requestId,
      });

      // Acknowledge the TARGET session — user is responding, cancel its push escalation
      ctx.escalation.acknowledgeSession(sessionToUse);
    },

    async send_choice(client, payload, requestId) {
      const choicePayload = payload as SendChoiceRequest | undefined;

      if (
        !choicePayload ||
        !Array.isArray(choicePayload.selectedIndices) ||
        (!choicePayload.optionCount && !choicePayload.navigate)
      ) {
        ctx.send(client.ws, {
          type: 'choice_sent',
          success: false,
          error: 'Missing choice data',
          requestId,
        });
        return;
      }

      let sessionToUse: string;
      if (choicePayload.tmuxSessionName) {
        sessionToUse = choicePayload.tmuxSessionName;
      } else if (choicePayload.sessionId) {
        const resolved = await resolveTmuxSession(ctx, choicePayload.sessionId);
        sessionToUse = resolved || choicePayload.sessionId;
      } else {
        sessionToUse = ctx.injector.getActiveSession();
      }

      const sessionExists = await ctx.injector.checkSessionExists(sessionToUse);
      if (!sessionExists) {
        ctx.send(client.ws, {
          type: 'choice_sent',
          success: false,
          error: 'tmux_session_not_found',
          requestId,
        });
        return;
      }

      // A late tap on an old card must not answer whatever is on screen now:
      // re-read the pane and compare with the very box the client showed (its own
      // signature). Fail closed when the screen cannot be read.
      let selectedIndices = choicePayload.selectedIndices;
      let optionCount = choicePayload.optionCount;
      let expectAuq: string | undefined;
      let expectBox: string | undefined;
      const expect =
        typeof choicePayload.expectSignature === 'string' ? choicePayload.expectSignature : null;
      const isTrust = choicePayload.promptKind === 'trust';
      // Nothing but the user's own text: no label to look for.
      const labels =
        Array.isArray(choicePayload.selectedLabels) &&
        !(choicePayload.selectedLabels.length === 0 && choicePayload.otherText !== undefined)
          ? choicePayload.selectedLabels
          : null;
      // An app without signatures may still answer the start-up trust prompt: the
      // injector sends it to nothing else.
      if (!isTrust || expect) {
        let onScreen: TerminalChoicePrompt | null = null;
        let fallbackSig: string | null = null;
        try {
          const pane = await ctx.injector.captureTmuxPane(sessionToUse, BOX_CAPTURE_LINES, {
            ansi: true,
          });
          if (pane) {
            ctx.watcher.noteFooter?.(sessionToUse, pane);
            ctx.watcher.noteStartupPane?.(sessionToUse, pane);
            onScreen = ctx.watcher.onScreenChoiceFor?.(sessionToUse) ?? null;
            fallbackSig = ctx.watcher.transcriptPromptSignatureFor?.(sessionToUse) ?? null;
          }
        } catch {
          onScreen = null;
        }
        const seen = boxSignature(onScreen);
        // A client that saw only the transcript's version of an approval (no box known
        // yet) may answer it by label, when the box is for that very tool call.
        const same =
          !!expect &&
          !!seen &&
          (seen === expect ||
            (!!labels &&
              !onScreen!.autoMode &&
              !onScreen!.auq &&
              fallbackSig === expect &&
              !spent.has(`${sessionToUse}|${expect}`)));
        let why: string | null = null;
        if (!expect)
          why =
            'Not answered: this version of the app cannot say which prompt it shows. Update or reload the app, or answer in the terminal.';
        else if (unreadableSource(onScreen))
          why =
            'Not answered: the prompt in the terminal could not be read. Open the terminal to answer.';
        // Auto mode's confirmation goes by label only. "Submit" without one is the review's
        // button: on a question its index would pick a row.
        else if (
          !same ||
          (onScreen!.autoMode && !labels) ||
          (onScreen!.auq?.screen === 'question' &&
            choicePayload.submit === true &&
            !labels &&
            choicePayload.otherText === undefined)
        )
          why = 'Not answered: the prompt in the terminal changed or is gone. Nothing was pressed.';
        else if (labels) {
          const resolved = resolveChoiceLabels(labels, onScreen!.options);
          if (resolved) selectedIndices = resolved;
          else
            why = `Not answered: "${labels.join(', ')}" is not one of the choices in the terminal. Pick one of those shown now.`;
        }
        if (why) {
          console.log(
            `[CHOICE] stale prompt for "${sessionToUse}" (expected ${expect}, on screen ${seen ?? 'none'}${labels ? `, labels ${JSON.stringify(labels)}` : ''}); nothing sent`
          );
          ctx.send(client.ws, {
            type: 'choice_sent',
            success: false,
            error: 'stale_prompt',
            payload: { message: why },
            requestId,
          });
          return;
        }
        if (choicePayload.otherText === undefined) optionCount = onScreen!.options.length;
        // Checked again right before the first key: an answer may wait its turn, and a
        // box that closed meanwhile would leave the digit in the prompt box.
        if (onScreen!.auq) expectAuq = seen!;
        else if (onScreen!.kind !== 'trust') expectBox = seen!;
      }

      const result = await ctx.injector.sendChoiceDetailed(
        selectedIndices,
        optionCount,
        choicePayload.multiSelect,
        choicePayload.otherText,
        sessionToUse,
        // This request is the user's own tap (Herald and babysit have other paths).
        {
          answerTrust: true,
          ...(expectBox ? { expectBox } : {}),
          ...(isTrust ? { promptKind: 'trust' as const } : {}),
          ...(choicePayload.navigate === 'back' || choicePayload.navigate === 'next'
            ? { navigate: choicePayload.navigate }
            : {}),
          ...(choicePayload.submit === true ? { submit: true } : {}),
          ...(expectAuq ? { expectAuq } : {}),
        }
      );
      const success = result.ok;
      // A key went out, whatever it did: this card has had its answer.
      const pressed =
        success || result.error === 'choice_unclear' || result.error === 'choice_not_applied';
      if (pressed && expect) spent.add(`${sessionToUse}|${expect}`);

      ctx.send(client.ws, {
        type: 'choice_sent',
        success,
        error: result.ok ? undefined : choiceErrorCode(result.error),
        payload: result.ok
          ? result.outcome
            ? { outcome: result.outcome }
            : undefined
          : { message: result.message ?? 'Failed to send choice to session' },
        requestId,
      });

      // The live AskUserQuestion box changes on screen with no transcript write:
      // watch it so the chat follows (next question, review, gone).
      if (success) ctx.watcher.watchLiveChoice?.(sessionToUse);
      // Unclear: the box has a new identity now, so the card comes back as a new one.
      if (pressed && !success) {
        const pane = await ctx.injector.captureTmuxPane(sessionToUse, BOX_CAPTURE_LINES, {
          ansi: true,
        });
        if (pane) ctx.watcher.noteStartupPane?.(sessionToUse, pane);
      }
      // The answered box is gone: the next capture tells what (if anything) follows.
      if (success) ctx.watcher.clearPaneChoice?.(sessionToUse);
      // Acknowledge the TARGET session (not the daemon's active one). A box that is
      // still up stays notified: it must not push a second time.
      if (success) ctx.escalation.acknowledgeSession(sessionToUse);
    },

    async cancel_input(client, payload, requestId) {
      const cancelPayload = payload as
        | {
            clientMessageId: string;
            tmuxSessionName?: string;
            sessionId?: string;
          }
        | undefined;

      if (!cancelPayload?.clientMessageId) {
        ctx.send(client.ws, {
          type: 'cancel_input',
          success: false,
          error: 'No clientMessageId',
          requestId,
        });
        return;
      }

      let sessionToUse = cancelPayload.tmuxSessionName || undefined;
      if (!sessionToUse && cancelPayload.sessionId) {
        sessionToUse =
          ctx.watcher.getTmuxSessionForConversation(cancelPayload.sessionId) || undefined;
      }

      let removed = false;
      for (const [tmuxName, pending] of ctx.pendingSentMessages) {
        const idx = pending.findIndex((p) => p.clientMessageId === cancelPayload.clientMessageId);
        if (idx !== -1) {
          pending.splice(idx, 1);
          if (pending.length === 0) ctx.pendingSentMessages.delete(tmuxName);
          removed = true;
          sessionToUse = sessionToUse || tmuxName;
          console.log(
            `[CANCEL] Removed pending message ${cancelPayload.clientMessageId} from ${tmuxName}`
          );
          break;
        }
      }

      if (sessionToUse) {
        const stopped = await ctx.injector.cancelInputDetailed(sessionToUse);
        if (!stopped.ok) {
          ctx.send(client.ws, {
            type: 'cancel_input',
            success: false,
            error: stopped.code,
            payload: {
              removed,
              clientMessageId: cancelPayload.clientMessageId,
              message: stopped.message,
            },
            requestId,
          });
          return;
        }
        console.log(`[CANCEL] Sent Ctrl+C to tmux="${sessionToUse}"`);
      }

      ctx.send(client.ws, {
        type: 'cancel_input',
        success: true,
        payload: { removed, clientMessageId: cancelPayload.clientMessageId },
        requestId,
      });
    },

    async send_image(client, payload, requestId) {
      const imagePayload = payload as { base64: string; mimeType: string } | undefined;
      if (!imagePayload?.base64) {
        ctx.send(client.ws, {
          type: 'image_sent',
          success: false,
          error: 'Missing image data',
          requestId,
        });
        return;
      }

      try {
        const ext = imagePayload.mimeType === 'image/png' ? 'png' : 'jpg';
        const filename = `companion-${Date.now()}.${ext}`;
        const filepath = path.join(os.tmpdir(), filename);

        const buffer = Buffer.from(imagePayload.base64, 'base64');
        fs.writeFileSync(filepath, buffer);

        console.log(`Image saved to: ${filepath}`);

        const sent = await ctx.injector.sendInputDetailed(`Please look at this image: ${filepath}`);

        ctx.send(client.ws, {
          type: 'image_sent',
          success: sent.ok,
          payload: { filepath, ...(sent.ok ? {} : { message: sent.message }) },
          error: sendErrorCode(sent, 'Failed to send image path to session'),
          requestId,
        });
      } catch (err) {
        console.error('Error saving image:', err);
        ctx.send(client.ws, {
          type: 'image_sent',
          success: false,
          error: 'Failed to save image',
          requestId,
        });
      }
    },

    async upload_image(client, payload, requestId) {
      // Handles ANY file type (the request name is kept for compatibility).
      const uploadPayload = payload as
        | {
            base64: string;
            mimeType?: string;
            filename?: string;
          }
        | undefined;
      if (!uploadPayload?.base64) {
        ctx.send(client.ws, {
          type: 'image_uploaded',
          success: false,
          error: 'Missing file data',
          requestId,
        });
        return;
      }

      try {
        const buffer = Buffer.from(uploadPayload.base64, 'base64');

        // Enforce the size cap on the decoded buffer; do not write if oversized.
        if (buffer.length > MAX_ATTACHMENT_FILE_SIZE_BYTES) {
          const maxMb = Math.round(MAX_ATTACHMENT_FILE_SIZE_BYTES / (1024 * 1024));
          ctx.send(client.ws, {
            type: 'image_uploaded',
            success: false,
            error: `Attachment exceeds maximum size of ${maxMb} MB`,
            requestId,
          });
          return;
        }

        const safeName = sanitizeFilename(uploadPayload.filename || '');

        // Derive the on-disk extension: prefer the real extension from the
        // (sanitized) filename, fall back to a mimeType mapping, default .bin.
        let ext = path.extname(safeName).toLowerCase();
        if (!ext) {
          ext = (uploadPayload.mimeType && MIME_EXTENSION_MAP[uploadPayload.mimeType]) || '.bin';
        }

        const isImage = isImageAttachment(uploadPayload.mimeType, ext);

        // Build a final on-disk name: companion-<ts>-<safeName>, ensuring it
        // carries the derived extension even if the supplied name lacked one.
        let onDiskName = safeName;
        if (!onDiskName) {
          onDiskName = `file${ext}`;
        } else if (!path.extname(onDiskName)) {
          onDiskName = `${onDiskName}${ext}`;
        }
        const filename = `companion-${Date.now()}-${onDiskName}`;
        const filepath = path.join(os.tmpdir(), filename);

        fs.writeFileSync(filepath, buffer);

        console.log(`Attachment uploaded to: ${filepath} (isImage=${isImage})`);

        ctx.send(client.ws, {
          type: 'image_uploaded',
          success: true,
          payload: { filepath, isImage },
          requestId,
        });
      } catch (err) {
        console.error('Error uploading attachment:', err);
        ctx.send(client.ws, {
          type: 'image_uploaded',
          success: false,
          error: 'Failed to save attachment',
          requestId,
        });
      }
    },

    async send_with_images(client, payload, requestId) {
      const msgPayload = payload as
        | {
            imagePaths: string[];
            message: string;
            tmuxSessionName?: string;
            sessionId?: string;
          }
        | undefined;

      if (!msgPayload) {
        ctx.send(client.ws, {
          type: 'message_sent',
          success: false,
          error: 'Missing payload',
          requestId,
        });
        return;
      }

      const parts: string[] = [];

      if (msgPayload.imagePaths && msgPayload.imagePaths.length > 0) {
        for (const attPath of msgPayload.imagePaths) {
          const ext = path.extname(attPath).toLowerCase();
          if (IMAGE_EXTENSIONS.has(ext)) {
            // Images keep the exact existing marker format (unchanged behavior).
            parts.push(`[image: ${attPath}]`);
          } else {
            // Non-image files: instruct claude to read the file from disk.
            // We use this explicit-instruction form rather than the Claude Code
            // `@<path>` file-mention because `@` can trigger tmux send-keys
            // autocomplete issues. NOTE: this still needs LIVE verification that
            // claude actually reads the file given this phrasing.
            parts.push(`Read the attached file at ${attPath}`);
          }
        }
      }

      if (msgPayload.message && msgPayload.message.trim()) {
        parts.push(msgPayload.message.trim());
      }

      const combinedMessage = parts.join(' ');

      if (!combinedMessage) {
        ctx.send(client.ws, {
          type: 'message_sent',
          success: false,
          error: 'No content to send',
          requestId,
        });
        return;
      }

      let sessionToUse: string;
      if (msgPayload.tmuxSessionName) {
        sessionToUse = msgPayload.tmuxSessionName;
      } else if (msgPayload.sessionId) {
        const resolved = await resolveTmuxSession(ctx, msgPayload.sessionId);
        sessionToUse = resolved || msgPayload.sessionId;
      } else {
        sessionToUse = ctx.injector.getActiveSession();
      }

      const sessionExists = await ctx.injector.checkSessionExists(sessionToUse);

      if (!sessionExists) {
        const savedConfig = ctx.tmuxSessionConfigs.get(sessionToUse);

        ctx.send(client.ws, {
          type: 'message_sent',
          success: false,
          error: 'tmux_session_not_found',
          payload: {
            sessionName: sessionToUse,
            canRecreate: !!savedConfig,
            savedConfig: savedConfig
              ? {
                  name: savedConfig.name,
                  workingDir: savedConfig.workingDir,
                }
              : undefined,
          },
          requestId,
        });
        return;
      }

      const sendResult = await ctx.injector.sendInputDetailed(combinedMessage, sessionToUse);
      const success = sendResult.ok;
      ctx.send(client.ws, {
        type: 'message_sent',
        success,
        error: sendResult.ok ? undefined : sendErrorCode(sendResult, 'Failed to send message'),
        ...(sendResult.ok ? {} : { payload: { message: sendResult.message } }),
        requestId,
      });

      // Acknowledge the TARGET session (not the daemon's active one).
      ctx.escalation.acknowledgeSession(sessionToUse);
    },

    async send_feedback(client, payload, requestId) {
      const fbPayload = payload as { key: string; sessionId?: string } | undefined;
      const feedbackKey = fbPayload?.key;
      if (!feedbackKey || !['0', '1', '2', '3'].includes(feedbackKey)) {
        ctx.send(client.ws, {
          type: 'feedback_sent',
          success: false,
          error: 'Invalid feedback key. Must be "0", "1", "2", or "3".',
          requestId,
        });
        return;
      }

      const feedbackSessionId =
        fbPayload?.sessionId || client.subscribedSessionId || ctx.watcher.getActiveSessionId();

      try {
        // Its digit would answer a box that came up meanwhile ("1" = Yes).
        const name = feedbackSessionId || ctx.injector.getActiveSession();
        const pane = await ctx.injector.captureTmuxPane(name, BOX_CAPTURE_LINES, { ansi: true });
        if (!pane || ctx.watcher.agentFor(name).terminal.detectActiveChoicePrompt(pane)) {
          ctx.send(client.ws, {
            type: 'feedback_sent',
            success: false,
            error: 'Not sent: the feedback question is no longer on screen.',
            requestId,
          });
          return;
        }
        await ctx.injector.sendKeypress(feedbackKey, feedbackSessionId || undefined);
        ctx.watcher.clearFeedbackPrompt();
        ctx.send(client.ws, {
          type: 'feedback_sent',
          success: true,
          requestId,
        });
        if (feedbackSessionId) {
          ctx.broadcast(
            'status_change',
            {
              sessionId: feedbackSessionId,
              isWaitingForInput: false,
              currentActivity: undefined,
              lastMessage: undefined,
              feedbackPrompt: undefined,
            },
            feedbackSessionId
          );
        }
      } catch (err) {
        ctx.send(client.ws, {
          type: 'feedback_sent',
          success: false,
          error: `Failed to send feedback: ${err}`,
          requestId,
        });
      }
    },
  };
}
