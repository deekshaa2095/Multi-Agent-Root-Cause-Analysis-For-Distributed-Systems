'use strict';
/**
 * log-agent/parser.js
 * Parses structured rca.log lines written by production-service/server.js.
 *
 * Log format from server.js:
 *   [ISO_TS] LEVEL  METHOD /path STATUS LABEL LATENCYms [req:ID]
 *   [2026-06-10T12:00:05.201Z] ERROR GET /api/data 500 ERR  2ms [req:d4e5f6]
 *   [2026-06-10T12:00:04.401Z] INFO  GET /api/data 200 OK  45ms [req:abc123]
 *   [2026-06-10T12:00:00.001Z] BOOT  App server started on http://...
 *
 * The REQUEST regex MUST match the format server.js writes. Verified:
 *   server.js writes: `${level} ${method} ${path} ${code} ${label} ${ms}ms [req:${id}]`
 *   where level is "ERROR" or "INFO " (with trailing space to keep alignment)
 */

// Matches HTTP request lines
const REQ_RE = /^\[([^\]]+)\]\s+(\S+)\s+(GET|POST|PUT|DELETE|PATCH|HEAD)\s+(\/\S*)\s+(\d{3})\s+(OK|ERR|WRN)\s+(\d+)ms(?:\s+\[req:([^\]]+)\])?/;

// Matches system/boot lines
const SYS_RE = /^\[([^\]]+)\]\s+(\S+)\s+(.+)$/;

/**
 * Parse a single log line.
 * @param {string} line
 * @returns {object|null}
 */
function parseLine(line) {
  const t = line.trim();
  if (!t) return null;

  const r = t.match(REQ_RE);
  if (r) {
    const code = parseInt(r[5], 10);
    return {
      type:      'REQUEST',
      timestamp: r[1],
      level:     r[2].trim(),
      method:    r[3],
      path:      r[4],
      statusCode: code,
      label:     r[6],
      latencyMs: parseInt(r[7], 10),
      requestId: r[8] || null,
      isError:   code >= 500,
      raw:       line,
    };
  }

  const s = t.match(SYS_RE);
  if (s) {
    const lvl = s[2].trim();
    return {
      type:      'SYSTEM',
      timestamp: s[1],
      level:     lvl,
      message:   s[3].trim(),
      isError:   lvl === 'ERROR' || lvl === 'FATAL',
      raw:       line,
    };
  }

  return { type: 'RAW', raw: line, isError: false };
}

/**
 * Parse a multi-line chunk (file read result).
 */
function parseChunk(chunk) {
  return chunk.split('\n').map(parseLine).filter(Boolean);
}

/**
 * Return last N raw lines as a string for the LLM prompt.
 */
function toLogSnippet(events, n = 10) {
  return events.slice(-n).map(e => e.raw).join('\n');
}

module.exports = { parseLine, parseChunk, toLogSnippet };
