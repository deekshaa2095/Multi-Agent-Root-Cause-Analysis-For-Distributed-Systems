'use strict';
/**
 * HEALTHY ROUTE — routes/data.js
 * Returns 200 OK with real telemetry data.
 * This is the GOOD version committed to git as the baseline.
 */
const { generateDataResponse } = require('../utils/dataGenerator');

module.exports = function dataHandler(req, res) {
  const delay = Math.floor(Math.random() * 60) + 20; // 20–80ms realistic latency
  setTimeout(() => {
    const payload = generateDataResponse();
    res.status(200).json(payload);
  }, delay);
};
