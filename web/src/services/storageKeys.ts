// Centralized localStorage key constants
// All localStorage keys should be defined here to prevent typos and duplication

// Static keys
export const SERVERS_KEY = 'companion_servers';
/** The first-run setup wizard was dismissed on this device (it will not open by itself again). */
export const SETUP_DISMISSED_KEY = 'companion_setup_dismissed';
export const FONT_SCALE_KEY = 'companion_font_scale';
export const THEME_KEY = 'companion_theme';
/** The chosen compiled theme as JSON (themes/spec.ts); companion_theme holds its id. */
export const THEME_SPEC_KEY = 'companion_theme_spec';
/** Its compiled variables, for the first-paint script in index.html. Made again when missing. */
export const THEME_CACHE_KEY = 'companion_theme_cache';
/** Kept themes ("Yours"): a list of full specs (themes/kept.ts). */
export const KEPT_THEMES_KEY = 'companion_themes_kept';
/** "New look every day" (themes/daily.ts), and when the app was last in use. */
export const DAILY_THEME_KEY = 'companion_theme_daily';
export const LAST_SEEN_KEY = 'companion_last_seen';
/** Living backgrounds (themes/sceneGuard.ts): one is starting right now; and they are paused because a start never ended. */
export const SCENE_START_KEY = 'companion_scene_start';
export const SCENES_PAUSED_KEY = 'companion_scenes_paused';
/** Aurora flair level: 'off' | 'subtle' | 'full' (default full). */
export const FLAIR_KEY = 'companion_flair';
export const OPEN_FILES_KEY = 'companion_open_files';
export const DEVICE_ID_KEY = 'companion_device_id';
export const BROWSER_NOTIFICATIONS_KEY = 'companion_browser_notifications';
export const RECENT_DIRS_KEY = 'companion_recent_dirs';
export const HISTORY_KEY = 'companion_history';
export const AUTO_APPROVE_KEY = 'companion_auto_approve_sessions';
export const SIDEBAR_WIDTH_KEY = 'companion_sidebar_width';
export const SPLIT_RATIO_KEY = 'companion_split_ratio';
/** Most-recently-viewed sessions (Ctrl+Tab switcher). */
export const SESSION_MRU_KEY = 'companion_session_mru';
/** Order of the Active list (services/missionOrder.ts). */
export const ACTIVE_ORDER_KEY = 'companion_active_order';
/** Before Active / Others: the order of all sessions. Only read, to start the Active order from. */
export const LEGACY_MISSION_ORDER_KEY = 'companion_mission_order';
/** Sessions the user pinned to Active, and when Active ones were last used here (services/activeStore.ts). */
export const PINNED_SESSIONS_KEY = 'companion_pinned_sessions';
export const SESSIONS_USED_KEY = 'companion_sessions_used';
/** "Others" is unfolded: '1'. */
export const OTHERS_OPEN_KEY = 'companion_others_open';

// Dynamic key builders
export function bookmarksKey(serverId: string): string {
  return `companion_bookmarks:${serverId}`;
}

export function hideToolsKey(sessionId: string): string {
  return `hideTools:${sessionId}`;
}

export function crmCommentsKey(sessionId: string): string {
  return `crm-comments:${sessionId}`;
}
