#!/usr/bin/env node
/**
 * theme-probe: real descriptions through theme_generate on the throwaway probe
 * instance (bin/herald-sandbox --instance probe start, port 9888). Costs real
 * money: about half a cent per call on Haiku. Counts the calls from Herald's
 * own meter and never goes over --max.
 *
 *   node scripts/theme-probe.js --out <file.json> [--max 5] "Rainy Tokyo at night" ...
 *
 * Writes [{ description, ms, themes | error, code }], added to what is in the file.
 * bin/theme-shots --sheet <out.png> --described <file.json> makes a picture of it.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');

const args = process.argv.slice(2);
const take = (name, otherwise) => {
  const i = args.indexOf(name);
  return i < 0 ? otherwise : args.splice(i, 2)[1];
};
const out = take('--out');
const max = Number(take('--max', '5'));
if (!out || !args.length) {
  console.error('usage: theme-probe.js --out <file.json> [--max 5] "description" ...');
  process.exit(2);
}
// The probe instance only, never the user's sandbox or production.
const base = process.env.HERALD_SANDBOX_DIR || path.join(os.homedir(), '.cache', 'companion-herald-sandbox');
const listener = JSON.parse(fs.readFileSync(`${base}-probe/config.json`, 'utf-8')).listeners[0];
if ([9877, 9878, 9887].includes(listener.port)) throw new Error(`refusing port ${listener.port}`);

const ws = new WebSocket(`ws://localhost:${listener.port}`);
const waiting = new Map();
let seq = 0;
const request = (type, payload, extra = {}) =>
  new Promise((resolve, reject) => {
    const requestId = `t${++seq}`;
    const timer = setTimeout(() => reject(new Error(`${type}: no answer`)), 40_000);
    waiting.set(requestId, (m) => {
      clearTimeout(timer);
      resolve(m);
    });
    ws.send(JSON.stringify({ type, payload, requestId, ...extra }));
  });
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  waiting.get(m.requestId)?.(m);
  waiting.delete(m.requestId);
});
ws.on('error', (e) => {
  console.error(e.message);
  process.exit(1);
});
ws.on('open', async () => {
  const month = async () => (await request('herald_get_state', {})).payload.usage.month;
  await request('authenticate', {}, { token: listener.token });
  console.log(JSON.stringify((await request('theme_status', {})).payload));
  const start = await month();
  const results = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf-8')) : [];
  for (const prompt of args) {
    // A description may need a second call.
    if ((await month()).requests - start.requests + 2 > max) {
      console.log(`stopped before "${prompt}": ${max} calls at most`);
      break;
    }
    const t0 = Date.now();
    const r = await request('theme_generate', { prompt });
    const one = { description: prompt, ms: Date.now() - t0, ...(r.success ? { themes: r.payload.themes } : { error: r.error, code: r.payload?.code }) };
    results.push(one);
    console.log(`${one.ms} ms  ${prompt.slice(0, 60)}: ${one.themes ? one.themes.map((t) => t.name).join(', ') : `${one.code}: ${one.error}`}`);
    fs.writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`);
  }
  const end = await month();
  console.log(`calls ${end.requests - start.requests}, tokens in ${end.inputTokens - start.inputTokens}, out ${end.outputTokens - start.outputTokens}, $${(end.costUsd - start.costUsd).toFixed(4)}`);
  ws.close();
});
