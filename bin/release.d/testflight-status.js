// Run through bin/testflight-status. Read-only App Store Connect report.
const crypto = require('crypto');

const BUNDLE_ID = 'com.hexidecibel.companion';
const { APPLE_API_KEY_B64, APPLE_API_KEY_ID, APPLE_API_ISSUER, N, WAIT_BUILD, SINCE } = process.env;
const WAIT_MS = 20 * 60 * 1000;
const POLL_MS = 15 * 1000;

function token() {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${enc({ alg: 'ES256', kid: APPLE_API_KEY_ID, typ: 'JWT' })}.${enc({
    iss: APPLE_API_ISSUER, iat: now, exp: now + 600, aud: 'appstoreconnect-v1',
  })}`;
  const sig = crypto.sign('sha256', Buffer.from(body), {
    key: Buffer.from(APPLE_API_KEY_B64, 'base64').toString(), dsaEncoding: 'ieee-p1363',
  });
  return `${body}.${sig.toString('base64url')}`;
}

async function get(path) {
  const r = await fetch(`https://api.appstoreconnect.apple.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${token()}` }, signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path}: ${r.status} ${(j.errors || []).map((e) => e.detail).join('; ')}`);
  return j;
}
const soft = (p) => p.catch((e) => { console.log(`  (${e.message})`); return { data: [] }; });

const uploadedAt = (u) => Date.parse(u.attributes.uploadedDate || '') || 0;
function printUpload(u) {
  const a = u.attributes;
  console.log(`  ${a.cfBundleShortVersionString} (${a.cfBundleVersion}) ${a.uploadedDate} state=${a.state?.state}`);
  for (const kind of ['errors', 'warnings']) {
    for (const m of a.state?.[kind] || []) console.log(`    ${kind.slice(0, -1)} ${m.code}: ${m.description}`);
  }
}

// Apple validates again after the upload; a rejected upload never becomes a build.
async function waitForBuild(app) {
  const deadline = Date.now() + WAIT_MS;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const ups = await get(`apps/${app.id}/buildUploads?filter[cfBundleVersion]=${WAIT_BUILD}&limit=50`);
      const up = ups.data
        .filter((u) => uploadedAt(u) >= Number(SINCE) * 1000)
        .sort((x, y) => uploadedAt(y) - uploadedAt(x))[0];
      let state = up?.attributes.state?.state || 'not listed yet';
      if (state === 'FAILED') {
        printUpload(up);
        throw Object.assign(new Error(`Apple rejected build ${WAIT_BUILD}`), { rejected: true });
      }
      if (state === 'COMPLETE') {
        const b = (await get(`builds?filter[app]=${app.id}&filter[version]=${WAIT_BUILD}&limit=1`)).data[0];
        const ps = b?.attributes.processingState;
        if (ps === 'VALID') { printUpload(up); console.log(`build ${WAIT_BUILD} is on TestFlight`); return; }
        if (ps === 'FAILED' || ps === 'INVALID') {
          throw Object.assign(new Error(`build ${WAIT_BUILD} is ${ps}`), { rejected: true });
        }
        state = `COMPLETE, build ${ps || 'not listed yet'}`;
      }
      if (state !== last) console.log(`build ${WAIT_BUILD}: ${state}`);
      last = state;
    } catch (e) {
      if (e.rejected) throw e;
      console.log(`  (${e.message}; retrying)`);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`no verdict from Apple on build ${WAIT_BUILD} after ${WAIT_MS / 60000} min`);
}

(async () => {
  const app = (await get(`apps?filter[bundleId]=${BUNDLE_ID}`)).data[0];
  if (!app) throw new Error(`no app ${BUNDLE_ID}`);
  console.log(`app ${app.attributes.name} (${app.id})`);
  if (WAIT_BUILD) return waitForBuild(app);

  console.log('\ntester groups:');
  for (const g of (await soft(get(`apps/${app.id}/betaGroups`))).data) {
    const a = g.attributes;
    const t = await soft(get(`betaGroups/${g.id}/betaTesters?limit=50`));
    const states = t.data.map((x) => x.attributes.state || x.attributes.inviteType);
    console.log(`  ${a.name}: internal=${a.isInternalGroup} allBuilds=${a.hasAccessToAllBuilds} testers=${t.data.length} [${states}]`);
  }

  console.log('\nnewest builds:');
  const builds = await get(`builds?filter[app]=${app.id}&sort=-uploadedDate&limit=${N}`);
  for (const b of builds.data) {
    const a = b.attributes;
    const d = await soft(get(`builds/${b.id}/buildBetaDetail`));
    const p = await soft(get(`builds/${b.id}/preReleaseVersion`));
    const s = d.data.attributes || {};
    console.log(`  ${p.data.attributes?.version} (${a.version}) ${a.uploadedDate} processing=${a.processingState} expired=${a.expired} minOS=${a.minOsVersion} encryption=${a.usesNonExemptEncryption} internal=${s.internalBuildState} external=${s.externalBuildState}`);
  }

  // Uploads Apple rejected during processing never become a build: list them too.
  console.log('\nnewest uploads:');
  const ups = await soft(get(`apps/${app.id}/buildUploads?sort=-uploadedDate&limit=200`));
  ups.data.filter(uploadedAt).filter((u) => u.attributes.state?.state !== 'AWAITING_UPLOAD')
    .sort((x, y) => uploadedAt(y) - uploadedAt(x)).slice(0, Number(N)).forEach(printUpload);
})().catch((e) => { console.error(e.message); process.exit(1); });
