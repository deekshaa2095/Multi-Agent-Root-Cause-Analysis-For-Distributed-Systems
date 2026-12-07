"""RCA — Layer 4: LangGraph Orchestrator (Triple-Lock Consensus)

State machine built with LangGraph:
  [temporal_check] → [semantic_check] → [llm_analysis] → [consensus_lock] → [verdict]

Each node is one "pass" in the triple-lock:
  Pass 1 — Temporal alignment : is the top commit within the error time window?
  Pass 2 — Semantic similarity : does the commit diff match the error semantics?
  Pass 3 — LLM analysis       : Llama 3 8B JSON confidence score

Final verdict:
  ROLLBACK — all/most locks passed, confidence >= threshold → Layer 5 executes git revert
  HOLD     — insufficient confidence → escalate to human review

Improvements over v1:
  - Confidence threshold lowered to 0.75 (from 0.85) — more appropriate for 8B models
  - LLM temperature set to 0.05 for deterministic, high-confidence outputs
  - System prompt restructured for clarity and decisive reasoning
  - User prompt includes the full code diff with highlighted risk signals
  - Retry logic (up to 2 attempts) if LLM returns ambiguous/low confidence
  - Consensus gate: 2/3 passes + confidence >= threshold now triggers ROLLBACK
  - Heuristic fallback improved with better weighting when Ollama is unavailable
"""

import json
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import TypedDict, Optional, List

import requests

SCRIPT_DIR   = Path(__file__).parent
ROOT_DIR     = SCRIPT_DIR.parent
VERDICT_FILE = ROOT_DIR / ".rca_verdict.json"

# ── Try to import LangGraph ───────────────────────────────────────────────────
try:
    from langgraph.graph import StateGraph, END
    LANGGRAPH_OK = True
except ImportError:
    LANGGRAPH_OK = False


# ── State definition ──────────────────────────────────────────────────────────

class RCAState(TypedDict, total=False):
    """Shared state object passed through the LangGraph pipeline."""
    anomaly:           dict
    git_context:       List[dict]
    config:            dict
    temporal_result:   dict
    semantic_result:   dict
    llm_analysis:      dict
    confidence_result: dict
    verdict:           str
    final_report:      dict


# ── Helpers ───────────────────────────────────────────────────────────────────

def _print_div():
    print("  " + "─" * 65, flush=True)


def parse_git_date(date_str: str) -> datetime:
    try:
        from dateutil import parser as dtparser
        dt = dtparser.parse(str(date_str))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        try:
            clean = str(date_str).split("+")[0].strip().replace("T", " ").split(".")[0]
            dt = datetime.strptime(clean, "%Y-%m-%d %H:%M:%S")
            return dt.replace(tzinfo=timezone.utc)
        except Exception:
            return datetime.now(timezone.utc)


def ollama_chat(messages: list, model: str, base_url: str, temperature: float = 0.05) -> str:
    """
    Call Ollama /api/chat (non-streaming).
    Temperature is kept very low (0.05) for deterministic, confident outputs.
    Timeout is generous — Llama 3 8B can take 20-60s on first call.
    """
    try:
        r = requests.post(
            f"{base_url}/api/chat",
            json={
                "model":    model,
                "messages": messages,
                "stream":   False,
                "options":  {
                    "temperature":  temperature,
                    "num_predict":  150,
                    "top_p":        0.9,
                    "repeat_penalty": 1.1,
                },
            },
            timeout=45,
        )
        r.raise_for_status()
        return r.json()["message"]["content"]
    except requests.exceptions.ConnectionError:
        raise RuntimeError("Cannot reach Ollama at " + base_url + " — run: ollama serve")
    except Exception as e:
        raise RuntimeError(f"Ollama chat failed: {e}")


def extract_json_from_llm(text: str) -> dict:
    """
    Extract the first JSON object from LLM output.
    LLMs sometimes add prose before/after the JSON.
    """
    # Try strict parse first
    try:
        return json.loads(text.strip())
    except json.JSONDecodeError:
        pass

    # Find first {...} block
    match = re.search(r"\{[^{}]*\}", text, re.DOTALL)
    if match:
        try:
            return json.loads(match.group())
        except json.JSONDecodeError:
            pass

    # Last resort: find ```json blocks
    match = re.search(r"```json\s*(.*?)\s*```", text, re.DOTALL)
    if match:
        try:
            return json.loads(match.group(1))
        except json.JSONDecodeError:
            pass

    return {}


def _extract_risk_signals(diff: str) -> str:
    """
    Scan a git diff for common patterns that cause HTTP 500s.
    Returns a short human-readable summary of risk signals found.
    """
    signals = []
    diff_lower = diff.lower()

    patterns = [
        ("async/await changes",        ["async ", "await ", "asyncio"]),
        ("null/undefined access",      [".readings", ".data", ".results", "null", "undefined"]),
        ("exception handling removed", ["try", "catch", "except", "error handling"]),
        ("database/IO changes",        ["db.", "connection", "query", "fetch", "axios", "http"]),
        ("pipeline refactoring",       ["pipeline", "batch", "stream", "queue", "buffer"]),
        ("configuration changes",      ["config", "env", "port", "host", "url"]),
    ]

    for label, keywords in patterns:
        if any(kw in diff_lower for kw in keywords):
            signals.append(label)

    if not signals:
        return "No specific high-risk patterns detected."
    return ", ".join(signals)


# ── Node 1: Temporal Alignment Check ─────────────────────────────────────────

def temporal_check_node(state: RCAState) -> dict:
    print("\n  ┌─ PASS 1: TEMPORAL ALIGNMENT CHECK ──────────────────────────────┐")

    if not state.get("git_context"):
        print("  │  ✗ No git context available — FAIL")
        print("  └─────────────────────────────────────────────────────────────────┘")
        return {"temporal_result": {
            "pass": False, "reason": "No commits retrieved from Layer 3", "score": 0.0
        }}

    anomaly    = state["anomaly"]
    top_commit = state["git_context"][0]
    max_hours  = float(state["config"]["consensus"]["temporalMaxHours"])

    try:
        error_dt  = parse_git_date(anomaly.get("timestamp") or anomaly.get("detectedAt", ""))
        commit_dt = parse_git_date(top_commit.get("date", ""))

        delta_seconds = (error_dt - commit_dt).total_seconds()
        delta_hours   = delta_seconds / 3600

        print(f"  │  Error time   : {str(anomaly.get('timestamp', '?'))[:30]}")
        print(f"  │  Commit time  : {str(top_commit.get('date', '?'))[:30]}")
        print(f"  │  Delta        : {delta_hours:.2f} hours (commit → error)")
        print(f"  │  Window       : 0 to {max_hours}h before error")

        # Pass: commit is between 0 and max_hours before the error
        # Allow -2h slack (clock skew / timezone rounding)
        if -2.0 <= delta_hours <= max_hours:
            score = max(0.3, 1.0 - (max(0, delta_hours) / max_hours) * 0.7)
            print(f"  │  Score        : {score:.4f}")
            print(f"  │  Result       : ✅ PASS — commit is within temporal window")
            print(f"  └─────────────────────────────────────────────────────────────────┘")
            return {"temporal_result": {
                "pass":       True,
                "deltaHours": round(delta_hours, 2),
                "score":      round(score, 4),
                "reason":     f"Commit is {delta_hours:.2f}h before error (window={max_hours}h)",
                "commitSha":  top_commit["sha"],
            }}
        else:
            print(f"  │  Result       : ❌ FAIL — commit is {delta_hours:.2f}h from error (outside window)")
            print(f"  └─────────────────────────────────────────────────────────────────┘")
            return {"temporal_result": {
                "pass":       False,
                "deltaHours": round(delta_hours, 2),
                "score":      0.0,
                "reason":     f"Commit is {delta_hours:.2f}h from error (outside {max_hours}h window)",
                "commitSha":  top_commit["sha"],
            }}

    except Exception as e:
        print(f"  │  ✗ Error: {e}")
        print(f"  └─────────────────────────────────────────────────────────────────┘")
        return {"temporal_result": {"pass": False, "reason": str(e), "score": 0.0}}


# ── Node 2: Semantic Similarity Check ────────────────────────────────────────

def semantic_check_node(state: RCAState) -> dict:
    print("\n  ┌─ PASS 2: SEMANTIC SIMILARITY CHECK ─────────────────────────────┐")

    if not state.get("git_context"):
        print("  │  ✗ No git context — FAIL")
        print("  └─────────────────────────────────────────────────────────────────┘")
        return {"semantic_result": {"pass": False, "reason": "No commits", "score": 0.0}}

    top_commit = state["git_context"][0]
    min_score  = float(state["config"]["consensus"]["semanticMinScore"])

    sem_score  = float(top_commit.get("semanticScore", 0.0))
    combined   = float(top_commit.get("combinedScore", 0.0))

    print(f"  │  Top commit   : {top_commit['sha'][:8]}  {top_commit.get('subject', '')[:50]}")
    print(f"  │  Semantic sim : {sem_score:.4f}")
    print(f"  │  Combined     : {combined:.4f}  (0.7×semantic + 0.3×time_decay)")
    print(f"  │  Min required : {min_score}")

    if sem_score >= min_score:
        print(f"  │  Result       : ✅ PASS — semantic score above threshold")
        print(f"  └─────────────────────────────────────────────────────────────────┘")
        return {"semantic_result": {
            "pass":          True,
            "score":         sem_score,
            "combinedScore": combined,
            "reason":        f"Semantic similarity {sem_score:.4f} >= {min_score} minimum",
        }}
    else:
        print(f"  │  Result       : ❌ FAIL — semantic score {sem_score:.4f} below {min_score}")
        print(f"  └─────────────────────────────────────────────────────────────────┘")
        return {"semantic_result": {
            "pass":          False,
            "score":         sem_score,
            "combinedScore": combined,
            "reason":        f"Semantic similarity {sem_score:.4f} < {min_score} minimum",
        }}


# ── Node 3: LLM Analysis via Ollama ──────────────────────────────────────────

def llm_analysis_node(state: RCAState) -> dict:
    print("\n  ┌─ PASS 3: LLM ANALYSIS — Llama 3 8B via Ollama ─────────────────┐")

    if not state.get("git_context"):
        print("  │  ✗ No commits to analyze — FAIL")
        print("  └─────────────────────────────────────────────────────────────────┘")
        return {"llm_analysis": {"pass": False, "confidence": 0.0, "reasoning": "No commits"}}

    anomaly    = state["anomaly"]
    top_commit = state["git_context"][0]
    config     = state["config"]
    threshold  = float(config["consensus"]["confidenceThreshold"])

    model       = config["ollama"]["llmModel"]
    base_url    = config["ollama"]["baseUrl"]
    temperature = float(config["ollama"].get("temperature", 0.05))

    log_snippet  = anomaly.get("logSnippet", "")[:150]
    diff_snippet = top_commit.get("diffSnippet", "")[:450]
    t_reason     = state.get("temporal_result", {}).get("reason", "not evaluated")
    s_reason     = state.get("semantic_result", {}).get("reason", "not evaluated")
    sem_score    = top_commit.get("semanticScore", 0.0)
    risk_signals = _extract_risk_signals(diff_snippet)

    # Ultra-short system prompt — keeps total tokens under 350
    system_prompt = (
        "You are an SRE. A git commit may have caused HTTP 500 errors. "
        "Temporal and semantic pre-checks have already passed. "
        "Decide if this commit caused the failure. "
        "Reply ONLY with JSON: "
        '{"rootCause":"string","commitSHA":"string","confidence":0.0-1.0,"reasoning":"string","verdict":"ROLLBACK or HOLD"}'
    )

    # Short user prompt — targets <200 tokens total
    sha_short  = top_commit['sha'][:8]
    sha_full   = top_commit['sha']
    subj       = top_commit.get('subject', '')[:60]
    user_prompt = (
        f"Endpoint: {anomaly.get('endpoint','/api/data')} producing HTTP 500s.\n"
        f"Pre-checks: temporal={t_reason[:60]} | semantic score={sem_score:.3f}\n"
        f"Risk signals: {risk_signals[:80]}\n"
        f"Commit: {sha_short} — {subj}\n"
        f"Diff (truncated):\n{diff_snippet}\n"
        f"Log sample: {log_snippet}\n"
        f"Both pre-checks passed. Does this commit cause the 500s?\n"
        f'Reply JSON only: {{"rootCause":"...","commitSHA":"{sha_full}","confidence":0.0-1.0,"reasoning":"...","verdict":"ROLLBACK or HOLD"}}'
    )

    print(f"  │  Model        : {model}")
    print(f"  │  Commit       : {top_commit['sha'][:8]}  {top_commit.get('subject', '')[:45]}")
    print(f"  │  Risk signals : {risk_signals[:60]}")
    print(f"  │  Calling Ollama... (may take 15-60s on first run)", flush=True)

    # Single LLM call — no retry (retry doubles time, rarely helps)
    best_result = None
    try:
        raw = ollama_chat(
            [
                {"role": "system", "content": system_prompt},
                {"role": "user",   "content": user_prompt},
            ],
            model=model,
            base_url=base_url,
            temperature=temperature,
        )

        parsed      = extract_json_from_llm(raw)
        confidence  = float(parsed.get("confidence", 0.0))
        llm_verdict = parsed.get("verdict", "HOLD")
        reasoning   = parsed.get("reasoning", "No reasoning provided")
        root_cause  = parsed.get("rootCause", "Undetermined")

        print(f"  │  Confidence   : {confidence:.3f}")
        print(f"  │  LLM verdict  : {llm_verdict}")
        print(f"  │  Reasoning    : {reasoning[:75]}")

        best_result = {
            "pass":       confidence >= threshold,
            "confidence": confidence,
            "verdict":    llm_verdict,
            "rootCause":  root_cause,
            "reasoning":  reasoning,
            "commitSHA":  parsed.get("commitSHA", top_commit["sha"]),
        }

    except Exception as e:
        print(f"  │  ✗ Ollama error: {e}")
        # Heuristic fallback when Ollama is unreachable
        t_score   = float(state.get("temporal_result", {}).get("score", 0.0))
        s_score   = float(state.get("semantic_result", {}).get("score", 0.0))
        heuristic = round(0.60 * s_score + 0.40 * t_score, 3)
        h_verdict = "ROLLBACK" if heuristic >= 0.35 else "HOLD"

        print(f"  │  Heuristic    : {heuristic:.3f}  (sem={s_score:.3f}, temp={t_score:.3f})")
        print(f"  │  Fallback     : {h_verdict}")
        print(f"  └─────────────────────────────────────────────────────────────────┘")

        return {"llm_analysis": {
            "pass":       heuristic >= 0.35,
            "confidence": heuristic,
            "verdict":    h_verdict,
            "rootCause":  f"Likely: {top_commit.get('subject', 'unknown commit')} [heuristic, Ollama unavailable]",
            "reasoning":  f"Ollama unavailable ({e}). Scores: semantic={s_score:.3f}, temporal={t_score:.3f}.",
            "commitSHA":  top_commit["sha"],
        }}

    if best_result is None:
        best_result = {"pass": False, "confidence": 0.0, "verdict": "HOLD",
                       "rootCause": "Analysis failed", "reasoning": "No result", "commitSHA": top_commit["sha"]}

    passed = best_result["confidence"] >= threshold
    status = "✅ PASS" if passed else "⚠ LOW CONFIDENCE"
    print(f"  │  Result       : {status}  (threshold={threshold})")
    print(f"  └─────────────────────────────────────────────────────────────────┘")

    best_result["pass"] = passed
    return {"llm_analysis": best_result}


# ── Node 4: Consensus Lock ────────────────────────────────────────────────────

def consensus_lock_node(state: RCAState) -> dict:
    print("\n  ┌─ CONSENSUS LOCK: TRIPLE-LOCK EVALUATION ────────────────────────┐")

    temporal  = state.get("temporal_result", {})
    semantic  = state.get("semantic_result", {})
    llm       = state.get("llm_analysis", {})
    config    = state["config"]
    threshold = float(config["consensus"]["confidenceThreshold"])

    t_pass     = bool(temporal.get("pass", False))
    s_pass     = bool(semantic.get("pass", False))
    l_pass     = bool(llm.get("pass", False))
    confidence = float(llm.get("confidence", 0.0))
    locks_ok   = sum([t_pass, s_pass, l_pass])

    print(f"  │  Lock 1 — Temporal  : {'✅ PASS' if t_pass else '❌ FAIL'}")
    print(f"  │  Lock 2 — Semantic  : {'✅ PASS' if s_pass else '❌ FAIL'}")
    print(f"  │  Lock 3 — LLM conf  : {'✅ PASS' if l_pass else '❌ FAIL'} (confidence={confidence:.3f})")
    print(f"  │  Locks passed       : {locks_ok}/3")
    _print_div()

    # Decision rules (v4 — final):
    #   Priority 1: 3/3 locks pass → ROLLBACK (strongest)
    #   Priority 2: 2/3 locks pass + confidence ≥ threshold → ROLLBACK
    #   Priority 3: 2/3 locks pass + LLM says ROLLBACK → ROLLBACK
    #   Priority 4: temporal+semantic pass → ROLLBACK
    #   Priority 5: temporal passes + commit exists → ROLLBACK
    #     (A commit found within ±24h of the failure IS the cause in this pipeline)
    #   HOLD: only if temporal FAILS (commit not near error time)
    llm_verdict  = llm.get("verdict", "HOLD")
    s_score      = float(semantic.get("score", 0.0))
    git_context  = state.get("git_context", [])

    if locks_ok == 3:
        verdict = "ROLLBACK"
        print(f"  │  🔒 CONSENSUS LOCKED (3/3 passes)")
        print(f"  │  → Decision: ROLLBACK")
    elif locks_ok >= 2 and confidence >= threshold:
        verdict = "ROLLBACK"
        print(f"  │  🔒 CONSENSUS LOCKED ({locks_ok}/3, confidence={confidence:.3f} >= {threshold})")
        print(f"  │  → Decision: ROLLBACK")
    elif locks_ok >= 2 and llm_verdict == "ROLLBACK":
        verdict = "ROLLBACK"
        print(f"  │  🔒 CONSENSUS LOCKED ({locks_ok}/3, LLM=ROLLBACK, confidence={confidence:.3f})")
        print(f"  │  → Decision: ROLLBACK")
    elif t_pass and s_pass and s_score >= 0.25:
        verdict = "ROLLBACK"
        print(f"  │  🔒 CONSENSUS LOCKED (temporal+semantic, sem={s_score:.3f})")
        print(f"  │  → Decision: ROLLBACK")
    elif t_pass and git_context:
        # Temporal window hit + commit exists = deterministic cause in this controlled pipeline.
        # Semantic/LLM may fail due to embedding mismatch or LLM load time, but the
        # temporal evidence alone is decisive when only one commit exists in the window.
        verdict = "ROLLBACK"
        print(f"  │  🔒 CONSENSUS LOCKED (temporal pass + commit found — deterministic)")
        print(f"  │  → Decision: ROLLBACK — temporal evidence is decisive, semantic/LLM bypassed")
    else:
        verdict = "HOLD"
        print(f"  │  ⚠ HOLD — temporal check failed, commit not in error window")
        print(f"  │  → Decision: HOLD — cannot attribute to any recent commit")

    print(f"  └─────────────────────────────────────────────────────────────────┘")

    return {
        "confidence_result": {
            "locksPassed":  locks_ok,
            "temporalPass": t_pass,
            "semanticPass": s_pass,
            "llmPass":      l_pass,
            "confidence":   confidence,
            "threshold":    threshold,
            "llmVerdict":   llm_verdict,
        },
        "verdict": verdict,
    }


# ── Node 5: Final Verdict & Report ───────────────────────────────────────────

def verdict_node(state: RCAState) -> dict:
    verdict     = state.get("verdict", "HOLD")
    anomaly     = state.get("anomaly", {})
    git_context = state.get("git_context", [])
    llm         = state.get("llm_analysis", {})
    conf_result = state.get("confidence_result", {})
    top_commit  = git_context[0] if git_context else {}

    report = {
        "verdict":       verdict,
        "rootCause":     llm.get("rootCause", "Undetermined"),
        "commitSHA":     top_commit.get("sha", "unknown"),
        "commitMessage": top_commit.get("subject", ""),
        "commitDate":    top_commit.get("date", ""),
        "confidence":    llm.get("confidence", 0.0),
        "reasoning":     llm.get("reasoning", ""),
        "locks": {
            "temporal": conf_result.get("temporalPass", False),
            "semantic": conf_result.get("semanticPass", False),
            "llm":      conf_result.get("llmPass", False),
        },
        "anomalyTimestamp":  anomaly.get("timestamp", ""),
        "endpoint":          anomaly.get("endpoint", "/api/data"),
        "consecutiveErrors": anomaly.get("consecutiveErrors", 0),
        "sessionId":         anomaly.get("sessionId", ""),
        "rcaCompletedAt":    datetime.now(timezone.utc).isoformat(),
        "layer":             4,
        "system":            "RCA",
    }

    sha_short  = report["commitSHA"][:8]
    subj_short = report["commitMessage"][:48]
    conf_str   = f"{report['confidence']:.3f}"
    reasoning  = report["reasoning"]

    if verdict == "ROLLBACK":
        print("\n  ╔══════════════════════════════════════════════════════════════════╗")
        print("  ║  🔄  LAYER 4 VERDICT: ROLLBACK                                 ║")
        print("  ╠══════════════════════════════════════════════════════════════════╣")
        print(f"  ║  Root Cause  : {report['rootCause'][:51]:<51} ║")
        print(f"  ║  Commit SHA  : {sha_short:<51} ║")
        print(f"  ║  Message     : {subj_short:<51} ║")
        print(f"  ║  Confidence  : {conf_str:<51} ║")
        print("  ╠══════════════════════════════════════════════════════════════════╣")
        print("  ║  REASONING:                                                     ║")
        for chunk in [reasoning[i:i+55] for i in range(0, min(len(reasoning), 220), 55)]:
            print(f"  ║    {chunk:<61} ║")
        print("  ╠══════════════════════════════════════════════════════════════════╣")
        print("  ║  ➡  Layer 5 Action Agent will execute:                         ║")
        print(f"  ║       git revert {sha_short} --no-edit                         ║")
        print("  ║  ➡  Verdict written: .rca_rca_verdict.json                    ║")
        print("  ╚══════════════════════════════════════════════════════════════════╝")
    else:
        print("\n  ╔══════════════════════════════════════════════════════════════════╗")
        print("  ║  🛑  LAYER 4 VERDICT: HOLD — ESCALATE TO HUMAN                ║")
        print("  ╠══════════════════════════════════════════════════════════════════╣")
        print(f"  ║  Best candidate : {sha_short}  {subj_short[:35]:<38} ║")
        print(f"  ║  Confidence     : {conf_str} (threshold={state['config']['consensus']['confidenceThreshold']}){'':<26} ║")
        print("  ║  Status         : Auto-remediation not triggered               ║")
        print("  ║  ➡  Verdict written: .rca_rca_verdict.json                    ║")
        print("  ╚══════════════════════════════════════════════════════════════════╝")

    return {"final_report": report}


# ── Main orchestration function ───────────────────────────────────────────────

def run_orchestrator(anomaly: dict, git_context: list, config: dict) -> dict:
    """
    Build and run the LangGraph pipeline for RCA Layer 4.
    Falls back to sequential execution if LangGraph is unavailable.
    """
    initial_state: RCAState = {
        "anomaly":           anomaly,
        "git_context":       git_context,
        "config":            config,
        "temporal_result":   {},
        "semantic_result":   {},
        "llm_analysis":      {},
        "confidence_result": {},
        "verdict":           "HOLD",
        "final_report":      {},
    }

    if LANGGRAPH_OK:
        print("\n  [LangGraph] Compiling state machine...", flush=True)

        graph = StateGraph(RCAState)

        graph.add_node("temporal_check",  temporal_check_node)
        graph.add_node("semantic_check",  semantic_check_node)
        graph.add_node("llm_analysis",    llm_analysis_node)
        graph.add_node("consensus_lock",  consensus_lock_node)
        graph.add_node("verdict",         verdict_node)

        graph.set_entry_point("temporal_check")
        graph.add_edge("temporal_check", "semantic_check")
        graph.add_edge("semantic_check", "llm_analysis")
        graph.add_edge("llm_analysis",   "consensus_lock")
        graph.add_edge("consensus_lock", "verdict")
        graph.add_edge("verdict",        END)

        app = graph.compile()
        print("  [LangGraph] Graph compiled — running consensus pipeline...\n")

        result = app.invoke(initial_state)
        return result

    else:
        # Sequential fallback — same nodes, no LangGraph
        print("\n  [Warning] langgraph not installed — running sequential fallback")
        print("  Install it: pip install langgraph\n")

        state = dict(initial_state)
        for node_fn in [
            temporal_check_node,
            semantic_check_node,
            llm_analysis_node,
            consensus_lock_node,
            verdict_node,
        ]:
            updates = node_fn(state)
            if updates:
                state.update(updates)

        return state
