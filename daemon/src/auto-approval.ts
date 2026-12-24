import { InputInjector } from './input-injector';
import { TmuxManager } from './tmux-manager';
import {
  APPROVAL_SEND_DELAY_MS,
  AUTO_APPROVAL_MAX_TRACKED_IDS,
  BOX_CAPTURE_LINES,
} from './constants';
import { BoundedSet } from './utils';
import { defaultAgent } from './agents';
import { normalizeChoice } from './pending-prompt';
import { toolsForBox } from './agents/claude/approval-box';

/** Captures to wait for the box: the transcript shows the tool before it is drawn. */
const BOX_TRIES = 10;

/** Refused after a key went out. */
const isPressed = (error: string | undefined) =>
  error === 'choice_not_applied' || error === 'choice_unclear';

export interface AutoApprovalDeps {
  /** Tools configured for auto-approval in config */
  autoApproveTools: string[];
  /** Returns true if the given session has client-toggled auto-approve */
  isSessionAutoApproveEnabled: (sessionId: string) => boolean;
  /** Injector for sending input to tmux */
  injector: InputInjector;
}

export class AutoApprovalService {
  private approvedToolIds: BoundedSet<string>;
  private deps: AutoApprovalDeps;
  /** Boxes that got a key nobody can tell the effect of. */
  private unclear = new BoundedSet<string>(AUTO_APPROVAL_MAX_TRACKED_IDS);

  constructor(deps: AutoApprovalDeps) {
    this.deps = deps;
    this.approvedToolIds = new BoundedSet<string>(AUTO_APPROVAL_MAX_TRACKED_IDS);
    console.log(
      `Auto-approve tools from config: ${deps.autoApproveTools.length > 0 ? deps.autoApproveTools.join(', ') : '(none - client toggle only)'}`
    );
  }

  /**
   * Handle a pending-approval event from the watcher.
   * Checks config and per-session toggle, deduplicates by tool ID,
   * then answers "Yes" in the approval box on screen.
   */
  async handlePendingApproval(
    sessionId: string,
    projectPath: string | undefined,
    tools: Array<{ name: string; id: string }>
  ): Promise<void> {
    // Check per-session toggle OR config-level tools
    const sessionEnabled = this.deps.isSessionAutoApproveEnabled(sessionId);
    if (this.deps.autoApproveTools.length === 0 && !sessionEnabled) {
      return;
    }

    // Only approve tools in the config list OR if the session toggle is on
    const autoApprovable = tools.filter((tool) => {
      if (this.deps.autoApproveTools.includes(tool.name)) return true;
      if (sessionEnabled) return true;
      return false;
    });

    if (autoApprovable.length === 0) {
      console.log(
        `[AUTO-APPROVE] No auto-approvable tools in: [${tools.map((t) => t.name).join(', ')}]`
      );
      return;
    }

    // Dedup by tool IDs — each unique tool use ID gets approved exactly once.
    const unapproved = autoApprovable.filter((t) => !this.approvedToolIds.has(t.id));
    if (unapproved.length === 0) {
      console.log(
        `[AUTO-APPROVE] Dedup: all tool IDs already approved [${autoApprovable.map((t) => t.name).join(', ')}]`
      );
      return;
    }

    // Mark all tool IDs as approved before sending
    for (const t of autoApprovable) {
      this.approvedToolIds.add(t.id);
    }

    // Resolve tmux session target
    let targetTmuxSession: string | undefined = sessionId;
    if (!targetTmuxSession && projectPath) {
      const tmux = new TmuxManager('companion');
      const tmuxSessions = await tmux.listSessions();
      const normalizedPath = projectPath.replace(/\/+$/, '');
      const match = tmuxSessions.find(
        (ts) =>
          ts.workingDir === projectPath || ts.workingDir?.replace(/\/+$/, '') === normalizedPath
      );
      if (match) {
        targetTmuxSession = match.name;
      }
    }

    const target = targetTmuxSession || undefined;
    console.log(
      `[AUTO-APPROVE] Approving [${autoApprovable.map((t) => t.name).join(', ')}] -> tmux="${target || 'active'}" (session: ${sessionId.substring(0, 8)})`
    );

    try {
      // The box may be for any pending tool, or a subagent's: with the session's own
      // switch on every tool is approved, else only one on the list.
      const allowed = sessionEnabled ? null : new Set(this.deps.autoApproveTools);
      if (await this.verifyAndSendApproval(target, allowed, tools)) return;
    } catch (err) {
      console.error(`[AUTO-APPROVE] Error: ${err}`);
    }
    // Not answered: the next event for these tools may try again.
    for (const t of autoApprovable) this.approvedToolIds.delete(t.id);
  }

  /**
   * A box appeared. Claude Code 2.1.358 writes a call to the transcript only when its
   * box is answered, so usually nothing else tells. The box itself has to name a tool
   * on the list; with the session's switch on, any is approved.
   */
  async handleBox(sessionId: string): Promise<boolean> {
    const all = this.deps.isSessionAutoApproveEnabled(sessionId);
    if (!all && this.deps.autoApproveTools.length === 0) return false;
    if (this.deps.injector.agentFor(sessionId).terminal.requiresLiveChoiceBox) return false;
    try {
      const allowed = all ? null : new Set(this.deps.autoApproveTools);
      return await this.verifyAndSendApproval(sessionId, allowed, []);
    } catch (err) {
      console.error(`[AUTO-APPROVE] Error: ${err}`);
      return false;
    }
  }

  /**
   * Answer the approval box once a capture shows one, else send nothing: typed
   * text would land in whatever is there. False = not answered.
   */
  private async verifyAndSendApproval(
    target: string | undefined,
    /** Tools it may approve; null = any. */
    allowed: Set<string> | null,
    pending: Array<{ name: string; id: string }>
  ): Promise<boolean> {
    const { injector } = this.deps;
    const agent = target ? injector.agentFor(target) : defaultAgent();
    if (agent.terminal.requiresLiveChoiceBox) {
      // Codex: sendChoice itself refuses without a live box. The rollout shows
      // the request a moment before the box is drawn. The box does not name its tool.
      if (allowed && pending.some((t) => !allowed.has(t.name))) {
        console.log('[AUTO-APPROVE] Another tool is pending too; left to the user');
        return false;
      }
      let r = await injector.sendChoiceDetailed([0], 2, false, undefined, target);
      // Only when nothing was pressed.
      if (!r.ok && !isPressed(r.error)) {
        await new Promise((resolve) => setTimeout(resolve, APPROVAL_SEND_DELAY_MS));
        r = await injector.sendChoiceDetailed([0], 2, false, undefined, target);
      }
      const ok = r.ok || isPressed(r.error);
      console.log(
        `[AUTO-APPROVE] ${ok ? 'Sent' : 'Could not send'} option 1 to ${agent.displayName}`
      );
      return ok;
    }

    for (let i = 0; i < BOX_TRIES; i++) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, APPROVAL_SEND_DELAY_MS));
      const pane = await injector.captureTmuxPane(target, BOX_CAPTURE_LINES, { ansi: true });
      const seen = pane ? agent.terminal.detectActiveChoicePrompt(pane) : null;
      const choice = seen && target ? injector.boxes.observe(target, seen, pane) : seen;
      if (!choice) continue;
      const episode = `${target}|${choice.appearance?.episode}`;
      if (this.unclear.has(episode)) return true;
      const yes = choice.options.findIndex((o) => o.label === 'Yes');
      const box = normalizeChoice(choice);
      if (
        !box ||
        !choice.approval ||
        choice.autoMode ||
        choice.auq ||
        choice.kind === 'trust' ||
        yes < 0 ||
        !agent.terminal.approvalPromptRe.test(choice.question)
      ) {
        console.log('[AUTO-APPROVE] The box on screen is no ordinary approval; left to the user');
        return false;
      }
      if (allowed && !toolsForBox(choice.approval).some((t) => allowed.has(t))) {
        console.log(
          `[AUTO-APPROVE] The box on screen ("${choice.approval.title}") does not name a tool on the list for certain; left to the user`
        );
        return false;
      }
      const sent = await injector.sendChoiceDetailed(
        [yes],
        choice.options.length,
        false,
        undefined,
        target,
        { expectBox: box.signature, partlyHidden: true }
      );
      if (sent.ok) {
        console.log('[AUTO-APPROVE] Answered "Yes"');
        return true;
      }
      if (isPressed(sent.error)) {
        // The key was pressed, whatever came of it: never press it again.
        this.unclear.add(episode);
        console.log(`[AUTO-APPROVE] ${sent.message} Left to the user`);
        return true;
      }
    }
    console.log('[AUTO-APPROVE] No approval box on screen, nothing sent');
    return false;
  }
}
