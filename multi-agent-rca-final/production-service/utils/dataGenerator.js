'use strict';
const { v4: uuidv4 } = require('uuid');
const NODES   = ['node-blr-01','node-blr-02','node-mum-01','node-del-03','node-hyd-02'];
const METRICS = ['cpu_usage','memory_pressure','network_latency','disk_iops','request_rate'];

function generateTelemetry() {
  return {
    id:     uuidv4(),
    node:   NODES[Math.floor(Math.random() * NODES.length)],
    metric: METRICS[Math.floor(Math.random() * METRICS.length)],
    value:  parseFloat((Math.random() * 100).toFixed(2)),
    region: 'ap-south-1',
    timestamp: new Date().toISOString(),
  };
}

function processBatch(readings) {
  const avg = readings.reduce((s, r) => s + r.value, 0) / readings.length;
  return {
    count:   readings.length,
    average: parseFloat(avg.toFixed(2)),
    max:     parseFloat(Math.max(...readings.map(r => r.value)).toFixed(2)),
    min:     parseFloat(Math.min(...readings.map(r => r.value)).toFixed(2)),
    processedAt: new Date().toISOString(),
  };
}

function generateDataResponse() {
  const readings = Array.from({ length: Math.floor(Math.random() * 5) + 3 }, generateTelemetry);
  return {
    status: 'success', requestId: uuidv4(),
    data: { readings, summary: processBatch(readings) },
    meta: { apiVersion: 'v1', service: 'rca-app', ts: new Date().toISOString() },
  };
}

module.exports = { generateDataResponse, generateTelemetry, processBatch };
