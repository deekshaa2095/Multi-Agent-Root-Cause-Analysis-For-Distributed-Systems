/**
 * Multi-Agent RCA — log-agent/window.js
 *
 * Stateful sliding window for anomaly detection.
 *
 * This is the intelligence core of Layer 2. It maintains a fixed-size
 * circular buffer of recent REQUEST events and answers two questions:
 *   1. How many consecutive 500s are at the tail right now?
 *   2. Has that count crossed the threshold (triggering ANOMALY_DETECTED)?
 *
 * Design:
 *   - Window stores the last WINDOW_SIZE REQUEST events (ignores SYSTEM/RAW)
 *   - "Consecutive errors" = unbroken run of isError=true from the tail backwards
 *   - Alert fires ONCE when threshold is first crossed (alreadyFired flag)
 *   - Alert resets automatically when a non-error breaks the streak
 *   - Separate RECOVERY event fires when streak breaks after an alert
 *
 * Why a sliding window and not just "any 500":
 *   Transient 500s happen in every real system (rolling deploys, momentary
 *   overload). The window filters noise — only a sustained streak signals
 *   a real incident that justifies triggering the LLM pipeline.
 */

'use strict';

const { EventEmitter } = require('events');

class SlidingWindow extends EventEmitter {
  /**
   * @param {object} opts
   * @param {number} opts.windowSize          - max events to keep (default 10)
   * @param {number} opts.consecutiveThreshold - 500s needed to fire (default 3)
   */
  constructor({ windowSize = 10, consecutiveThreshold = 3 } = {}) {
    super();
    this.windowSize           = windowSize;
    this.consecutiveThreshold = consecutiveThreshold;

    /** @type {object[]} circular buffer of REQUEST events */
    this.buffer = [];

    /** whether we've already fired ANOMALY_DETECTED for this streak */
    this.alreadyFired = false;

    /** ISO timestamp of the anomaly that triggered the alert */
    this.incidentTimestamp = null;

    /** running totals for this session */
    this.stats = { totalRequests: 0, totalErrors: 0, anomaliesDetected: 0, recoveriesDetected: 0 };
  }

  /**
   * Feed a parsed event into the window.
   * Only REQUEST events affect the window — SYSTEM lines are ignored.
   *
   * Emits:
   *   'anomaly'  — when consecutiveErrors first crosses threshold
   *   'recovery' — when error streak breaks after an anomaly was fired
   *   'update'   — on every REQUEST event (for dashboard heartbeat)
   *
   * @param {object} event - parsed event from parser.js
   */
  push(event) {
    if (event.type !== 'REQUEST') return;

    // Update totals
    this.stats.totalRequests++;
    if (event.isError) this.stats.totalErrors++;

    // Append and trim
    this.buffer.push(event);
    if (this.buffer.length > this.windowSize) this.buffer.shift();

    // Count trailing consecutive errors
    const consecutive = this._countConsecutive();

    // ── Anomaly: threshold first crossed ────────────────────────────────────
    if (consecutive >= this.consecutiveThreshold && !this.alreadyFired) {
      this.alreadyFired      = true;
      this.incidentTimestamp = event.timestamp;
      this.stats.anomaliesDetected++;

      const payload = this._buildAnomalyPayload(event, consecutive);
      this.emit('anomaly', payload);
    }

    // ── Recovery: streak broken after an alert ───────────────────────────────
    if (consecutive === 0 && this.alreadyFired) {
      this.alreadyFired      = false;
      this.incidentTimestamp = null;
      this.stats.recoveriesDetected++;

      const payload = {
        type:              'RECOVERY_DETECTED',
        timestamp:         event.timestamp,
        lastErrorFree:     event.timestamp,
        windowSnapshot:    this._snapshot(),
        stats:             { ...this.stats },
      };
      this.emit('recovery', payload);
    }

    // Always emit update so dashboard can reflect live state
    this.emit('update', {
      consecutive,
      windowSize:       this.buffer.length,
      alreadyFired:     this.alreadyFired,
      stats:            { ...this.stats },
    });
  }

  /**
   * Count how many events at the tail of the buffer are errors (unbroken run).
   * @returns {number}
   */
  _countConsecutive() {
    let count = 0;
    for (let i = this.buffer.length - 1; i >= 0; i--) {
      if (this.buffer[i].isError) count++;
      else break;
    }
    return count;
  }

  /**
   * Build the full ANOMALY_DETECTED payload sent to Socket.io and Layer 3.
   * @param {object} triggerEvent - the event that pushed count over threshold
   * @param {number} consecutive  - how many consecutive errors
   * @returns {object}
   */
  _buildAnomalyPayload(triggerEvent, consecutive) {
    // Collect the last N error lines as a plain text snippet for the LLM prompt
    const errorLines = this.buffer
      .filter(e => e.isError)
      .slice(-8)
      .map(e => e.raw);

    return {
      type:              'ANOMALY_DETECTED',
      sessionId:         this._sessionId(),
      timestamp:         triggerEvent.timestamp,
      endpoint:          triggerEvent.path,
      errorCode:         triggerEvent.statusCode,
      consecutiveErrors: consecutive,
      triggerCount:      consecutive,
      windowSnapshot:    this._snapshot(),
      logSnippet:        errorLines.join('\n'),
      stats:             { ...this.stats },
    };
  }

  /**
   * Returns a snapshot of the current buffer (for debug / dashboard).
   * @returns {object[]}
   */
  _snapshot() {
    return this.buffer.map(e => ({
      timestamp:  e.timestamp,
      statusCode: e.statusCode,
      latencyMs:  e.latencyMs,
      isError:    e.isError,
      path:       e.path,
    }));
  }

  /**
   * Simple session ID — timestamp-based, resets on process restart.
   * @returns {string}
   */
  _sessionId() {
    if (!this._sid) this._sid = `session-${Date.now()}`;
    return this._sid;
  }

  /**
   * Manual reset — used by tests or if the panel wants a clean run.
   */
  reset() {
    this.buffer        = [];
    this.alreadyFired  = false;
    this.incidentTimestamp = null;
    this._sid          = null;
    this.stats         = { totalRequests: 0, totalErrors: 0, anomaliesDetected: 0, recoveriesDetected: 0 };
    this.emit('reset', { timestamp: new Date().toISOString() });
  }

  /** Current state summary — used by the HTTP /state endpoint. */
  state() {
    return {
      windowSize:           this.windowSize,
      consecutiveThreshold: this.consecutiveThreshold,
      currentBufferLength:  this.buffer.length,
      currentConsecutive:   this._countConsecutive(),
      alreadyFired:         this.alreadyFired,
      incidentTimestamp:    this.incidentTimestamp,
      stats:                { ...this.stats },
      recentWindow:         this._snapshot(),
    };
  }
}

module.exports = SlidingWindow;
