# Multi-Agent Consensus Root Cause Analysis for Distributed Systems

## Overview

An AI-powered system designed to automate Root Cause Analysis (RCA) and recovery in distributed applications.

The system detects application failures, analyzes recent Git commits to identify potential causes, and uses multiple AI agents to make rollback decisions through a consensus mechanism.

## Key Features

- Real-time anomaly detection using application logs.
- Automated Git commit analysis.
- Semantic similarity-based commit ranking.
- Multi-agent coordination using LangGraph.
- Triple-Lock Consensus for rollback decisions.
- Automated rollback validation and recovery verification.
- Real-time monitoring dashboard.

## Architecture

The system consists of five layers:

1. **Production Service:** Node.js Express server generates traffic and records application logs.
2. **Log Agent:** Monitors logs and detects repeated HTTP 500 errors.
3. **RCA Engine:** Python-based agents retrieve Git commits, perform semantic search, and evaluate potential root causes.
4. **Validation Gate:** Validates rollback decisions before execution.
5. **Action Agent:** Performs Git rollback and verifies service recovery.

## Triple-Lock Consensus

The system requires three conditions to pass before recommending a rollback:

- **Temporal Alignment:** Checks whether the commit falls within the incident time window (±24 hours).
- **Semantic Similarity:** Compares commit changes with error context using Sentence Transformers and ChromaDB (threshold ≥ 0.25).
- **LLM Confidence:** Uses Llama 3 8B to evaluate the suspected commit (threshold ≥ 0.55).

**Decision:** All three pass → ROLLBACK; otherwise → HOLD for human review.

## Technology Stack

- **Backend:** Node.js, Express.js, Python
- **AI Orchestration:** LangGraph
- **LLM:** Llama 3 8B
- **Semantic Search:** Sentence Transformers, ChromaDB
- **Communication:** Socket.io
- **Frontend:** Next.js
- **Version Control:** Git

## Workflow

1. Generate application traffic.
2. Detect repeated API failures.
3. Retrieve recent Git commits.
4. Rank commits using semantic similarity.
5. Apply Triple-Lock Consensus.
6. Validate the rollback decision.
7. Execute rollback if approved.
8. Verify recovery through health checks.

## Future Enhancements

- Support for multiple simultaneous incidents.
- Integration with cloud monitoring platforms.
- Improved root cause identification using historical incident data.
- Human approval for high-impact production changes.

## Disclaimer

This project is a prototype designed to demonstrate automated incident detection, root cause analysis, and recovery in a controlled environment.
