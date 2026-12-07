#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────
# Multi-Agent RCA — scripts/eval-reset.sh
# Reset the production-service git repo between evaluation trials.
# Does NOT restart any running services.
#
# Usage (between eval trials):
#   ./scripts/eval-reset.sh
# ─────────────────────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
APP_DIR="$ROOT_DIR/production-service"

echo ""
echo "  [eval-reset] Resetting production-service to healthy state..."

cd "$APP_DIR"

# Reset git repo to initial commit (removes all poison + revert commits)
INIT_SHA=$(git log --oneline | tail -1 | awk '{print $1}')
if [ -n "$INIT_SHA" ]; then
  git reset --hard "$INIT_SHA"
  echo "  [eval-reset] ✓ Reset to initial commit: ${INIT_SHA:0:8}"
else
  git checkout -- routes/data.js
  echo "  [eval-reset] ✓ Restored healthy routes/data.js"
fi

# Clear log file
> "$ROOT_DIR/logs/rca.log"
echo "  [eval-reset] ✓ logs/rca.log cleared"

# Clear ChromaDB (embeddings rebuilt fresh on next run)
rm -rf "$ROOT_DIR/chroma_store"
echo "  [eval-reset] ✓ chroma_store cleared"

echo "  [eval-reset] ✓ Ready for next trial — run ./scripts/inject-poison.sh"
echo ""
