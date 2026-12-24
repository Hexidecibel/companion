// --- theme protocol v1 ---
/**
 * "Describe it": a sentence becomes three themes, made by the model Herald is
 * configured with. Mirrored byte for byte by web/src/types/theme.ts.
 *
 * Requests, each answered with a response of the same type:
 * `theme_status` {} -> ThemeMakerStatus;
 * `theme_generate` (ThemeGenerateRequest) -> ThemeGenerateResponse;
 * `theme_cancel` {} -> {}: stops this client's own request.
 * Failures carry `payload: ThemeFailure` and a sentence for the user in `error`.
 * A daemon from before this answers "Unknown message type".
 *
 * Themes travel as `unknown` on purpose: both sides run validateSpec.
 */

/** Longest description, in characters. */
export const MAX_THEME_PROMPT = 300;
/** Most themes in `avoid`. */
export const MAX_THEME_AVOID = 9;

export type ThemeErrorCode =
  /** Herald is switched off on this daemon. */
  | 'off'
  /** Herald has no working AI provider configured. */
  | 'no_provider'
  /** Herald's monthly budget is used up. */
  | 'budget'
  /** The provider cannot be reached or refuses. */
  | 'offline'
  | 'empty'
  | 'too_long'
  /** One request at a time per daemon. */
  | 'busy'
  /** Too many this hour; see retryAfterMs. */
  | 'rate_limited'
  | 'timeout'
  | 'cancelled'
  /** The model declined. */
  | 'refused'
  /** The model answered twice without one usable theme. */
  | 'bad_answer'
  | 'failed';

export interface ThemeFailure {
  code: ThemeErrorCode;
  /** rate_limited: when the next request is possible. */
  retryAfterMs?: number;
}

export interface ThemeMakerStatus {
  available: boolean;
  /** Why not, when it is not. */
  code?: ThemeErrorCode;
  message?: string;
  /** Who the description is sent to ("Anthropic", or the host of a local server). */
  provider?: string;
  model?: string;
}

export interface ThemeGenerateRequest {
  /** What the user wrote. */
  prompt: string;
  /** Start from this theme (a ThemeSpec) and change it as described. */
  base?: unknown;
  /** Themes already shown (ThemeSpecs): make others. */
  avoid?: unknown[];
}

export interface ThemeGenerateResponse {
  /** One to three ThemeSpecs. The app fills up to three without another call. */
  themes: unknown[];
}
// --- end theme protocol ---
