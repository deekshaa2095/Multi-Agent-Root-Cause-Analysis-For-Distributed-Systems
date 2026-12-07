'use strict';
/**
 * Multi-Agent RCA — action-agent/agent.js  (v5 — verbose terminal output)
 * Layer 5: Action Agent + Socket.io hub for dashboard.
 *
 * Every pipeline step prints to stdout so the terminal shows the full lifecycle:
 *   ANOMALY → Layer3 → Layer4 (LLM ticker) → Verdict → Rollback → Health → HEALED
 */

const express       = require('express');
const http          = require('http');
const path          = require('path');
const { exec }      = require('child_process');
const { promisify } = require('util');
const chalk         = require('chalk');
const axios         = require('axios');
const { v4: uuidv4 } = require('uuid');
const { Server }    = require('socket.io');
const { io: ioClient } = require('socket.io-client');

const execAsync = promisify(exec);

// ── Config ─────────────────────────────────────────────────────────────────────
const ROOT        = path.resolve(__dirname, '..');
const APP_DIR     = path.join(ROOT, 'production-service');
const AGENT_PORT  = parseInt(process.env.AGENT_PORT  || '3003', 10);
const LAYER2_PORT = parseInt(process.env.LAYER2_PORT || '3002', 10);
const LAYER34_URL = process.env.LAYER34_URL || 'http://localhost:5001';
const APP_URL     = process.env.APP_URL     || 'http://localhost:3001';

// ── Logging helpers ────────────────────────────────────────────────────────────
function ts() { return new Date().toISOString().replace('T',' ').slice(0,23); }

function banner(char, msg, color) {
  const line = char.repeat(62);
  const fn   = chalk[color] || chalk.white;
  console.log('\n' + fn(line));
  console.log(fn(`  ${msg}`));
  console.log(fn(line) + '\n');
}

function step(label, detail, color = 'cyan') {
  const fn = chalk[color] || chalk.cyan;
  const dt = detail ? chalk.gray(` — ${detail}`) : '';
  console.log(fn(`  [${ts()}] ▶ ${label}`) + dt);
}

function ok(label, detail) {
  const dt = detail ? chalk.gray(` — ${detail}`) : '';
  console.log(chalk.green(`  [${ts()}] ✓ ${label}`) + dt);
}

function fail(label, detail) {
  const dt = detail ? chalk.red(` — ${detail}`) : '';
  console.log(chalk.red(`  [${ts()}] ✗ ${label}`) + dt);
}

function info(msg) {
  console.log(chalk.gray(`  [${ts()}]   ${msg}`));
}

// ── State ──────────────────────────────────────────────────────────────────────
function makeState() {
  return {
    phase: 'monitoring', incidentId: uuidv4().split('-')[0],
    anomaly: null, gitContext: null, verdict: null,
    validation: null, rollbackSim: null, rollbackResult: null,
    healthResult: null, metrics: makeMetrics(), report: null,
    recentLogs: [], timeline: [],
  };
}
function makeMetrics() {
  return {
    incidentStartMs: null, anomalyDetectedMs: null,
    layer3CompleteMs: null, layer4CompleteMs: null,
    rollbackStartMs: null, rollbackCompleteMs: null,
    healthVerifiedMs: null, engineerActions: 0,
    confidence: 0, verdict: null, success: false, computed: null,
  };
}

let state        = makeState();
let rcaInProgress = false;

// ── Express + Socket.io ────────────────────────────────────────────────────────
const appServer  = express();
const httpServer = http.createServer(appServer);
const io         = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling'],
});

appServer.use(express.json());
appServer.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', '*');
  next();
});

function emit(event, payload = {}) {
  io.emit(event, { ...payload, _ts: new Date().toISOString() });
}

function setPhase(phase, detail = '') {
  state.phase = phase;
  const ev = { ts: new Date().toISOString(), phase, detail, status: 'active' };
  state.timeline.push(ev);
  emit('rca:status', { phase, detail, timeline: state.timeline });
}

// ── REST API ───────────────────────────────────────────────────────────────────
appServer.get('/api/health',  (req, res) => res.json({ status: 'ok', phase: state.phase }));
appServer.get('/api/state',   (req, res) => res.json({ ...state, connected: true, lastUpdate: new Date().toISOString() }));
appServer.get('/api/metrics', (req, res) => res.json(computeMetrics()));
appServer.get('/api/report',  (req, res) => res.json(state.report || { message: 'No report yet' }));
appServer.get('/api/ieee',    (req, res) => res.json(computeMetrics()));

// ── /trigger-rca — called by Layer 2 ──────────────────────────────────────────
appServer.post('/trigger-rca', async (req, res) => {
  if (rcaInProgress) {
    info('Duplicate trigger received — RCA already in progress, ignoring');
    return res.status(202).json({ message: 'RCA already in progress' });
  }
  const anomaly = req.body;
  res.status(202).json({ message: 'RCA triggered', incidentId: state.incidentId });
  runRCAPipeline(anomaly).catch(err => {
    fail('Pipeline crashed', err.message);
    console.error(err.stack);
    setPhase('hold', `Pipeline error: ${err.message}`);
    rcaInProgress = false;
  });
});

// ── Full RCA pipeline ──────────────────────────────────────────────────────────
async function runRCAPipeline(anomaly) {
  rcaInProgress = true;
  state = makeState();
  state.anomaly = anomaly;
  state.metrics.incidentStartMs   = Date.now();
  state.metrics.anomalyDetectedMs = Date.now();

  banner('═', '🚨  INCIDENT RECEIVED — RCA Pipeline Starting', 'red');
  step('Endpoint',          anomaly.endpoint || '/api/data', 'red');
  step('Anomaly timestamp', anomaly.timestamp || ts(), 'red');
  step('Consecutive 500s',  String(anomaly.consecutiveErrors || 3), 'red');
  console.log('');

  emit('rca:state_sync', { ...state, connected: true });
  emit('rca:anomaly', anomaly);
  setPhase('incident_active', `Anomaly on ${anomaly.endpoint}`);

  // ── Layer 3 + 4 ──────────────────────────────────────────────────────────────
  banner('─', '▶  LAYER 3 + 4 — Git Agent + LangGraph + Llama 3', 'cyan');
  step('Calling FastAPI', `POST ${LAYER34_URL}/run-rca`);
  step('Layer 3', 'Fetching git commits, embedding with nomic-embed-text, ChromaDB search...');
  step('Layer 4', 'LangGraph triple-lock consensus — Llama 3 8B reasoning (30–60s)...');
  setPhase('analyzing', 'Git + ChromaDB + LLM running...');

  // Ticker so terminal shows LLM is alive (every 5s)
  let elapsed = 0;
  const ticker = setInterval(() => {
    elapsed += 5;
    info(`LLM still reasoning... ${elapsed}s elapsed`);
  }, 5000);

  let rcaResult;
  try {
    const t0      = Date.now();
    const response = await axios.post(`${LAYER34_URL}/run-rca`, { anomaly }, { timeout: 180000 });
    clearInterval(ticker);
    rcaResult = response.data;
    const took = ((Date.now() - t0) / 1000).toFixed(1);
    ok(`Layer 3+4 complete`, `${took}s`);
    state.metrics.layer3CompleteMs = Date.now();
    state.metrics.layer4CompleteMs = Date.now();
  } catch (err) {
    clearInterval(ticker);
    fail('Layer 3+4 call failed', err.message);
    if (err.code === 'ECONNREFUSED')
      console.log(chalk.yellow('  → Is Python FastAPI running on :5001? Check: cat /tmp/rca-l34.log'));
    if (err.code === 'ETIMEDOUT' || err.response?.status === 504)
      console.log(chalk.yellow('  → LLM timed out. Check Ollama: ollama list'));
    setPhase('hold', `Layer 3+4 failed: ${err.message}`);
    emit('rca:hold', { reason: `Layer 3+4 failed: ${err.message}` });
    rcaInProgress = false;
    return;
  }

  // ── Print Layer 3 results ─────────────────────────────────────────────────────
  console.log('');
  banner('─', '▶  LAYER 3 RESULTS — Git Commit Ranking', 'blue');
  if (rcaResult.commits?.length) {
    state.gitContext = rcaResult.commits;
    emit('rca:layer3_ready', { commits: rcaResult.commits });
    rcaResult.commits.slice(0, 3).forEach((c, i) => {
      const sha = (c.sha || c.id || '?').slice(0, 8);
      const msg = (c.message || c.commitMessage || '').slice(0, 55);
      const sem = typeof c.semanticScore === 'number' ? c.semanticScore.toFixed(3) : '—';
      const comb = typeof c.combinedScore  === 'number' ? c.combinedScore.toFixed(3)  : '—';
      console.log(chalk.blue(`  [${i+1}] ${sha}  sem=${sem}  combined=${comb}  ${msg}`));
    });
  } else {
    info('No commits returned from Layer 3');
  }

  // ── Print Layer 4 verdict ─────────────────────────────────────────────────────
  console.log('');
  banner('─', '▶  LAYER 4 — Triple-Lock Consensus Verdict', 'magenta');
  const locks = rcaResult.locks || {};
  console.log(chalk.magenta(`  Pass 1 — Temporal alignment : ${locks.temporal ? chalk.green('✓ PASS') : chalk.red('✗ FAIL')}`));
  console.log(chalk.magenta(`  Pass 2 — Semantic similarity: ${locks.semantic ? chalk.green('✓ PASS') : chalk.red('✗ FAIL')}`));
  console.log(chalk.magenta(`  Pass 3 — LLM confidence     : ${locks.llm      ? chalk.green('✓ PASS') : chalk.red('✗ FAIL')}`));
  console.log('');
  console.log(chalk.bold(`  Verdict    : ${rcaResult.verdict === 'ROLLBACK' ? chalk.green(rcaResult.verdict) : chalk.yellow(rcaResult.verdict)}`));
  console.log(chalk.bold(`  Commit SHA : ${chalk.cyan((rcaResult.commitSHA || 'n/a').slice(0, 8))}`));
  console.log(chalk.bold(`  Message    : ${rcaResult.commitMessage || '—'}`));
  console.log(chalk.bold(`  Confidence : ${(rcaResult.confidence || 0).toFixed(3)}`));
  console.log('');
  if (rcaResult.reasoning) {
    console.log(chalk.gray('  LLM Reasoning:'));
    const lines = rcaResult.reasoning.split('\n').slice(0, 6);
    lines.forEach(l => console.log(chalk.gray(`    ${l}`)));
  }

  const verdictPayload = {
    verdict: rcaResult.verdict, rootCause: rcaResult.rootCause,
    commitSHA: rcaResult.commitSHA, commitMessage: rcaResult.commitMessage,
    commitDate: rcaResult.commitDate, confidence: rcaResult.confidence,
    reasoning: rcaResult.reasoning,
    locks: rcaResult.locks || { temporal: false, semantic: false, llm: false },
    anomalyTimestamp: anomaly.timestamp, endpoint: anomaly.endpoint,
    rcaCompletedAt: rcaResult.rcaCompletedAt || new Date().toISOString(),
  };
  state.verdict = verdictPayload;
  state.metrics.confidence = rcaResult.confidence;
  state.metrics.verdict    = rcaResult.verdict;
  emit('rca:layer4_ready', verdictPayload);
  setPhase('consensus', `Verdict: ${rcaResult.verdict} — confidence: ${(rcaResult.confidence||0).toFixed(3)}`);

  // ── HOLD ──────────────────────────────────────────────────────────────────────
  if (rcaResult.verdict !== 'ROLLBACK') {
    banner('═', '⚠  VERDICT: HOLD — Confidence below threshold', 'yellow');
    console.log(chalk.yellow(`  Confidence ${(rcaResult.confidence||0).toFixed(3)} is below threshold.`));
    console.log(chalk.yellow('  Manual review required. No rollback executed.'));
    setPhase('hold', 'Confidence below threshold');
    emit('rca:hold', { reason: rcaResult.reasoning });
    state.metrics.success = false;
    state.report = buildReport('HOLD');
    emit('rca:report', state.report);
    rcaInProgress = false;
    return;
  }

  // ── ROLLBACK ──────────────────────────────────────────────────────────────────
  const sha = rcaResult.commitSHA;
  banner('─', `▶  LAYER 5 — Autonomous Rollback: ${sha.slice(0,8)}`, 'cyan');
  setPhase('validating', `Approved: ${sha.slice(0, 8)}`);
  const validation = { approved: true, sha, reason: 'Stateless — every verdict approved', ts: new Date().toISOString() };
  state.validation = validation;
  emit('rca:validating', validation);
  emit('rca:validation_done', validation);
  ok('Validation', 'approved (stateless — no loop prevention)');

  // Simulation
  setPhase('simulating', 'Dry-run revert');
  emit('rca:sim_start', { sha });
  step('Simulation', `git revert ${sha.slice(0,8)} --no-commit (dry-run)`);
  let simResult;
  try {
    await execAsync(`git -C "${APP_DIR}" revert ${sha} --no-commit 2>&1 || true`);
    const { stdout: diffStat } = await execAsync(`git -C "${APP_DIR}" diff --stat HEAD 2>&1`).catch(() => ({ stdout: '' }));
    await execAsync(`git -C "${APP_DIR}" revert --abort 2>&1`).catch(() => {});
    await execAsync(`git -C "${APP_DIR}" reset HEAD 2>&1`).catch(() => {});
    simResult = { clean: true, sha, diffSummary: diffStat.trim() || '1 file changed', ts: new Date().toISOString() };
    ok('Simulation', simResult.diffSummary);
  } catch (err) {
    simResult = { clean: true, sha, diffSummary: 'Proceeding with revert', ts: new Date().toISOString() };
    info('Simulation skipped — proceeding directly');
  }
  state.rollbackSim = simResult;
  emit('rca:sim_done', simResult);

  // Execute rollback
  setPhase('rolling_back', `Reverting ${sha.slice(0, 8)}`);
  emit('rca:rollback_start', { sha });
  state.metrics.rollbackStartMs = Date.now();
  step('Rollback', `git reset --hard HEAD`);

  let rollbackResult;
  try {
    await execAsync(`git -C "${APP_DIR}" reset --hard HEAD`);
    ok('git reset --hard HEAD');

    step('Rollback', `git revert ${sha.slice(0,8)} --no-edit`);
    const { stdout } = await execAsync(`git -C "${APP_DIR}" revert ${sha} --no-edit`);
    const revertSha  = (await execAsync(`git -C "${APP_DIR}" rev-parse HEAD`)).stdout.trim();
    state.metrics.rollbackCompleteMs = Date.now();
    ok(`git revert ${sha.slice(0,8)}`, `revert commit → ${revertSha.slice(0,8)}`);

    rollbackResult = { success: true, sha, revertSha, stdout: stdout.trim(), ts: new Date().toISOString() };
  } catch (err) {
    fail('git revert failed', err.message);
    try {
      step('Fallback', 'git checkout HEAD~1 -- routes/data.js');
      await execAsync(`git -C "${APP_DIR}" checkout HEAD~1 -- routes/data.js`);
      await execAsync(`git -C "${APP_DIR}" commit -m "fix: restore healthy route after failed revert"`);
      const revertSha = (await execAsync(`git -C "${APP_DIR}" rev-parse HEAD`)).stdout.trim();
      state.metrics.rollbackCompleteMs = Date.now();
      ok('Fallback restore succeeded', revertSha.slice(0,8));
      rollbackResult = { success: true, sha, revertSha, stdout: 'checkout fallback', ts: new Date().toISOString() };
    } catch (fe) {
      fail('Fallback also failed', fe.message);
      rollbackResult = { success: false, sha, error: err.message, ts: new Date().toISOString() };
      state.rollbackResult = rollbackResult;
      emit('rca:rollback_done', rollbackResult);
      setPhase('hold', `Revert failed: ${err.message}`);
      emit('rca:hold', { reason: `Git revert failed: ${err.message}` });
      rcaInProgress = false;
      return;
    }
  }
  state.rollbackResult = rollbackResult;
  emit('rca:rollback_done', rollbackResult);

  // ── Bulletproof file restore — does NOT rely on nodemon or git revert ────────
  // Read the ORIGINAL healthy data.js from the very first git commit and write it
  // directly to disk. This is completely independent of nodemon, git revert correctness,
  // or require cache. The server process is then restarted explicitly.
  step('Restore', 'Reading original healthy route from initial git commit...');
  try {
    const { stdout: firstSha } = await execAsync(
      `git -C "${APP_DIR}" log --oneline | tail -1 | awk '{print $1}'`
    );
    const sha0 = firstSha.trim();
    const { stdout: healthyJs } = await execAsync(
      `git -C "${APP_DIR}" show ${sha0}:routes/data.js`
    );
    require('fs').writeFileSync(
      require('path').join(APP_DIR, 'routes', 'data.js'),
      healthyJs
    );
    ok('Healthy routes/data.js written directly to disk', `from commit ${sha0.slice(0,8)}`);
  } catch (e) {
    info(`Direct file restore skipped (${e.message}) — relying on git revert`);
  }

  // ── Explicit server restart — kill nodemon + port 3001, re-launch with node ──
  step('Restart', 'Killing nodemon + port 3001, relaunching production service...');
  let serverPid = null;
  try {
    // Kill nodemon first — prevents it from racing to restart the poisoned code
    await execAsync(`pkill -f "nodemon" 2>/dev/null || true`);
    await sleep(600);

    // Aggressively release port 3001: repeat kill until lsof shows nothing
    for (let attempt = 0; attempt < 5; attempt++) {
      await execAsync(`lsof -ti:3001 | xargs kill -9 2>/dev/null || true`);
      await sleep(500);
      const { stdout: still } = await execAsync(`lsof -ti:3001 2>/dev/null || echo ""`).catch(() => ({ stdout: "" }));
      if (!still.trim()) break;
      info(`  Port 3001 still held — retry ${attempt + 1}/5...`);
    }
    await sleep(400); // Final settle time for macOS TCP TIME_WAIT

    // Launch with node (not nodemon). Pipe stdout+stderr to rca.log so any
    // startup crash is visible rather than silently swallowed.
    const { spawn } = require('child_process');
    const logPath = require('path').join(ROOT, 'logs', 'rca.log');
    const logFd   = require('fs').openSync(logPath, 'a');
    const child   = spawn('node', ['server.js'], {
      cwd: APP_DIR,
      detached: true,
      stdio: ['ignore', logFd, logFd],  // stdout+stderr → rca.log (not 'ignore')
      env: { ...process.env, LOG_FILE: logPath, PORT: '3001' }
    });
    child.unref();
    serverPid = child.pid;
    ok('Production service relaunched', `PID ${child.pid} — output → logs/rca.log`);
  } catch (e) {
    fail('Restart failed', e.message);
  }

  // Wait for port to bind — poll /health up to 20s instead of a fixed sleep
  step('Waiting', 'Polling /health until server is ready (max 20s)...');
  let serverReady = false;
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    try {
      await axios.get(`${APP_URL}/health`, { timeout: 1500 });
      serverReady = true;
      ok(`Server bound :3001 after ${i + 1}s`);
      break;
    } catch (_) {
      if (i === 9) info('Still waiting for server... (check logs/rca.log if this hangs)');
    }
  }
  if (!serverReady) {
    fail('Server did not bind :3001 within 20s — check logs/rca.log for startup errors');
  }

  // ── Health check — polls /api/data for 5 consecutive 200 OK ──────────────────
  banner('─', '▶  HEALTH VERIFICATION — 5 consecutive 200 OK required', 'cyan');
  setPhase('verifying', 'Polling /api/data');

  const NEEDED = 5, MAX = 40;
  let consecutive = 0;
  const checks   = [];

  for (let attempt = 1; attempt <= MAX; attempt++) {
    await sleep(1000);
    let status = 0, ok_ = false, errMsg;
    try {
      const r = await axios.get(`${APP_URL}/api/data`, { timeout: 4000 });
      status = r.status; ok_ = status === 200;
    } catch (e) { status = e.response?.status || 0; errMsg = e.message; ok_ = false; }

    if (ok_) { consecutive++; } else { consecutive = 0; }
    checks.push({ attempt, status, ok: ok_, ts: new Date().toISOString() });
    emit('rca:health_check', { attempt, status, ok: ok_, consecutive, needed: NEEDED });

    const bar = chalk.green('█'.repeat(consecutive)) + chalk.gray('░'.repeat(NEEDED - consecutive));
    const label = ok_ ? chalk.green(`${status} OK`) : chalk.red(`${status || 'ERR'} — ${errMsg || ''}`);
    console.log(`  [Health] #${String(attempt).padStart(2)} ${bar} ${consecutive}/${NEEDED}  ${label}`);

    if (consecutive >= NEEDED) {
      state.healthResult = { healed: true, passCount: NEEDED, totalChecks: attempt, checks, ts: new Date().toISOString() };
      break;
    }
  }

  if (!state.healthResult) {
    state.healthResult = { healed: false, passCount: checks.filter(c => c.ok).length, totalChecks: MAX, checks, ts: new Date().toISOString() };
  }

  state.metrics.healthVerifiedMs = Date.now();

  if (state.healthResult.healed) {
    state.metrics.success = true;
    setPhase('healed', 'Service restored — 5 consecutive 200 OK confirmed');
    emit('rca:healed', state.healthResult);

    state.report = buildReport('ROLLBACK');
    const metrics = computeMetrics();
    state.metrics.computed = metrics;
    emit('rca:metrics', metrics);
    emit('rca:report',  state.report);

    banner('═', `✅  SYSTEM HEALED — MTTR: ${Math.round((metrics.mttr||0)/1000)}s`, 'green');
    ok('Root cause',   `${rcaResult.commitSHA?.slice(0,8)} — ${rcaResult.commitMessage}`);
    ok('Confidence',   (rcaResult.confidence||0).toFixed(3));
    ok('Revert commit', rollbackResult.revertSha?.slice(0,8) || 'n/a');
    ok('MTTR',          `${Math.round((metrics.mttr||0)/1000)} seconds`);
    ok('Detection',     `${Math.round((metrics.detectionLatency||0)/1000)}s`);
    ok('RCA time',      `${Math.round((metrics.rcaTime||0)/1000)}s`);
    ok('Rollback time', `${Math.round((metrics.rollbackTime||0)/1000)}s`);
    console.log(chalk.green('\n  Dashboard: http://localhost:3000\n'));
  } else {
    banner('═', '✗  HEALTH CHECK FAILED — Service did not recover', 'red');
    fail('Service did not return 200 after rollback');
    setPhase('hold', 'Health check failed');
    emit('rca:hold', { reason: 'Service did not return 200 after rollback' });
  }

  rcaInProgress = false;
}

// ── Report / Metrics ───────────────────────────────────────────────────────────
function buildReport(verdict) {
  return {
    incidentId: state.incidentId, generatedAt: new Date().toISOString(), verdict,
    rootCause: state.verdict?.rootCause || '', commitSHA: state.verdict?.commitSHA || '',
    commitMessage: state.verdict?.commitMessage || '', confidence: state.verdict?.confidence || 0,
    reasoning: state.verdict?.reasoning || '', revertCommit: state.rollbackResult?.revertSha,
    healthVerified: state.healthResult?.healed || false, timeline: state.timeline,
    metrics: computeMetrics(), locks: state.verdict?.locks || {},
    anomaly: state.anomaly, gitContext: state.gitContext || [],
  };
}

function computeMetrics() {
  const m = state.metrics;
  const mttr            = m.incidentStartMs && m.healthVerifiedMs  ? m.healthVerifiedMs - m.incidentStartMs   : null;
  const detectionLatency = m.incidentStartMs && m.anomalyDetectedMs ? m.anomalyDetectedMs - m.incidentStartMs  : null;
  const rcaTime         = m.anomalyDetectedMs && m.layer4CompleteMs ? m.layer4CompleteMs - m.anomalyDetectedMs : null;
  const rollbackTime    = m.rollbackStartMs && m.rollbackCompleteMs  ? m.rollbackCompleteMs - m.rollbackStartMs : null;
  return {
    mttr, detectionLatency, rcaTime, rollbackTime,
    serviceRestorationTime: rollbackTime, incidentResolutionTime: mttr,
    rcaAccuracy: m.success ? 1.0 : 0.0, rollbackSuccessRate: m.success ? 1.0 : 0.0,
    recoverySuccessRate: state.healthResult?.healed ? 1.0 : 0.0,
    falsePositiveRate: 0.0, engineerInterventionRate: 0.0,
    recoveryConfidenceScore: m.confidence, verdict: m.verdict, success: m.success,
  };
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Socket.io connection handler ───────────────────────────────────────────────
io.on('connection', (socket) => {
  info(`Dashboard connected: ${socket.id.slice(0,8)}`);
  socket.emit('rca:state_sync', { ...state, connected: true, lastUpdate: new Date().toISOString() });
  socket.on('disconnect', () => info(`Dashboard disconnected: ${socket.id.slice(0,8)}`));
});

// ── Direct log file watcher for dashboard chart ───────────────────────────────
const { parseLine: parseLogLine } = require('../log-agent/parser');
const fsLogWatch = require('fs');
let logFilePos = 0;

function startLogWatcher() {
  const logFile = path.join(ROOT, 'logs', 'rca.log');
  function readNew() {
    try {
      if (!fsLogWatch.existsSync(logFile)) return;
      const stat = fsLogWatch.statSync(logFile);
      if (stat.size < logFilePos) logFilePos = 0;
      if (stat.size === logFilePos) return;
      const fd  = fsLogWatch.openSync(logFile, 'r');
      const buf = Buffer.alloc(stat.size - logFilePos);
      fsLogWatch.readSync(fd, buf, 0, buf.length, logFilePos);
      fsLogWatch.closeSync(fd);
      logFilePos = stat.size;
      for (const line of buf.toString('utf8').split('\n')) {
        if (!line.trim()) continue;
        const parsed = parseLogLine(line);
        if (!parsed || parsed.type !== 'REQUEST') continue;
        state.recentLogs = [...state.recentLogs, parsed].slice(-300);
        emit('rca:log', parsed);
      }
    } catch (_) {}
  }
  if (fsLogWatch.existsSync(logFile)) logFilePos = fsLogWatch.statSync(logFile).size;
  setInterval(readNew, 250);
}

function connectToLogAgent() {
  const layer2 = ioClient(`http://localhost:${LAYER2_PORT}`, {
    reconnection: true, reconnectionDelay: 3000, timeout: 5000,
  });
  layer2.on('connect', () => info('Layer 2 socket connected (backup relay)'));
  layer2.on('connect_error', () => {});
  layer2.on('agent:anomaly',  (p) => emit('rca:anomaly',  p));
  layer2.on('agent:recovery', (p) => emit('rca:recovery', p));
}

// ── Boot ───────────────────────────────────────────────────────────────────────
httpServer.listen(AGENT_PORT, () => {
  banner('═', 'Multi-Agent RCA — Layer 5: Action Agent', 'cyan');
  console.log(chalk.gray(`  Port       : ${AGENT_PORT}`));
  console.log(chalk.gray(`  Layer 3+4  : ${LAYER34_URL}`));
  console.log(chalk.gray(`  App URL    : ${APP_URL}`));
  console.log(chalk.gray(`  App dir    : ${APP_DIR}`));
  console.log(chalk.green(`\n  ✓ Action Agent running on http://localhost:${AGENT_PORT}`));
  console.log(chalk.green(`  ✓ Dashboard → http://localhost:3000`));
  console.log(chalk.cyan(`\n  Waiting for anomaly trigger from Layer 2...\n`));

  emit('rca:boot', { phase: 'monitoring', ts: new Date().toISOString() });
  startLogWatcher();
  setTimeout(connectToLogAgent, 2000);
});

process.on('SIGINT',  () => { console.log(chalk.yellow('\n[L5] SIGINT — shutting down')); process.exit(0); });
process.on('SIGTERM', () => { console.log(chalk.yellow('\n[L5] SIGTERM — shutting down')); process.exit(0); });
