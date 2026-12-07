/**
 * Multi-Agent RCA — log-agent/socket-server.js
 *
 * Socket.io broadcast server for Layer 2.
 *
 * What this does:
 *   - Runs an HTTP + Socket.io server on port 3002
 *   - Layer 4 (Orchestrator) connects as a client to receive ANOMALY_DETECTED
 *   - Layer 5 (Dashboard) connects as a client to receive every LOG_LINE + agent events
 *   - Exposes GET /state for quick health checks without a socket connection
 *
 * Events emitted TO clients (server → client):
 *   log:line          — every parsed REQUEST/SYSTEM line (dashboard live feed)
 *   agent:anomaly     — ANOMALY_DETECTED full payload (triggers Layer 3/4)
 *   agent:recovery    — streak broken, incident may be resolved
 *   agent:state       — heartbeat every 5s with window stats
 *   agent:window      — window update on every request (consecutive count)
 *
 * Events received FROM clients (client → server):
 *   orchestrator:ack  — Layer 4 acknowledging it received the anomaly
 *   dashboard:ready   — Layer 5 dashboard signalling it's connected
 *
 * Why Socket.io and not plain WebSockets:
 *   - Auto-reconnect built in — Layer 4 can restart without losing events
 *   - Room support — Orchestrator and Dashboard subscribe to different rooms
 *   - Event names with payloads — cleaner than raw WS messages
 */

'use strict';

const express   = require('express');
const http      = require('http');
const { Server } = require('socket.io');
const chalk     = require('chalk');

const SOCKET_PORT = parseInt(process.env.SOCKET_PORT || '3002', 10);

/** @type {Server|null} */
let io = null;

/** Live state reference — set by agent.js after init */
let windowRef = null;

/** Connected client counts */
const clients = { orchestrator: 0, dashboard: 0, unknown: 0 };

/**
 * Initialise the Socket.io server.
 *
 * @param {SlidingWindow} slidingWindow - the window instance from agent.js
 * @returns {{ io: Server, broadcast: Function }}
 */
function initSocketServer(slidingWindow) {
  windowRef = slidingWindow;

  const app    = express();
  const server = http.createServer(app);

  io = new Server(server, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
    transports: ['websocket', 'polling'],
  });

  // ── REST health endpoint ──────────────────────────────────────────────────
  app.get('/state', (req, res) => {
    res.json({
      status:    'running',
      layer:     2,
      component: 'Log Agent Socket Server',
      timestamp: new Date().toISOString(),
      clients,
      window:    windowRef ? windowRef.state() : null,
    });
  });

  app.get('/health', (req, res) => {
    res.json({ status: 'ok', port: SOCKET_PORT, timestamp: new Date().toISOString() });
  });

  // ── Socket connection handling ────────────────────────────────────────────
  io.on('connection', (socket) => {
    const role = socket.handshake.query.role || 'unknown';
    clients[role] = (clients[role] || 0) + 1;

    console.log(
      chalk.cyan(`  [Socket] ${chalk.bold(role)} connected`) +
      chalk.gray(` | id=${socket.id.slice(0,8)} | total=${io.engine.clientsCount}`)
    );

    // Join role-specific room so we can target broadcasts
    socket.join(role);

    // Send current state immediately on connect
    socket.emit('agent:state', windowRef ? windowRef.state() : {});

    // ── Client → Server events ──────────────────────────────────────────────
    socket.on('orchestrator:ack', (data) => {
      console.log(chalk.green(`  [Socket] Orchestrator ACK: ${JSON.stringify(data)}`));
    });

    socket.on('dashboard:ready', () => {
      console.log(chalk.blue(`  [Socket] Dashboard ready signal received`));
    });

    socket.on('disconnect', (reason) => {
      clients[role] = Math.max(0, (clients[role] || 1) - 1);
      console.log(chalk.gray(`  [Socket] ${role} disconnected (${reason})`));
    });
  });

  // ── Heartbeat every 5 seconds ─────────────────────────────────────────────
  setInterval(() => {
    if (!io || !windowRef) return;
    io.emit('agent:state', windowRef.state());
  }, 5000);

  // ── Start listening ───────────────────────────────────────────────────────
  server.listen(SOCKET_PORT, () => {
    console.log(chalk.cyan(`  [Socket] Server running on http://localhost:${SOCKET_PORT}`));
    console.log(chalk.gray(`  [Socket] State endpoint: http://localhost:${SOCKET_PORT}/state`));
  });

  return { io, broadcast };
}

/**
 * Broadcast an event to all connected clients.
 * Called by agent.js whenever the sliding window fires.
 *
 * @param {string} event   - socket event name
 * @param {object} payload - data to send
 */
function broadcast(event, payload) {
  if (!io) {
    console.warn(chalk.yellow(`  [Socket] broadcast called before server init: ${event}`));
    return;
  }
  io.emit(event, payload);
  console.log(
    chalk.magenta(`  [Socket] broadcast`) +
    chalk.bold(` ${event}`) +
    chalk.gray(` → ${io.engine.clientsCount} client(s)`)
  );
}

module.exports = { initSocketServer, broadcast };
