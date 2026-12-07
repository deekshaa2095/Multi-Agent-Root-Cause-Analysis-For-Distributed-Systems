'use client';
import { motion } from 'framer-motion';
import type { VerdictPayload, ValidationResult, SimResult, RollbackResult } from '@/types/rca';

interface Props {
  verdict:    VerdictPayload   | null;
  validation: ValidationResult | null;
  sim:        SimResult        | null;
  rollback:   RollbackResult   | null;
}

function StepRow({
  icon, label, status, detail,
}: {
  icon: string; label: string;
  status: 'waiting' | 'pass' | 'fail' | 'running';
  detail?: string;
}) {
  const colors = {
    waiting: 'text-gray-300',
    pass:    'text-green-500',
    fail:    'text-red-500',
    running: 'text-yellow-500',
  };
  const icons = { waiting: '○', pass: '✓', fail: '✗', running: '◌' };

  return (
    <div className="flex items-start gap-2.5 py-2">
      <span className={`text-base font-bold flex-shrink-0 ${colors[status]}`}>
        {icons[status]}
      </span>
      <div className="min-w-0">
        <div className="text-sm font-medium text-gray-700">{icon} {label}</div>
        {detail && (
          <div className="text-xs text-gray-400 mt-0.5 font-mono truncate">{detail}</div>
        )}
      </div>
    </div>
  );
}

export function RollbackDecision({ verdict, validation, sim, rollback }: Props) {
  const hasVerdict = !!verdict;
  const isRollback = verdict?.verdict === 'ROLLBACK';
  const isHold     = verdict?.verdict === 'HOLD';

  return (
    <div className="rounded-xl border border-rca-border bg-white p-5 h-full flex flex-col">
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-gray-900">Rollback Decision</h2>
        <p className="text-xs text-gray-400 mt-0.5">Layer 5 remediation pipeline</p>
      </div>

      {/* Verdict hero card */}
      {hasVerdict ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className={`rounded-xl p-4 mb-4 text-center border ${
            isRollback
              ? 'bg-rca-greenLight border-green-200'
              : 'bg-gray-50 border-gray-200'
          }`}
        >
          <div className="text-3xl mb-1">{isRollback ? '🔄' : '🛑'}</div>
          <div className={`text-xl font-bold ${isRollback ? 'text-green-700' : 'text-gray-600'}`}>
            {verdict.verdict}
          </div>
          <div className="text-xs text-gray-400 mt-1">
            Confidence: {(verdict.confidence * 100).toFixed(1)}%
          </div>
          {verdict.commitSHA && (
            <code className="text-xs font-mono bg-white border border-rca-border px-2 py-0.5 rounded mt-2 inline-block">
              {verdict.commitSHA.slice(0, 8)} — {verdict.commitMessage?.slice(0, 35)}
            </code>
          )}
        </motion.div>
      ) : (
        <div className="rounded-xl p-4 mb-4 text-center bg-gray-50 border border-gray-200">
          <div className="text-2xl mb-1">⏳</div>
          <div className="text-sm text-gray-400">Awaiting Layer 4 verdict</div>
        </div>
      )}

      {/* Pipeline steps */}
      <div className="divide-y divide-gray-100 flex-1">
        <StepRow
          icon="🔐" label="Verdict Validation"
          status={!validation ? 'waiting' : validation.approved ? 'pass' : 'fail'}
          detail={validation?.reason}
        />
        <StepRow
          icon="🧪" label="Rollback Simulation"
          status={!sim ? 'waiting' : sim.clean ? 'pass' : 'fail'}
          detail={sim ? (sim.clean ? `${sim.filesChanged} file(s) — clean` : sim.reason) : undefined}
        />
        <StepRow
          icon="⚡" label="Execute git revert"
          status={!rollback ? 'waiting' : rollback.success ? 'pass' : 'fail'}
          detail={rollback?.revertSha ? `Revert: ${rollback.revertSha.slice(0, 8)}` : rollback?.error?.slice(0, 50)}
        />
      </div>

      {/* Loop prevention notice */}
      {isHold && (
        <div className="mt-3 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-700">
          ⚠ Insufficient consensus — escalated to human review. Check the RCA report for details.
        </div>
      )}
    </div>
  );
}
