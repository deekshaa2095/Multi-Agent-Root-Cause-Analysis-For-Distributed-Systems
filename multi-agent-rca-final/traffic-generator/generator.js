'use strict';
/**
 * Multi-Agent RCA — Traffic Generator
 * Fires real HTTP GET /api/data every 800ms.
 * No chalk dependency — runs in background, output goes to /tmp/rca-traffic.log
 */
const axios = require('axios');

const BASE_URL    = process.env.BASE_URL    || 'http://localhost:3001';
const INTERVAL_MS = parseInt(process.env.INTERVAL_MS || '800', 10);

let total = 0, ok = 0, err = 0, consecutive = 0, active = true;

function ts() { return new Date().toISOString(); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function waitForServer(retries = 30) {
  process.stdout.write(`  [TG] Waiting for ${BASE_URL}/health`);
  for (let i = 0; i < retries; i++) {
    try {
      await axios.get(`${BASE_URL}/health`, { timeout: 2000 });
      console.log('\n  [TG] Server ready\n');
      return;
    } catch { process.stdout.write('.'); await sleep(1000); }
  }
  console.error('\n  [TG] Server not reachable after 30s — exiting');
  process.exit(1);
}

async function sendRequest() {
  try {
    const r = await axios.get(`${BASE_URL}/api/data`, {
      timeout: 5000,
      validateStatus: () => true,
    });
    total++;
    if (r.status >= 500) {
      err++; consecutive++;
      console.log(`[${ts()}] GET /api/data ${r.status} ERR  ${r.data?.message || ''}`);
      if (consecutive >= 3)
        console.log(`  [TG] WARNING: ${consecutive} consecutive 500s — log-agent should trigger RCA`);
    } else {
      ok++; consecutive = 0;
      console.log(`[${ts()}] GET /api/data ${r.status} OK`);
    }
  } catch (e) {
    if (e.code === 'ECONNREFUSED' || e.code === 'ECONNRESET')
      console.log(`[${ts()}] NETWORK_ERR (server restarting) — ${e.code}`);
    else
      console.log(`[${ts()}] REQUEST_ERR — ${e.message}`);
  }
}

async function main() {
  console.log('\n[TG] Multi-Agent RCA — Traffic Generator starting');
  console.log(`[TG] Target: ${BASE_URL}  Interval: ${INTERVAL_MS}ms\n`);
  await waitForServer();
  const loop = setInterval(async () => { if (active) await sendRequest(); }, INTERVAL_MS);
  process.on('SIGINT',  () => { active = false; clearInterval(loop);
    console.log(`\n[TG] Stopped. Total:${total} OK:${ok} ERR:${err}`); process.exit(0); });
  process.on('SIGTERM', () => { active = false; clearInterval(loop); process.exit(0); });
}

main().catch(e => { console.error('[TG] Fatal:', e.message); process.exit(1); });
