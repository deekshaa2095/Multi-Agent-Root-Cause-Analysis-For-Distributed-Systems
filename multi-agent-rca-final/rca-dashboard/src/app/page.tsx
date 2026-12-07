'use client';
import { useRCA } from '@/lib/socket';
import { IncidentBanner }      from '@/components/IncidentBanner';
import { ErrorFrequencyChart } from '@/components/ErrorFrequencyChart';
import { ConsensusPanel }      from '@/components/ConsensusPanel';
import { CommitRanking }       from '@/components/CommitRanking';
import { RollbackDecision }    from '@/components/RollbackDecision';
import { RecoveryTimeline }    from '@/components/RecoveryTimeline';
import { LiveLogFeed }         from '@/components/LiveLogFeed';
import { DependencyGraph }     from '@/components/DependencyGraph';
import { EvaluationMetrics }   from '@/components/EvaluationMetrics';
import { RCASummary }          from '@/components/RCASummary';
import type { IncidentPhase }  from '@/types/rca';

// Phase → label + colour
const PHASE_META: Record<IncidentPhase, { label: string; dot: string }> = {
  monitoring:     { label: 'Monitoring',        dot: 'bg-green-400'  },
  incident_active:{ label: 'Incident Active',   dot: 'bg-red-500 pulse-red' },
  analyzing:      { label: 'Analyzing',         dot: 'bg-yellow-400' },
  consensus:      { label: 'Consensus',         dot: 'bg-blue-400'   },
  validating:     { label: 'Validating',        dot: 'bg-purple-400' },
  simulating:     { label: 'Simulating',        dot: 'bg-orange-400' },
  rolling_back:   { label: 'Rolling Back',      dot: 'bg-orange-500' },
  verifying:      { label: 'Verifying',         dot: 'bg-yellow-400' },
  healed:         { label: 'Healed ✓',          dot: 'bg-green-500'  },
  hold:           { label: 'Hold — Review',     dot: 'bg-gray-400'   },
};

export default function Dashboard() {
  const rca = useRCA();
  const meta = PHASE_META[rca.phase] ?? { label: rca.phase, dot: 'bg-gray-400' };

  return (
    <div className="min-h-screen bg-white">

      {/* ── Header ─────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-40 bg-white border-b border-rca-border shadow-sm">
        <div className="max-w-screen-2xl mx-auto px-6 py-3 flex items-center justify-between">

          {/* Logo */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-rca-blueLight flex items-center justify-center">
              <span className="text-lg font-bold text-rca-blue">I</span>
            </div>
            <div>
              <div className="text-base font-bold text-gray-900 leading-none">Multi-Agent RCA</div>
              <div className="text-xs text-gray-400 leading-none mt-0.5">Multi-Agent Consensus RCA</div>
            </div>
          </div>

          {/* Centre — phase badge */}
          <div className="flex items-center gap-2 px-4 py-1.5 rounded-full border border-rca-border bg-gray-50">
            <span className={`w-2.5 h-2.5 rounded-full ${meta.dot}`} />
            <span className="text-sm font-medium text-gray-700">{meta.label}</span>
          </div>

          {/* Right — connection + time */}
          <div className="flex items-center gap-4 text-sm text-gray-500">
            <div className="flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${rca.connected ? 'bg-green-400' : 'bg-red-400'}`} />
              <span>{rca.connected ? 'Live' : 'Offline'}</span>
            </div>
            {rca.incidentId && (
              <span className="font-mono text-xs bg-gray-100 px-2 py-1 rounded">
                #{rca.incidentId}
              </span>
            )}
            <span className="text-xs hidden md:block">RNSIT BIS685 — B32</span>
          </div>
        </div>
      </header>

      {/* ── Main grid ──────────────────────────────────────────────────── */}
      <main className="max-w-screen-2xl mx-auto px-6 py-6 space-y-5">

        {/* Incident Banner — full width */}
        <IncidentBanner phase={rca.phase} anomaly={rca.anomaly} />

        {/* Row 1: Chart + 3 stat tiles */}
        <div className="grid grid-cols-1 xl:grid-cols-4 gap-5">
          <div className="xl:col-span-3">
            <ErrorFrequencyChart logs={rca.recentLogs} />
          </div>
          <div className="flex flex-col gap-5">
            <StatTile
              label="Detection Latency"
              value={rca.metrics?.detectionLatency != null ? `${rca.metrics.detectionLatency}s` : '—'}
              sub="error → anomaly"
              accent="blue"
            />
            <StatTile
              label="MTTR"
              value={rca.metrics?.mttr != null ? `${rca.metrics.mttr}s` : '—'}
              sub="mean time to remediate"
              accent="green"
            />
            <StatTile
              label="Confidence"
              value={rca.metrics?.recoveryConfidenceScore != null
                ? `${(rca.metrics.recoveryConfidenceScore * 100).toFixed(1)}%` : '—'}
              sub="LLM consensus score"
              accent="purple"
            />
          </div>
        </div>

        {/* Row 2: Dependency Graph + Consensus */}
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
          <div className="xl:col-span-2">
            <DependencyGraph phase={rca.phase} anomaly={rca.anomaly} />
          </div>
          <div className="xl:col-span-3">
            <ConsensusPanel verdict={rca.verdict} />
          </div>
        </div>

        {/* Row 3: Commit Ranking + Rollback Decision */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
          <div className="xl:col-span-2">
            <CommitRanking commits={rca.gitContext} />
          </div>
          <div>
            <RollbackDecision
              verdict={rca.verdict}
              validation={rca.validation}
              sim={rca.rollbackSim}
              rollback={rca.rollbackResult}
            />
          </div>
        </div>

        {/* Row 4: Timeline + Log Feed */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <RecoveryTimeline timeline={rca.timeline} health={rca.healthResult} />
          <LiveLogFeed logs={rca.recentLogs} phase={rca.phase} />
        </div>

        {/* Row 5: IEEE Evaluation Metrics (full width) */}
        <EvaluationMetrics metrics={rca.metrics} />

        {/* Row 6: RCA Summary (when ready) */}
        {rca.report && <RCASummary report={rca.report} />}

        {/* Footer */}
        <footer className="pt-4 pb-8 text-center text-xs text-gray-400 border-t border-rca-border">
          Multi-Agent Consensus Root Cause Analysis for Distributed Systems · RNSIT Information Science · BIS685 · Batch B32 · 2026
        </footer>
      </main>
    </div>
  );
}

// ── Small stat tile ────────────────────────────────────────────────────────
function StatTile({
  label, value, sub, accent,
}: {
  label: string; value: string; sub: string;
  accent: 'blue' | 'green' | 'purple' | 'yellow';
}) {
  const bg   = { blue: 'bg-rca-blueLight',   green: 'bg-rca-greenLight',   purple: 'bg-rca-purpleLight',   yellow: 'bg-rca-yellowLight'   }[accent];
  const text = { blue: 'text-rca-blue',       green: 'text-rca-green',       purple: 'text-rca-purple',       yellow: 'text-rca-yellow'       }[accent];
  return (
    <div className={`rounded-xl border border-rca-border p-4 ${bg} flex flex-col`}>
      <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{label}</span>
      <span className={`text-2xl font-bold mt-1 ${text}`}>{value}</span>
      <span className="text-xs text-gray-400 mt-0.5">{sub}</span>
    </div>
  );
}
