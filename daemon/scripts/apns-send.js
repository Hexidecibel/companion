#!/usr/bin/env node
/**
 * apns-send: check the APNs (iOS push) config against Apple, without the daemon.
 * Uses the same code as the daemon (dist/apns.js; run `npm run build` first).
 *
 * The APNS_* env must be loaded, e.g.:
 *   set -a; . ~/.companion/herald.env; set +a        (after bin/companion install-secrets)
 *   eval "$(~/local/src/cush-tools/bin/inject --manifest .cush-secrets --env --no-prompt)"
 *
 *   node scripts/apns-send.js --check
 *       Sends to a made-up device token. No device is involved: Apple answers
 *       BadDeviceToken (on both hosts) when the key / team / topic are accepted,
 *       or InvalidProviderToken / TopicDisallowed / ... when they are not.
 *   node scripts/apns-send.js --token <hex> [--env production|sandbox] [--title T] [--body B]
 *       Sends one real test notification to that device token.
 *
 * Never prints key material; device tokens are shortened. Refuses to run with
 * COMPANION_SANDBOX=1.
 */

'use strict';

const path = require('path');

function usage(code) {
  console.log(
    'Usage: node scripts/apns-send.js --check\n' +
      '       node scripts/apns-send.js --token <hex> [--env production|sandbox] [--title T] [--body B]'
  );
  process.exit(code);
}

function parseArgs(argv) {
  const out = {
    check: false,
    token: null,
    env: 'production',
    title: 'Companion test',
    body: 'APNs test from apns-send.js',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') out.check = true;
    else if (a === '--token') out.token = argv[++i];
    else if (a === '--env') out.env = argv[++i];
    else if (a === '--title') out.title = argv[++i];
    else if (a === '--body') out.body = argv[++i];
    else if (a === '-h' || a === '--help') usage(0);
    else {
      console.error(`Unknown argument: ${a}`);
      usage(2);
    }
  }
  if (out.check === !!out.token) usage(2);
  if (out.env !== 'production' && out.env !== 'sandbox') usage(2);
  if (out.token && !/^[0-9a-f]{64,200}$/i.test(out.token)) {
    console.error('--token must be the hex APNs device token');
    process.exit(2);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (process.env.COMPANION_SANDBOX === '1') {
    console.error('apns-send: refusing to run with COMPANION_SANDBOX=1');
    process.exit(2);
  }
  let apns;
  try {
    apns = require(path.join(__dirname, '..', 'dist', 'apns.js'));
  } catch {
    console.error('apns-send: dist/apns.js not found; run `npm run build` in daemon/ first');
    process.exit(2);
  }
  const config = apns.apnsConfigFromEnv(process.env, (l) => console.error(l));
  if (!config) process.exit(1);
  console.log(`APNs config: key id ${config.keyId}, team ${config.teamId}, topic ${config.topic}`);

  const sender = new apns.ApnsSender(config);
  try {
    if (args.check) {
      // 32 random bytes: not a real device token. Apple checks the provider
      // token and topic first, so BadDeviceToken means they were accepted.
      const fake = require('crypto').randomBytes(32).toString('hex');
      let prodOk = false;
      for (const env of ['production', 'sandbox']) {
        const r = await sender.sendOnce(fake, env, { title: 'check', body: 'check' });
        const ok = r.reason === 'BadDeviceToken';
        if (env === 'production') prodOk = ok;
        const what =
          env === 'production'
            ? 'TestFlight / App Store builds'
            : 'development builds (/ios, Xcode)';
        console.log(
          ok
            ? `OK       ${env}: key, team and topic accepted (${what} can be reached)`
            : `NOT OK   ${env}: ${r.status || 'no response'} ${r.reason || ''} (${what} cannot be reached)`
        );
      }
      // Production is what shipped builds use; sandbox is optional.
      process.exitCode = prodOk ? 0 : 1;
    } else {
      const r = await sender.deliver(args.token, args.env, { title: args.title, body: args.body });
      console.log(
        `${r.outcome} via ${r.env}${r.envChanged ? ' (env corrected)' : ''}: ${r.status || 'no response'} ${r.reason || ''}`
      );
      process.exitCode = r.outcome === 'sent' ? 0 : 1;
    }
  } finally {
    sender.close();
  }
}

main().catch((err) => {
  console.error('apns-send:', err && err.message ? err.message : err);
  process.exit(1);
});
