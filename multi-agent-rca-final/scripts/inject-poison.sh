#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────
# Multi-Agent RCA — scripts/inject-poison.sh
#
# Fault injection: replaces routes/data.js with the broken version
# and commits it. nodemon detects the change and restarts with
# the defective code — generating real HTTP 500 errors.
#
# Usage:
#   ./scripts/inject-poison.sh
# ─────────────────────────────────────────────────────────────────

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
APP_DIR="$ROOT_DIR/production-service"

echo ""
echo "╔══════════════════════════════════════════════════════╗"
echo "║  Multi-Agent RCA — Fault Injection                  ║"
echo "╚══════════════════════════════════════════════════════╝"

if [ ! -d "$APP_DIR/.git" ]; then
  echo "  ✗ No git repo in production-service/. Run ./scripts/setup.sh first."
  exit 1
fi

cd "$APP_DIR"

if ! curl -s http://localhost:3001/health > /dev/null 2>&1; then
  echo "  ⚠ Warning: production-service not responding on :3001"
  echo "    Start it first: ./scripts/start.sh"
  echo "    Proceeding anyway..."
fi

echo ""
echo "  [1/3] Injecting faulty route..."
cp routes/data.poison.js routes/data.js
echo "         ✓ routes/data.js replaced with faulty version"
echo "         ✗ Bug: getPipelineResult() returns null → TypeError"

echo ""
echo "  [2/3] Committing as innocent-looking change..."
git add routes/data.js
git commit -q -m "perf: optimize data pipeline with async batching

Refactored data route to use pipeline-based processing.
Should improve throughput by ~40% under high load.

- Introduced async pipeline abstraction layer
- Separated reading and processing concerns
- Added batch pre-processing hook

Closes: #247"

POISON_SHA=$(git rev-parse HEAD)
echo "         ✓ Committed: ${POISON_SHA:0:8}"
echo "         ⚠ Message: 'perf: optimize data pipeline with async batching'"

echo ""
echo "  [3/3] Waiting for service restart (nodemon)..."
sleep 2

if curl -s http://localhost:3001/health > /dev/null 2>&1; then
  echo "  ✓ Service restarted (with faulty code)"
else
  echo "  ⚠ Service hasn't restarted yet — nodemon will pick it up"
fi

echo ""
echo "╔══════════════════════════════════════════════════════╗"
echo "║  Fault injected. Watch:                              ║"
echo "║  • 500 ERR in traffic-generator terminal             ║"
echo "║  • 🚨 ANOMALY DETECTED in log-agent terminal         ║"
echo "║  • Dashboard transitions to INCIDENT ACTIVE          ║"
echo "║  • Layer 3+4 analysis starts automatically           ║"
echo "║  • Rollback + recovery completes autonomously        ║"
echo "║                                                      ║"
echo "║  Causal commit: $POISON_SHA  ║"
echo "╚══════════════════════════════════════════════════════╝"
echo ""
