import * as path from 'path';

/** The launchd label of the user service (macOS). */
export const LAUNCHD_LABEL = 'com.companion.daemon';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * launchd starts services with only /usr/bin:/bin:/usr/sbin:/sbin, where a Homebrew tmux or
 * the claude command are not found. So: the PATH of the shell that installs the service, then
 * the usual places.
 */
export function launchdPath(home: string, nodePath: string, shellPath: string | undefined): string {
  const dirs = [
    ...(shellPath ?? '').split(':'),
    path.posix.dirname(nodePath),
    path.posix.join(home, '.local/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ];
  return [...new Set(dirs.filter((d) => d.startsWith('/')))].join(':');
}

export function launchdPlist(o: {
  nodePath: string;
  daemonEntry: string;
  logPath: string;
  home: string;
  env: NodeJS.ProcessEnv;
}): string {
  const env = {
    PATH: launchdPath(o.home, o.nodePath, o.env.PATH),
    // Without a UTF-8 locale tmux replaces the box characters the daemon reads.
    LANG: /utf-?8/i.test(o.env.LANG ?? '') ? o.env.LANG! : 'en_US.UTF-8',
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(o.nodePath)}</string>
    <string>${xml(o.daemonEntry)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env)
  .map(([k, v]) => `    <key>${k}</key>\n    <string>${xml(v)}</string>`)
  .join('\n')}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(o.logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(o.logPath)}</string>
</dict>
</plist>`;
}
