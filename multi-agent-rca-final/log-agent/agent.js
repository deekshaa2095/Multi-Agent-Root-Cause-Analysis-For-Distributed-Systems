'use strict';
/**
 * Multi-Agent RCA — log-agent/agent.js
 * Layer 2: Real-time log watcher and anomaly detector.
 *
 * On anomaly: POSTs directly to Action Agent (Layer 5) REST endpoint.
 * NO file-based IPC. NO state files. Every anomaly is a fresh REST call.
 *
 * Usage:
 *   node agent.js
 *   LOG_FILE=../logs/rca.log SOCKET_PORT=3002 node agent.js
 */

'use strict';

const fs       = require('fs');
const path     = require('path');
const http     = require('http');
const chokidar = require('chokidar');
const chalk    = require('chalk');
const { v4: uuidv4 } = require('uuid');

const { parseLine, toLogSnippet } = require('./parser');
const SlidingWindow               = require('./window');
const { initSocketServer, broadcast } = require('./socket-server');

// ── Configuration ─────────────────────────────────────────────────────────────
const ROOT         = path.resolve(__dirname, '..');
const LOG_FILE     = process.env.LOG_FILE   || path.join(ROOT, 'logs', 'rca.log');
const WINDOW_SIZE  = parseInt(process.env.WINDOW_SIZE || '10', 10);
const THRESHOLD    = parseInt(process.env.THRESHOLD   || '3',  10);
const ACTION_AGENT = process.env.ACTION_AGENT_URL || 'http://localhost:3003';

// ── Sliding window ─────────────────────────────────────────────────────────────
const window = new SlidingWindow({ windowSize: WINDOW_SIZE, consecutiveThreshold: THRESHOLD });

// ── History buffer ─────────────────────────────────────────────────────────────
const history = [];
function appendHistory(event) {
  history.push(event);
  if (history.length > 100) history.shift();
}

// ── File tail state ────────────────────────────────────────────────────────────
let filePosition = 0;

function readNewLines() {
  try {
    if (!fs.existsSync(LOG_FILE)) return;
    const stat = fs.statSync(LOG_FILE);
    if (stat.size < filePosition) { filePosition = 0; }
    if (stat.size === filePosition) return;

    const fd     = fs.openSync(LOG_FILE, 'r');
    const toRead = stat.size - filePosition;
    const buf    = Buffer.alloc(toRead);
    fs.readSync(fd, buf, 0, toRead, filePosition);
    fs.closeSync(fd);
    filePosition = stat.size;

    for (const line of buf.toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      const parsed = parseLine(line);
      if (!parsed) continue;
      appendHistory(parsed);
      broadcast('log:line', parsed);
      window.push(parsed);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(chalk.red(`  [L2] Read error: ${err.message}`));
  }
}

// ── POST anomaly to Action Agent via REST ──────────────────────────────────────
function postAnomalyToActionAgent(payload) {
  const body = JSON.stringify(payload);
  const url  = new URL('/trigger-rca', ACTION_AGENT);

  const req = http.request({
    hostname: url.hostname,
    port:     url.port || 3003,
    path:     url.pathname,
    method:   'POST',
    headers:  { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
  }, (res) => {
    let data = '';
    res.on('data', d => data += d);
    res.on('end', () => {
      console.log(chalk.green(`  [L2] Anomaly delivered to Action Agent — HTTP ${res.statusCode}`));
    });
  });

  req.on('error', (err) => {
    console.error(chalk.red(`  [L2] Failed to reach Action Agent: ${err.message}`));
    console.error(chalk.yellow('       Is action-agent running? Start with: ./scripts/start.sh'));
  });

  req.write(body);
  req.end();
}

// ── Sliding window event handlers ──────────────────────────────────────────────
window.on('anomaly', (payload) => {
  const enriched = {
    ...payload,
    type:         'ANOMALY_DETECTED',
    agentVersion: '3.0.0',
    logFile:      LOG_FILE,
    logSnippet:   toLogSnippet(history, 10),
    detectedAt:   new Date().toISOString(),
  };

  console.log('\n' + chalk.red('╔══════════════════════════════════════════════════════════╗'));
  console.log(chalk.red(      '║  🚨  ANOMALY DETECTED — Layer 2 Log Agent                ║'));
  console.log(chalk.red(`     ║  Consecutive 500s : ${String(payload.consecutiveErrors).padEnd(35)}║`));
  console.log(chalk.red(`     ║  Endpoint         : ${payload.endpoint.padEnd(35)}║`));
  console.log(chalk.red(`     ║  Timestamp        : ${payload.timestamp.padEnd(35)}║`));
  console.log(chalk.red(      '║  → POST /trigger-rca → Action Agent :3003               ║'));
  console.log(chalk.red(      '╚══════════════════════════════════════════════════════════╝\n'));

  // REST call — no file write
  postAnomalyToActionAgent(enriched);

  // Still broadcast to dashboard via Socket.io (Layer 5 connects here)
  broadcast('agent:anomaly', enriched);
});

window.on('recovery', (payload) => {
  console.log('\n' + chalk.green('╔══════════════════════════════════════════════════════════╗'));
  console.log(chalk.green(      '║  ✅  Log stream recovery — 200s resuming                 ║'));
  console.log(chalk.green(      '╚══════════════════════════════════════════════════════════╝\n'));
  broadcast('agent:recovery', payload);
});

window.on('update', (update) => {
  broadcast('agent:window', update);
});

// ── File watcher ───────────────────────────────────────────────────────────────
function startWatcher() {
  if (!fs.existsSync(LOG_FILE)) {
    console.log(chalk.yellow(`  [L2] rca.log not found — watching for creation`));
  } else {
    filePosition = fs.statSync(LOG_FILE).size;
    console.log(chalk.gray(`  [L2] Positioned at byte ${filePosition} (skipping existing log)`));
  }

  const watcher = chokidar.watch(LOG_FILE, {
    persistent: true, usePolling: true, interval: 100, ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 50 },
  });

  watcher.on('add',    () => { filePosition = 0; readNewLines(); });
  watcher.on('change', readNewLines);
  watcher.on('error',  (err) => console.error(chalk.red(`  [L2] Watcher error: ${err.message}`)));
  return watcher;
}

// ── Boot ───────────────────────────────────────────────────────────────────────
function boot() {
  console.log(chalk.cyan('\n╔══════════════════════════════════════════════════════════╗'));
  console.log(chalk.cyan('║    Multi-Agent RCA — Layer 2: Log Agent                  ║'));
  console.log(chalk.cyan('╚══════════════════════════════════════════════════════════╝'));
  console.log(chalk.gray(`  Log file  : ${LOG_FILE}`));
  console.log(chalk.gray(`  Window    : last ${WINDOW_SIZE} requests`));
  console.log(chalk.gray(`  Threshold : ${THRESHOLD} consecutive 500s`));
  console.log(chalk.gray(`  IPC       : REST → ${ACTION_AGENT}/trigger-rca`));
  console.log(chalk.cyan('──────────────────────────────────────────────────────────\n'));

  initSocketServer(window);
  const watcher = startWatcher();
  console.log(chalk.cyan('  Agent running. Waiting for log events...\n'));

  function shutdown(signal) {
    console.log(chalk.yellow(`\n  [L2] ${signal} — shutting down`));
    watcher.close();
    process.exit(0);
  }
  process.on('SIGINT',  () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

boot();
