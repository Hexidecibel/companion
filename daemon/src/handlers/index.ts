import { HandlerContext, MessageHandler } from '../handler-context';
import { registerNotificationHandlers } from './notifications';
import { registerSkillHandlers } from './skills';
import { registerWorkgroupHandlers } from './workgroups';
import { registerFileHandlers } from './files';
import { registerTmuxHandlers } from './tmux';
import { registerInputHandlers } from './input';
import { registerSessionHandlers } from './session';
import { registerMetricsHandlers } from './metrics';
import { registerRemoteHandlers } from './remote';
import { registerConciergeHandlers } from './concierge';
import { registerHeraldHandlers } from './herald';
import { registerReviewHandlers } from './review';
import { registerStuckHandlers } from './stuck';
import { registerSubagentHandlers } from './subagents';
import { registerProfileHandlers } from './profiles';
import { registerProjectDirHandlers } from './project-dirs';
import { registerThreadHandlers } from './threads';
import { registerConnectionHandlers } from './connection';
import { registerModelHandlers } from './model';
import { registerPermissionModeHandlers } from './permission-mode';
import { registerThemeHandlers } from './theme';
import { wrapInteractionHandlers } from './interaction';

export function registerAllHandlers(ctx: HandlerContext): Map<string, MessageHandler> {
  const handlers = new Map<string, MessageHandler>();
  const modules = [
    registerNotificationHandlers(ctx),
    registerSkillHandlers(ctx),
    registerWorkgroupHandlers(ctx),
    registerFileHandlers(ctx),
    registerTmuxHandlers(ctx),
    registerInputHandlers(ctx),
    registerSessionHandlers(ctx),
    registerMetricsHandlers(ctx),
    registerRemoteHandlers(ctx),
    registerConciergeHandlers(ctx),
    registerHeraldHandlers(ctx),
    registerReviewHandlers(ctx),
    registerStuckHandlers(ctx),
    registerSubagentHandlers(ctx),
    registerProfileHandlers(ctx),
    registerProjectDirHandlers(ctx),
    registerThreadHandlers(ctx),
    registerConnectionHandlers(ctx),
    registerModelHandlers(ctx),
    registerPermissionModeHandlers(ctx),
    registerThemeHandlers(ctx),
  ];
  for (const mod of modules) {
    for (const [type, handler] of Object.entries(mod)) {
      handlers.set(type, handler);
    }
  }
  wrapInteractionHandlers(handlers, ctx);
  return handlers;
}
