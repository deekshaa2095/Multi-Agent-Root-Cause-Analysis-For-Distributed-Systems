"""
Multi-Agent RCA — rca-agents/api_server.py
Layer 3 + 4: FastAPI server wrapping Git Agent + LangGraph Orchestrator.

Exposes:
  POST /run-rca   — receives anomaly, runs Layer 3+4, returns verdict
  GET  /health    — liveness probe

Every call is STATELESS. No files read or written between calls.
ChromaDB collection is cleared and rebuilt on each call so repeated
commits never cause stale-state issues.

Usage:
  uvicorn rca-agents.api_server:app --host 0.0.0.0 --port 5000
  # or from project root:
  python -m uvicorn rca-agents.api_server:app --host 0.0.0.0 --port 5000
"""

import json
import sys
import time
from pathlib import Path
from typing import Any, Dict

from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

SCRIPT_DIR = Path(__file__).parent
ROOT_DIR   = SCRIPT_DIR.parent
CONFIG_FILE = ROOT_DIR / "config.json"

sys.path.insert(0, str(SCRIPT_DIR))

from git_agent    import run_git_agent
from orchestrator import run_orchestrator

# ── Config ─────────────────────────────────────────────────────────────────────
def load_config() -> dict:
    if not CONFIG_FILE.exists():
        raise RuntimeError(f"config.json not found at {CONFIG_FILE}")
    with open(CONFIG_FILE) as f:
        return json.load(f)

CONFIG = None

# ── Lifespan: runs ONLY after uvicorn successfully binds the port ──────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    global CONFIG
    CONFIG = load_config()
    # This block executes only after the socket is bound and accepting connections
    print("\n[L3/4 API] Multi-Agent RCA — Layer 3+4 FastAPI server")
    print(f"[L3/4 API] Config loaded — LLM: {CONFIG['ollama']['llmModel']}")
    print(f"[L3/4 API] Listening on :5001 — ready to accept /run-rca requests\n")
    yield
    # Shutdown
    print("[L3/4 API] Shutting down\n")

# ── FastAPI app ────────────────────────────────────────────────────────────────
app = FastAPI(title="Multi-Agent RCA — Layer 3+4", version="3.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Request model ──────────────────────────────────────────────────────────────
class AnomalyPayload(BaseModel):
    type:              str = "ANOMALY_DETECTED"
    sessionId:         str = ""
    timestamp:         str = ""
    endpoint:          str = "/api/data"
    errorCode:         int = 500
    consecutiveErrors: int = 3
    logSnippet:        str = ""
    detectedAt:        str = ""

class RunRCARequest(BaseModel):
    anomaly: AnomalyPayload

# ── Endpoints ──────────────────────────────────────────────────────────────────
@app.get("/health")
def health():
    return {"status": "ok", "service": "rca-layer34"}

@app.post("/run-rca")
def run_rca(req: RunRCARequest):
    """
    Stateless RCA execution.
    Runs Layer 3 (git agent) + Layer 4 (LangGraph) and returns the verdict.
    ChromaDB is always rebuilt fresh — no stale commit embeddings.
    """
    anomaly = req.anomaly.dict()
    print(f"\n[L3/4 API] /run-rca received — session={anomaly.get('sessionId')} "
          f"ts={anomaly.get('timestamp')}")

    try:
        # ── Layer 3: Git Agent ────────────────────────────────────────────────
        print("[L3/4 API] Running Layer 3: Git Agent...")
        git_context = run_git_agent(anomaly, CONFIG)

        if not git_context:
            print("[L3/4 API] ✗ Layer 3 returned no commits — returning HOLD")
            return {
                "verdict":       "HOLD",
                "rootCause":     "No commits found in temporal window",
                "commitSHA":     "",
                "commitMessage": "",
                "commitDate":    "",
                "confidence":    0.0,
                "reasoning":     "Git agent found no commits near the anomaly timestamp.",
                "locks":         {"temporal": False, "semantic": False, "llm": False},
                "commits":       [],
                "anomalyTimestamp": anomaly.get("timestamp", ""),
                "endpoint":         anomaly.get("endpoint", ""),
                "rcaCompletedAt":   "",
            }

        print(f"[L3/4 API] Layer 3 complete — {len(git_context)} commits ranked")

        # ── Layer 4: LangGraph Orchestrator ──────────────────────────────────
        print("[L3/4 API] Running Layer 4: LangGraph Orchestrator...")
        result       = run_orchestrator(anomaly, git_context, CONFIG)
        final_report = result.get("final_report", {})

        print(f"[L3/4 API] Layer 4 complete — verdict: {final_report.get('verdict', 'HOLD')}")

        return {
            "verdict":          final_report.get("verdict", "HOLD"),
            "rootCause":        final_report.get("rootCause", ""),
            "commitSHA":        final_report.get("commitSHA", ""),
            "commitMessage":    final_report.get("commitMessage", ""),
            "commitDate":       final_report.get("commitDate", ""),
            "confidence":       final_report.get("confidence", 0.0),
            "reasoning":        final_report.get("reasoning", ""),
            "locks":            final_report.get("locks", {"temporal": False, "semantic": False, "llm": False}),
            "commits":          git_context,
            "anomalyTimestamp": anomaly.get("timestamp", ""),
            "endpoint":         anomaly.get("endpoint", ""),
            "rcaCompletedAt":   final_report.get("rcaCompletedAt", ""),
        }

    except Exception as exc:
        print(f"[L3/4 API] ✗ Exception during RCA: {exc}")
        raise HTTPException(status_code=500, detail=str(exc))
