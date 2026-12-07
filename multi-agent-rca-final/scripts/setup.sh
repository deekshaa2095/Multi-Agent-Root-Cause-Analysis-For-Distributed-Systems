#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────
# Multi-Agent RCA — scripts/setup.sh
# One-time setup. Run once before first use.
# ─────────────────────────────────────────────────────────────────

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
APP_DIR="$ROOT_DIR/production-service"
LOGS_DIR="$ROOT_DIR/logs"

echo ""
echo "╔══════════════════════════════════════════════════════╗"
echo "║       Multi-Agent RCA — One-Time Setup              ║"
echo "╚══════════════════════════════════════════════════════╝"
echo ""

# ── Logs directory ────────────────────────────────────────────────
echo "  [1/6] Creating logs directory..."
mkdir -p "$LOGS_DIR"
touch "$LOGS_DIR/rca.log"
echo "         ✓ logs/rca.log ready"

# ── Node.js dependencies ──────────────────────────────────────────
echo ""
echo "  [2/6] Installing production-service dependencies..."
cd "$APP_DIR" && npm install --silent
echo "         ✓ production-service ready"

echo ""
echo "  [3/6] Installing traffic-generator dependencies..."
cd "$ROOT_DIR/traffic-generator" && npm install --silent
echo "         ✓ traffic-generator ready"

echo ""
echo "  [4/6] Installing log-agent (Layer 2) dependencies..."
cd "$ROOT_DIR/log-agent" && npm install --silent
echo "         ✓ log-agent ready"

echo ""
echo "  [5/6] Installing action-agent (Layer 5) dependencies..."
cd "$ROOT_DIR/action-agent" && npm install --silent
echo "         ✓ action-agent ready"

# ── Git repo in production-service ────────────────────────────────
echo ""
echo "  [6/6] Initialising git repository in production-service/..."
cd "$APP_DIR"

if [ -d ".git" ]; then
  echo "         (existing .git found — resetting to clean state)"
  # Restore healthy route before reset
  cp routes/data.poison.js /tmp/rca_poison_backup.js 2>/dev/null || true
  git checkout -- routes/data.js 2>/dev/null || true
  git reset --hard HEAD 2>/dev/null || true
  # Remove all revert commits — keep only the initial commit
  INIT_SHA=$(git log --oneline | tail -1 | awk '{print $1}')
  if [ -n "$INIT_SHA" ]; then
    git reset --hard "$INIT_SHA" 2>/dev/null || true
  fi
else
  git init
  git config user.email "rca@rnsit.edu.in"
  git config user.name  "Multi-Agent RCA"
fi

# Make sure healthy route is in place
cp routes/data.js /tmp/rca_healthy_backup.js 2>/dev/null || true

git add -A
git commit -m "feat: initial production service — healthy state" --allow-empty-message 2>/dev/null || \
  git commit --allow-empty -m "feat: initial production service — healthy state" 2>/dev/null || true

INIT_SHA=$(git rev-parse HEAD 2>/dev/null || echo "unknown")
echo "         ✓ Git repo ready — initial commit: ${INIT_SHA:0:8}"

echo ""
echo "╔══════════════════════════════════════════════════════╗"
echo "║  Setup complete!                                     ║"
echo "║                                                      ║"
echo "║  Next steps:                                         ║"
echo "║  1. pip install -r rca-agents/requirements.txt       ║"
echo "║  2. ollama pull nomic-embed-text                     ║"
echo "║  3. ollama pull llama3:8b                            ║"
echo "║  4. npm install --prefix rca-dashboard               ║"
echo "║  5. ./scripts/start.sh                               ║"
echo "╚══════════════════════════════════════════════════════╝"
echo ""
