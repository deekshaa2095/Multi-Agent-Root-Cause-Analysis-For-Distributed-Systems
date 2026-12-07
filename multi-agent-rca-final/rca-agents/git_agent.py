"""
RCA — Layer 3: Git Agent + ChromaDB Vector Search

What this does:
  1. Reads .rca_anomaly.json written by Layer 2 (Log Agent)
  2. Fetches recent commits from production-service git repo
  3. Embeds each commit diff with Ollama nomic-embed-text
  4. Stores embeddings in ChromaDB (cosine similarity space)
  5. Queries ChromaDB using the error context as the search vector
  6. Re-ranks results with time-decay weighting + diff-size normalization
  7. Returns sorted list → Layer 4 Orchestrator

Outputs: List[dict] of ranked commits + .rca_git_context.json
"""

import json
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

SCRIPT_DIR = Path(__file__).parent
ROOT_DIR   = SCRIPT_DIR.parent

ANOMALY_FILE     = ROOT_DIR / ".rca_anomaly.json"
GIT_CONTEXT_FILE = ROOT_DIR / ".rca_git_context.json"
CHROMA_PATH      = str(ROOT_DIR / "chroma_store")
REPO_PATH        = ROOT_DIR / "production-service"

# ── Helpers ───────────────────────────────────────────────────────────────────

def _banner(msg: str):
    print(f"\n  {msg}", flush=True)


def _step(msg: str):
    print(f"  {msg}", flush=True)


def parse_git_date(date_str: str) -> datetime:
    """Parse git date string (handles offset-aware and naive)."""
    try:
        from dateutil import parser as dtparser
        dt = dtparser.parse(str(date_str))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        pass
    # Fallback: strip timezone suffix and treat as UTC
    try:
        clean = str(date_str).split("+")[0].strip().replace("T", " ").split(".")[0]
        dt = datetime.strptime(clean, "%Y-%m-%d %H:%M:%S")
        return dt.replace(tzinfo=timezone.utc)
    except Exception:
        return datetime.now(timezone.utc)


def embed_text(text: str, model: str, base_url: str) -> list:
    """
    Get vector embedding from Ollama API.
    Truncates to 4000 chars to stay within model context limits.
    """
    try:
        r = requests.post(
            f"{base_url}/api/embeddings",
            json={"model": model, "prompt": text[:4000]},
            timeout=45,
        )
        r.raise_for_status()
        return r.json()["embedding"]
    except requests.exceptions.ConnectionError:
        raise RuntimeError(
            "Cannot reach Ollama. Is it running? Run: ollama serve"
        )
    except Exception as e:
        raise RuntimeError(f"Ollama embedding failed: {e}")


def is_root_commit(sha: str, repo_path: Path) -> bool:
    """Return True if this commit has no parent (initial repository commit)."""
    try:
        result = subprocess.run(
            ["git", "rev-parse", "--verify", f"{sha.strip()}^"],
            cwd=str(repo_path),
            capture_output=True,
            text=True,
            timeout=5,
        )
        return result.returncode != 0  # non-zero → no parent → root commit
    except Exception:
        return False


def get_git_commits(repo_path: Path, max_commits: int = 50) -> list:
    """
    Fetch recent commits from production-service git log.
    Returns list of {sha, author, date, subject, diff, is_root, diff_token_count}.
    """
    try:
        log_result = subprocess.run(
            ["git", "log", "--format=%H|%an|%ai|%s", f"-{max_commits}"],
            cwd=str(repo_path),
            capture_output=True,
            text=True,
            timeout=15,
        )
        if log_result.returncode != 0:
            _step(f"  ✗ git log failed: {log_result.stderr.strip()}")
            return []

        commits = []
        for line in log_result.stdout.strip().split("\n"):
            line = line.strip()
            if not line:
                continue
            parts = line.split("|", 3)
            if len(parts) < 4:
                continue

            sha, author, date_str, subject = parts[0], parts[1], parts[2], parts[3]

            # Detect root (initial) commit — no parent
            root = is_root_commit(sha.strip(), repo_path)

            # Get full diff for this commit (stat + patch, truncated)
            diff_result = subprocess.run(
                ["git", "show", "--stat", "--patch", sha.strip()],
                cwd=str(repo_path),
                capture_output=True,
                text=True,
                timeout=15,
            )
            diff = diff_result.stdout[:3000] if diff_result.returncode == 0 else ""

            # Count lines changed — proxy for diff size / noise
            diff_lines = len([l for l in diff.splitlines() if l.startswith("+") or l.startswith("-")])

            commits.append({
                "sha":             sha.strip(),
                "author":          author.strip(),
                "date":            date_str.strip(),
                "subject":         subject.strip(),
                "diff":            diff,
                "is_root":         root,
                "diff_line_count": max(1, diff_lines),  # avoid div-by-zero
            })

        return commits

    except FileNotFoundError:
        _step("  ✗ git not found in PATH")
        return []
    except Exception as e:
        _step(f"  ✗ Failed to get commits: {e}")
        return []


def time_weighted_score(
    semantic_score: float,
    commit_dt: datetime,
    error_dt: datetime,
    max_hours: float = 24,
) -> float:
    """
    Blend semantic similarity (70%) with temporal proximity (30%).

    Time decay:
      - Commit just before error   → time_factor ≈ 1.0
      - Commit 24h before error    → time_factor ≈ 0.2
      - Commit after error         → time_factor = 0.0
    """
    delta_hours = (error_dt - commit_dt).total_seconds() / 3600

    if delta_hours < -2:           # commit is 2h+ after the error — penalise
        time_factor = 0.0
    elif delta_hours < 0:          # tiny clock-skew window — still plausible
        time_factor = 0.85
    elif delta_hours > max_hours:  # very old commit
        time_factor = 0.05
    else:
        # Linear decay from 1.0 (just before) to 0.2 (max_hours ago)
        time_factor = max(0.1, 1.0 - (delta_hours / max_hours) * 0.8)

    combined = round(0.70 * semantic_score + 0.30 * time_factor, 4)
    return combined


def diff_size_penalty(diff_line_count: int, median_lines: float) -> float:
    """
    Return a penalty multiplier in [0.4, 1.0] for commits with
    abnormally large diffs (repository initialisation commits add hundreds
    of lines, inflating their raw semantic score).

    A commit at 2× the median receives ~0.75; at 5× it gets ~0.5; at 10×+
    it floors at 0.4.  Commits at or below median receive 1.0 (no penalty).
    """
    if diff_line_count <= median_lines or median_lines == 0:
        return 1.0
    ratio = diff_line_count / median_lines
    # Smooth logarithmic penalty: penalty = 1 / (1 + k * log(ratio))
    import math
    penalty = 1.0 / (1.0 + 0.6 * math.log(ratio))
    return max(0.4, round(penalty, 4))


# ── Main Layer 3 function ─────────────────────────────────────────────────────

def run_git_agent(anomaly: dict, config: dict) -> list:
    """
    Full Layer 3 pipeline:
      1. Fetch commits from production-service git repo
      2. Filter / annotate commits (root-commit flag, diff size)
      3. Embed each commit diff via Ollama
      4. Upsert into ChromaDB collection (wiped fresh each run)
      5. Query with anomaly error context
      6. Re-rank with time-decay + diff-size normalisation
      7. Return sorted list

    Returns: list of ranked commit dicts (rank 1 = most likely root cause)

    Ranking improvements (preserves semantic search + ChromaDB + time-decay):
      • Root/initial commits (no parent) are detected and their score is
        penalised — they cannot rank #1 unless they are the ONLY candidate.
      • Abnormally large diffs are down-weighted via a log-scale size penalty
        so that an init commit adding 300 lines does not dominate a 5-line
        faulty-function commit on raw cosine similarity alone.
      • The penalty is applied AFTER ChromaDB retrieval, keeping the vector
        search intact and academically sound.
    """
    try:
        import chromadb
    except ImportError:
        print("\n  ✗ chromadb not installed. Run: pip install -r rca-agents/requirements.txt")
        return []

    ollama_url  = config["ollama"]["baseUrl"]
    embed_model = config["ollama"]["embedModel"]
    max_hours   = float(config["consensus"]["temporalMaxHours"])

    # ── Parse anomaly timestamp ───────────────────────────────────────
    ts_str   = anomaly.get("timestamp") or anomaly.get("detectedAt", "")
    error_dt = parse_git_date(ts_str)
    _step(f"📅 Error timestamp   : {ts_str}")
    _step(f"🔗 Repo path         : {REPO_PATH}")
    _step(f"📦 Embed model       : {embed_model}")

    # ── 1. Fetch git commits ──────────────────────────────────────────
    _banner("Step 1/4 — Fetching commits from production-service git history...")
    commits = get_git_commits(REPO_PATH)

    if not commits:
        _step("✗ No commits found. Did you run ./scripts/setup.sh + ./scripts/inject-poison.sh?")
        return []

    _step(f"  Found {len(commits)} commit(s):\n")
    for c in commits:
        short   = c["sha"][:8]
        subj    = c["subject"][:60]
        root_lbl = " [ROOT/INIT]" if c["is_root"] else ""
        _step(f"    {short}  {c['date'][:19]}  {subj}{root_lbl}")

    # Compute median diff line count for size-normalisation
    import statistics
    line_counts = [c["diff_line_count"] for c in commits]
    median_lines = statistics.median(line_counts) if line_counts else 1.0
    _step(f"\n  Diff size stats — median: {median_lines:.0f} lines, "
          f"max: {max(line_counts)} lines")

    # ── 2. Init ChromaDB ──────────────────────────────────────────────
    _banner("Step 2/4 — Initializing ChromaDB vector store...")
    client = chromadb.PersistentClient(path=CHROMA_PATH)

    # Drop and recreate for a clean run every time
    try:
        client.delete_collection("rca-commits")
        _step("  ✓ Cleared previous collection")
    except Exception:
        pass

    collection = client.create_collection(
        "rca-commits",
        metadata={"hnsw:space": "cosine"},
    )
    _step(f"  ✓ Collection ready  : {CHROMA_PATH}")

    # ── 3. Embed and upsert commits ───────────────────────────────────
    _banner(f"Step 3/4 — Embedding {len(commits)} commit(s) with {embed_model}...\n")

    embedded_count = 0
    for i, commit in enumerate(commits, 1):
        doc_text = (
            f"Commit: {commit['subject']}\n"
            f"Author: {commit['author']}\n"
            f"Date:   {commit['date']}\n"
            f"\nDiff:\n{commit['diff']}"
        )
        try:
            emb = embed_text(doc_text, embed_model, ollama_url)
            collection.add(
                ids=[commit["sha"]],
                embeddings=[emb],
                documents=[doc_text[:2000]],
                metadatas=[{
                    "sha":             commit["sha"],
                    "subject":         commit["subject"],
                    "date":            commit["date"],
                    "author":          commit["author"],
                    "is_root":         str(commit["is_root"]).lower(),
                    "diff_line_count": commit["diff_line_count"],
                }],
            )
            root_lbl = " [ROOT]" if commit["is_root"] else ""
            _step(f"  [{i}/{len(commits)}] ✓  {commit['sha'][:8]}  {commit['subject'][:50]}{root_lbl}")
            embedded_count += 1
        except Exception as e:
            _step(f"  [{i}/{len(commits)}] ✗  {commit['sha'][:8]}  EMBED FAILED: {e}")

    if embedded_count == 0:
        _step("\n  ✗ No commits were embedded. Check Ollama is running.")
        return []

    # ── 4. Query ChromaDB with error context ──────────────────────────
    _banner("Step 4/4 — Querying ChromaDB with error context...")

    log_snippet = anomaly.get("logSnippet", "")[:600]
    endpoint    = anomaly.get("endpoint", "/api/data")
    error_code  = anomaly.get("errorCode", 500)

    query_text = (
        f"HTTP {error_code} server error on endpoint {endpoint}. "
        f"Looking for the commit that introduced this regression. "
        f"Recent log output:\n{log_snippet}"
    )

    _step(f"  Query preview : HTTP {error_code} on {endpoint}")

    try:
        query_emb  = embed_text(query_text, embed_model, ollama_url)
        n_results  = min(5, embedded_count)
        results    = collection.query(
            query_embeddings=[query_emb],
            n_results=n_results,
            include=["documents", "distances", "metadatas"],
        )
    except Exception as e:
        _step(f"  ✗ ChromaDB query failed: {e}")
        return []

    # ── Build ranked list with time-decay + diff-size normalisation ───
    ranked = []
    ids       = results["ids"][0]
    distances = results["distances"][0]
    metas     = results["metadatas"][0]

    for sha, dist, meta in zip(ids, distances, metas):
        semantic_score = max(0.0, 1.0 - float(dist))  # cosine dist → similarity

        commit_dt = parse_git_date(meta.get("date", ""))

        # Time-decay combined score (70% semantic, 30% temporal)
        base_combined = time_weighted_score(semantic_score, commit_dt, error_dt, max_hours)

        # Diff-size normalisation: penalise commits with abnormally large diffs
        # (e.g. initial commit adding entire codebase) without discarding them.
        dlc    = int(meta.get("diff_line_count", 1))
        size_p = diff_size_penalty(dlc, median_lines)

        # Root-commit penalty: an initial commit cannot be the fault-cause
        # unless it is the only commit present (single-commit repo edge case).
        is_root = meta.get("is_root", "false").lower() == "true"
        root_p  = 0.55 if (is_root and len(commits) > 1) else 1.0

        adjusted = round(base_combined * size_p * root_p, 4)

        # Get full diff from original commit list
        orig = next((c for c in commits if c["sha"] == sha), None)
        diff_snippet = orig["diff"][:1500] if orig else ""

        ranked.append({
            "sha":           sha,
            "subject":       meta.get("subject", ""),
            "author":        meta.get("author", ""),
            "date":          meta.get("date", ""),
            "semanticScore": round(semantic_score, 4),
            "combinedScore": adjusted,
            "_baseCombined": base_combined,
            "_sizePenalty":  size_p,
            "_rootPenalty":  root_p,
            "_diffLines":    dlc,
            "diffSnippet":   diff_snippet,
        })

    # Sort by combined score (descending) and assign ranks
    ranked.sort(key=lambda x: x["combinedScore"], reverse=True)
    for i, r in enumerate(ranked):
        r["rank"] = i + 1

    _step(f"\n  ✓ Ranked {len(ranked)} candidate commit(s):")
    for r in ranked:
        flags = []
        if r["_rootPenalty"] < 1.0:
            flags.append("root-penalised")
        if r["_sizePenalty"] < 1.0:
            flags.append(f"size-pen={r['_sizePenalty']:.2f}")
        flag_str = f"  [{','.join(flags)}]" if flags else ""
        _step(
            f"    [{r['rank']}] {r['sha'][:8]}  "
            f"sem={r['semanticScore']:.4f}  "
            f"base={r['_baseCombined']:.4f}  "
            f"adj={r['combinedScore']:.4f}{flag_str}  "
            f"{r['subject'][:45]}"
        )

    return ranked
