'use client';
import { motion } from 'framer-motion';
import type { RCAReport } from '@/types/rca';

interface Props { report: RCAReport; }

function InfoRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 border-b border-gray-50">
      <span className="text-xs text-gray-400 flex-shrink-0 w-40">{label}</span>
      <span className={`text-sm text-gray-800 text-right ${mono ? 'font-mono' : 'font-medium'}`}>
        {value}
      </span>
    </div>
  );
}

export function RCASummary({ report }: Props) {
  const isHealed = report.healthVerified;

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border border-rca-border bg-white p-5"
    >
      {/* Header */}
      <div className="flex items-start justify-between mb-5">
        <div>
          <h2 className="text-sm font-semibold text-gray-900">Root Cause Analysis Report</h2>
          <p className="text-xs text-gray-400 mt-0.5">
            Incident #{report.incidentId} · Generated {new Date(report.generatedAt).toLocaleString()}
          </p>
        </div>
        <span className={`text-xs font-bold px-3 py-1 rounded-full border ${
          isHealed
            ? 'bg-rca-greenLight border-green-200 text-green-700'
            : 'bg-gray-50 border-gray-200 text-gray-600'
        }`}>
          {report.verdict} {isHealed ? '✓' : ''}
        </span>
      </div>

      {/* Summary paragraph */}
      <div className={`rounded-xl p-4 mb-5 border ${
        isHealed ? 'bg-rca-greenLight border-green-200' : 'bg-gray-50 border-gray-200'
      }`}>
        <p className="text-sm text-gray-700 leading-relaxed">{report.summary}</p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Left: incident details */}
        <div>
          <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
            Incident Details
          </h3>
          <InfoRow label="Root Cause"       value={report.rootCause} />
          <InfoRow label="Commit SHA"        value={report.commitSHA?.slice(0, 16) || '—'} mono />
          <InfoRow label="Commit Message"    value={report.commitMessage || '—'} />
          <InfoRow label="Confidence"        value={`${((report.confidence || 0) * 100).toFixed(1)}%`} />
          <InfoRow label="Revert Commit"     value={report.revertCommit?.slice(0, 12) || '—'} mono />
          <InfoRow label="Health Verified"   value={report.healthVerified ? 'Yes ✓' : 'No'} />
          <InfoRow label="Endpoint"          value={report.anomaly?.endpoint || '—'} mono />
          <InfoRow label="Consecutive Errors" value={String(report.anomaly?.consecutiveErrors || '—')} />
        </div>

        {/* Right: metrics */}
        <div>
          <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
            Performance Metrics
          </h3>
          <InfoRow label="MTTR"               value={report.metrics?.mttr != null ? `${report.metrics.mttr}s` : '—'} />
          <InfoRow label="Detection Latency"  value={report.metrics?.detectionLatency != null ? `${report.metrics.detectionLatency}s` : '—'} />
          <InfoRow label="RCA Time"           value={report.metrics?.rcaTime != null ? `${report.metrics.rcaTime}s` : '—'} />
          <InfoRow label="Rollback Time"      value={report.metrics?.rollbackTime != null ? `${report.metrics.rollbackTime}s` : '—'} />
          <InfoRow label="Service Restoration" value={report.metrics?.serviceRestorationTime != null ? `${report.metrics.serviceRestorationTime}s` : '—'} />
          <InfoRow label="Lock 1 (Temporal)"  value={report.locks?.temporal ? 'PASS ✓' : 'FAIL'} />
          <InfoRow label="Lock 2 (Semantic)"  value={report.locks?.semantic ? 'PASS ✓' : 'FAIL'} />
          <InfoRow label="Lock 3 (LLM)"       value={report.locks?.llm ? 'PASS ✓' : 'FAIL'} />
        </div>
      </div>

      {/* Reasoning */}
      {report.reasoning && (
        <div className="mt-5 pt-4 border-t border-rca-border">
          <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
            LLM Reasoning (Llama 3 8B)
          </h3>
          <p className="text-sm text-gray-600 leading-relaxed bg-gray-50 rounded-lg p-3 border border-rca-border">
            {report.reasoning}
          </p>
        </div>
      )}

      {/* Top commit context */}
      {report.gitContext && report.gitContext.length > 0 && (
        <div className="mt-5 pt-4 border-t border-rca-border">
          <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
            Top Commit Candidates (Layer 3)
          </h3>
          <div className="space-y-2">
            {report.gitContext.slice(0, 3).map((c, i) => (
              <div key={c.sha || i} className={`flex items-center gap-3 p-2.5 rounded-lg border text-xs ${
                i === 0 ? 'bg-rca-blueLight border-blue-200' : 'bg-gray-50 border-rca-border'
              }`}>
                <span className={`font-bold w-5 h-5 rounded-full flex items-center justify-center ${
                  i === 0 ? 'bg-rca-blue text-white' : 'bg-gray-200 text-gray-600'
                }`}>{c.rank || i + 1}</span>
                <code className="font-mono text-gray-500">{c.sha?.slice(0, 8)}</code>
                <span className="text-gray-700 truncate flex-1">{c.subject}</span>
                <span className="font-mono text-rca-blue flex-shrink-0">
                  {c.combinedScore != null ? `${(c.combinedScore * 100).toFixed(1)}%` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </motion.div>
  );
}
