/**
 * What a live Claude session signs in with, from its process environment
 * (presence of the auth variables only) and its profile. Claude Code prefers
 * an API key in the environment over the stored claude.ai login, so a key that
 * leaked in from somewhere silently turns connectors off and bills the key.
 *
 * Disk facts (login present, variable names the profile sets) are cached per
 * profile, so the cost does not grow with the number of sessions.
 */
import type { SessionAuth } from './protocol';
import {
  API_KEY_VARS,
  SUBSCRIPTION_TOKEN_VAR,
  type AgentProfile,
  type ProfileRegistry,
} from './registry';

const KEY_VARS = API_KEY_VARS.claude.filter((k) => k !== SUBSCRIPTION_TOKEN_VAR);
const FACTS_TTL_MS = 30_000;

/** Pure decision; undefined = unknown. */
export function sessionAuthOf(
  vars: Record<string, string>,
  profile: { login: boolean; envKeys: readonly string[] }
): SessionAuth | undefined {
  const login = profile.login || !!vars[SUBSCRIPTION_TOKEN_VAR];
  const keys = KEY_VARS.filter((k) => vars[k]);
  if (keys.length === 0) return login ? { source: 'login' } : undefined;
  const uninvited = keys.some((k) => !profile.envKeys.includes(k));
  return { source: 'api_key', ...(login && uninvited ? { overridesLogin: true } : {}) };
}

export class SessionAuthResolver {
  private facts = new Map<string, { at: number; login: boolean; envKeys: string[] }>();

  constructor(
    private readonly profiles: Pick<ProfileRegistry, 'envKeys' | 'loginState' | 'on'>,
    private readonly now: () => number = Date.now
  ) {
    profiles.on('changed', () => this.facts.clear());
  }

  /** `vars` null = the process environment could not be read. */
  async resolve(
    profile: AgentProfile,
    vars: Record<string, string> | null
  ): Promise<SessionAuth | undefined> {
    if (!vars || profile.agent !== 'claude') return undefined;
    let f = this.facts.get(profile.id);
    if (!f || this.now() - f.at >= FACTS_TTL_MS) {
      const envKeys = await this.profiles.envKeys(profile);
      const login = (await this.profiles.loginState(profile, envKeys)) === 'logged_in';
      f = { at: this.now(), login, envKeys };
      this.facts.set(profile.id, f);
    }
    return sessionAuthOf(vars, f);
  }
}
