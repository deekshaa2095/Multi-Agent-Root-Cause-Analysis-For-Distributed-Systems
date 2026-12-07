'use client';
import { motion, AnimatePresence } from 'framer-motion';
import type { IncidentPhase, AnomalyPayload } from '@/types/rca';

interface Props {
  phase:   IncidentPhase;
  anomaly: AnomalyPayload | null;
}

const PHASE_CONFIG: Record<IncidentPhase, {
  bg: string; border: string; icon: string; title: string; textColor: string;
}> = {
  monitoring:     { bg: 'bg-rca-greenLight',  border: 'border-green-200',  icon: '✅', title: 'System Healthy — Monitoring',        textColor: 'text-green-800'  },
  incident_active:{ bg: 'bg-rca-redLight',    border: 'border-red-200',    icon: '🚨', title: 'Incident Active — Errors Detected',  textColor: 'text-red-800'    },
  analyzing:      { bg: 'bg-rca-yellowLight', border: 'border-yellow-200', icon: '🔍', title: 'Analyzing — Retrieving Git Context',  textColor: 'text-yellow-800' },
  consensus:      { bg: 'bg-rca-blueLight',   border: 'border-blue-200',   icon: '🤖', title: 'Consensus — LLM Triple-Lock Active',  textColor: 'text-blue-800'   },
  validating:     { bg: 'bg-rca-purpleLight', border: 'border-purple-200', icon: '🔐', title: 'Validating — Safety Gate Check',      textColor: 'text-purple-800' },
  simulating:     { bg: 'bg-amber-50',         border: 'border-amber-200',  icon: '🧪', title: 'Simulating — Dry-Run Rollback',       textColor: 'text-amber-800'  },
  rolling_back:   { bg: 'bg-orange-50',        border: 'border-orange-200', icon: '🔄', title: 'Rolling Back — Executing git revert', textColor: 'text-orange-800' },
  verifying:      { bg: 'bg-rca-yellowLight', border: 'border-yellow-200', icon: '🩺', title: 'Verifying — Health Check in Progress', textColor: 'text-yellow-800' },
  healed:         { bg: 'bg-rca-greenLight',  border: 'border-green-200',  icon: '✅', title: 'System Healed — Recovery Confirmed',  textColor: 'text-green-800'  },
  hold:           { bg: 'bg-gray-50',          border: 'border-gray-200',   icon: '⚠️', title: 'On Hold — Human Review Required',     textColor: 'text-gray-700'   },
};

export function IncidentBanner({ phase, anomaly }: Props) {
  const cfg = PHASE_CONFIG[phase] ?? PHASE_CONFIG.monitoring;

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={phase}
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.3 }}
        className={`rounded-xl border ${cfg.bg} ${cfg.border} px-6 py-4 flex items-center justify-between`}
      >
        <div className="flex items-center gap-3">
          <span className="text-2xl">{cfg.icon}</span>
          <div>
            <div className={`text-base font-semibold ${cfg.textColor}`}>{cfg.title}</div>
            {anomaly && phase !== 'monitoring' && phase !== 'healed' && (
              <div className="text-sm text-gray-500 mt-0.5">
                Endpoint: <code className="font-mono text-xs bg-white/60 px-1.5 py-0.5 rounded">{anomaly.endpoint}</code>
                {' · '}{anomaly.consecutiveErrors} consecutive HTTP {anomaly.errorCode}s
                {' · '}Session <code className="font-mono text-xs">{anomaly.sessionId?.slice(-8)}</code>
              </div>
            )}
          </div>
        </div>

        {/* Right side timestamp */}
        <div className="text-xs text-gray-400 font-mono hidden md:block">
          {anomaly?.timestamp ? new Date(anomaly.timestamp).toLocaleTimeString() : new Date().toLocaleTimeString()}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
