'use strict';
/**
 * Multi-Agent RCA — production-service/server.js
 * Layer 1: Express application service generating real HTTP traffic.
 *
 * Logs every request to logs/rca.log in a format parsed by log-agent/parser.js.
 * Route module is cache-cleared per request so poison takes effect immediately
 * after inject-poison.sh overwrites routes/data.js.
 */

const express = require('express');
const path    = require('path');
const fs      = require('fs');
const { v4: uuidv4 } = require('uuid');

const app  = express();
const PORT = process.env.PORT || 3001;

// ── Log file setup ────────────────────────────────────────────────────────────
const LOG_DIR  = path.resolve(__dirname, '..', 'logs');
const LOG_FILE = process.env.LOG_FILE || path.join(LOG_DIR, 'rca.log');

if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });

function serviceLog(level, message) {
  const line = `[${new Date().toISOString()}] ${level} ${message}\n`;
  process.stdout.write(line);
  logStream.write(line);
}

// ── Request logger middleware ─────────────────────────────────────────────────
// Format must match log-agent/parser.js regex EXACTLY.
app.use((req, res, next) => {
  const start     = Date.now();
  const requestId = uuidv4().split('-')[0];
  res.on('finish', () => {
    const ms    = Date.now() - start;
    const label = res.statusCode >= 500 ? 'ERR' : 'OK ';
    const level = res.statusCode >= 500 ? 'ERROR' : 'INFO ';
    serviceLog(level, `${req.method} ${req.path} ${res.statusCode} ${label} ${ms}ms [req:${requestId}]`);
  });
  next();
});

app.use(express.json());

// ── Health endpoint ───────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'running', pid: process.pid, ts: new Date().toISOString() });
});

// ── Main data endpoint ────────────────────────────────────────────────────────
// Cache-cleared per request — poison takes effect immediately after file swap.
app.get('/api/data', (req, res) => {
  try {
    const routePath = require.resolve('./routes/data');
    delete require.cache[routePath];
    const handler = require('./routes/data');
    handler(req, res);
  } catch (err) {
    serviceLog('ERROR', `ROUTE_LOAD: ${err.message}`);
    res.status(500).json({
      status: 'error', error: 'RouteLoadError',
      message: err.message, ts: new Date().toISOString()
    });
  }
});

// ── Metrics endpoint ──────────────────────────────────────────────────────────
app.get('/metrics', (req, res) => res.json({ uptime: process.uptime(), pid: process.pid }));

// ── Global error handler ──────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  serviceLog('ERROR', `UNHANDLED: ${err.message}`);
  res.status(500).json({ status: 'error', error: err.name, message: err.message });
});

// ── Boot ──────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  serviceLog('BOOT ', `Production service started on http://localhost:${PORT}`);
  serviceLog('BOOT ', `Log file: ${LOG_FILE}`);
  serviceLog('BOOT ', `PID: ${process.pid}`);
});

process.on('SIGINT',  () => { serviceLog('BOOT ', 'SIGINT — shutting down'); logStream.end(); process.exit(0); });
process.on('SIGTERM', () => { serviceLog('BOOT ', 'SIGTERM — shutting down'); logStream.end(); process.exit(0); });
