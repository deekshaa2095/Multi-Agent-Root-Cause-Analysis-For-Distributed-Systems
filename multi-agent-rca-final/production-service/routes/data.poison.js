'use strict';
/**
 * POISON ROUTE — routes/data.poison.js
 *
 * ⚠  DO NOT USE DIRECTLY — injected by scripts/inject-poison.sh
 *
 * The "optimization" below calls getPipelineResult() which returns null.
 * Accessing .readings on null throws a real TypeError.
 * The catch block calls res.status(500).json(...) so Express logging
 * middleware records "500 ERR" in rca.log — picked up by Layer 2.
 *
 * Commit message when injected: "perf: optimize data pipeline with async batching"
 */

function getPipelineResult() {
  // TODO: wire up async batching pipeline — returns null until wired
  return null;
}

module.exports = function dataHandler(req, res) {
  const delay = Math.floor(Math.random() * 10) + 2; // faster (broken fast-path)
  setTimeout(() => {
    try {
      const pipeline = getPipelineResult();
      // ↓ THROWS: TypeError: Cannot read properties of null (reading 'readings')
      const readings = pipeline.readings;
      res.status(200).json({ readings });        // never reached
    } catch (err) {
      // Caught here → explicit 500 response
      // server.js logging middleware fires res.on('finish') → writes "500 ERR" to rca.log
      res.status(500).json({
        status:    'error',
        error:     err.name,          // "TypeError"
        message:   err.message,       // "Cannot read properties of null..."
        timestamp: new Date().toISOString(),
      });
    }
  }, delay);
};
