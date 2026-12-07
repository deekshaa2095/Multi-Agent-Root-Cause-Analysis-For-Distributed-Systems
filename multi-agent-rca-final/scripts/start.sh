#!/usr/bin/env bash
# Multi-Agent RCA — scripts/start.sh  (v6)
# After startup, this terminal streams the LIVE pipeline output.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
LOG_DIR="/tmp/rca-logs"

RED='\033[0;31m'; GREEN='\033[0;32m'; CYAN='\033[0;36m'
YELLOW='\033[1;33m'; GRAY='\033[0;90m'; NC='\033[0m'

echo ""
echo -e "${CYAN}╔══════════════════════════════════════════════════════════╗${NC}"
echo -e "${CYAN}║     Multi-Agent RCA — Starting All Layers               ║${NC}"
echo -e "${CYAN}╚══════════════════════════════════════════════════════════╝${NC}"
echo ""

mkdir -p "$LOG_DIR"

# ── Kill existing ──────────────────────────────────────────────────
echo -e "${GRAY}  Cleaning up...${NC}"
lsof -ti:3000,3001,3002,3003,5001 | xargs kill -9 2>/dev/null || true
pkill -f "uvicorn.*api_server" 2>/dev/null || true
sleep 1
> "$ROOT_DIR/logs/rca.log" 2>/dev/null || mkdir -p "$ROOT_DIR/logs" && > "$ROOT_DIR/logs/rca.log"

PYTHON=$(command -v python3 || command -v python)
[ -z "$PYTHON" ] && echo -e "${RED}  ✗ python3 not found${NC}" && exit 1

npm_ensure() {
  [ ! -d "$1/node_modules" ] && echo -e "${YELLOW}         npm install...${NC}" && (cd "$1" && npm install --silent 2>&1 | tail -2)
}

check_port() {
  local port="$1" label="$2" sec="${3:-3}"
  for i in $(seq 1 $sec); do sleep 1; lsof -ti:$port > /dev/null 2>&1 && echo -e "${GREEN}         ✓ $label on :$port${NC}" && return 0; done
  echo -e "${RED}         ✗ $label failed to bind :$port${NC}" && return 1
}

# ── [1/6] Action Agent — runs WITHOUT pipe to avoid SIGPIPE ───────
echo ""
echo -e "${GREEN}  [1/6] Action Agent on :3003...${NC}"
npm_ensure "$ROOT_DIR/action-agent"
cd "$ROOT_DIR/action-agent"
# Write to log file only; we tail it later (avoids SIGPIPE killing node)
node agent.js > "$LOG_DIR/action-agent.log" 2>&1 &
L5_PID=$!
check_port 3003 "Action Agent" 5 || { tail -10 "$LOG_DIR/action-agent.log"; exit 1; }

# ── [2/6] Python FastAPI ───────────────────────────────────────────
echo ""
echo -e "${GREEN}  [2/6] Python FastAPI (Layer 3+4) on :5001...${NC}"
cd "$ROOT_DIR"
command -v ollama &>/dev/null && ! curl -s http://localhost:11434/api/tags > /dev/null 2>&1 && \
  echo -e "${GRAY}         Starting Ollama...${NC}" && ollama serve > "$LOG_DIR/ollama.log" 2>&1 & sleep 3
! $PYTHON -c "import fastapi" 2>/dev/null && \
  echo -e "${YELLOW}         Installing Python deps...${NC}" && \
  $PYTHON -m pip install fastapi uvicorn pydantic --quiet --user 2>&1 | tail -2
$PYTHON -m uvicorn rca-agents.api_server:app --host 0.0.0.0 --port 5001 \
  > "$LOG_DIR/layer34.log" 2>&1 &
L34_PID=$!
echo -e "${GRAY}         Waiting for :5001...${NC}"
for i in 1 2 3 4 5 6 7 8 9 10; do sleep 1; lsof -ti:5001 > /dev/null 2>&1 && break; done
lsof -ti:5001 > /dev/null 2>&1 && echo -e "${GREEN}         ✓ Layer 3+4 on :5001${NC}" || \
  { echo -e "${RED}         ✗ Layer 3+4 failed${NC}"; tail -15 "$LOG_DIR/layer34.log"; exit 1; }

# ── [3/6] Production Service ───────────────────────────────────────
echo ""
echo -e "${GREEN}  [3/6] Production Service on :3001...${NC}"
npm_ensure "$ROOT_DIR/production-service"
cd "$ROOT_DIR/production-service"
npx nodemon --watch routes server.js > "$LOG_DIR/prod-service.log" 2>&1 &
L1_PID=$!
check_port 3001 "Production Service" 4

# ── [4/6] Traffic Generator ────────────────────────────────────────
echo ""
echo -e "${GREEN}  [4/6] Traffic Generator...${NC}"
npm_ensure "$ROOT_DIR/traffic-generator"
cd "$ROOT_DIR/traffic-generator"
node generator.js > "$LOG_DIR/traffic.log" 2>&1 &
TG_PID=$!
sleep 2
kill -0 $TG_PID 2>/dev/null && echo -e "${GREEN}         ✓ Traffic Generator PID=$TG_PID${NC}" || \
  { echo -e "${RED}         ✗ Traffic Generator failed${NC}"; tail -8 "$LOG_DIR/traffic.log"; }

# ── [5/6] Log Agent ───────────────────────────────────────────────
echo ""
echo -e "${GREEN}  [5/6] Log Agent on :3002...${NC}"
npm_ensure "$ROOT_DIR/log-agent"
cd "$ROOT_DIR/log-agent"
node agent.js > "$LOG_DIR/log-agent.log" 2>&1 &
L2_PID=$!
sleep 2
kill -0 $L2_PID 2>/dev/null && echo -e "${GREEN}         ✓ Log Agent PID=$L2_PID${NC}" || \
  { echo -e "${RED}         ✗ Log Agent failed${NC}"; tail -8 "$LOG_DIR/log-agent.log"; }

# ── [6/6] Dashboard ───────────────────────────────────────────────
echo ""
echo -e "${CYAN}  [6/6] Dashboard on :3000...${NC}"
cd "$ROOT_DIR/rca-dashboard"
[ ! -d "node_modules" ] && echo -e "${YELLOW}         Installing dashboard deps...${NC}" && npm install 2>&1 | tail -3
npm run dev > "$LOG_DIR/dashboard.log" 2>&1 &
DASH_PID=$!
sleep 5
kill -0 $DASH_PID 2>/dev/null && echo -e "${GREEN}         ✓ Dashboard PID=$DASH_PID${NC}" || \
  { echo -e "${RED}         ✗ Dashboard failed${NC}"; tail -8 "$LOG_DIR/dashboard.log"; }

# ── Summary ────────────────────────────────────────────────────────
echo ""
echo -e "${CYAN}╔══════════════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║  ✓ Dashboard  →  http://localhost:3000                       ║${NC}"
echo -e "${CYAN}║                                                              ║${NC}"
echo -e "${CYAN}║  Inject fault (new terminal):                                ║${NC}"
echo -e "${YELLOW}║    ./scripts/inject-poison.sh                                ║${NC}"
echo -e "${CYAN}║                                                              ║${NC}"
echo -e "${CYAN}║  Debug any layer:  cat /tmp/rca-logs/<layer>.log             ║${NC}"
echo -e "${CYAN}╚══════════════════════════════════════════════════════════════╝${NC}"
echo ""
echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${CYAN}  LIVE PIPELINE OUTPUT — streaming action-agent + log-agent   ${NC}"
echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

cleanup() {
  echo -e "${YELLOW}\n  Stopping all layers...${NC}"
  kill $L5_PID $L34_PID $L1_PID $TG_PID $L2_PID $DASH_PID 2>/dev/null
  pkill -f "uvicorn.*api_server" 2>/dev/null
  echo -e "${YELLOW}  All stopped.${NC}"
  exit 0
}
trap cleanup INT TERM

# Stream action-agent + log-agent logs to terminal (no tee = no SIGPIPE)
tail -f "$LOG_DIR/action-agent.log" "$LOG_DIR/log-agent.log" &
TAIL_PID=$!

wait $L5_PID 2>/dev/null
kill $TAIL_PID 2>/dev/null
