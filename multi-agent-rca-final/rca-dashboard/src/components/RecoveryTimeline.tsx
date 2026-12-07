'use client';
import { motion } from 'framer-motion';
import type { TimelineEvent, HealthResult } from '@/types/rca';

interface Props {
  timeline: TimelineEvent[];
  health:   HealthResult | null;
}

const PHASE_ICON: Record<string, string> = {
  monitoring:     '🟢',
  incident_active:'🔴',
  analyzing:      '🔍',
  consensus:      '🤖',
  validating:     '🔐',
  simulating:     '🧪',
  rolling_back:   '🔄',
  verifying:      '🩺',
  healed:         '✅',
  hold:           '⚠️',
};

export function RecoveryTimeline({ timeline, health }: Props) {
  const displayEvents = timeline.length > 0 ? timeline : [];

  return (
    <div className="rounded-xl border border-rca-border bg-white p-5">
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-gray-900">Recovery Timeline</h2>
        <p className="text-xs text-gray-400 mt-0.5">Incident lifecycle · Layer 1 → 5</p>
      </div>

      {displayEvents.length === 0 ? (
        <div className="h-40 flex items-center justify-center text-sm text-gray-400">
          Timeline begins when incident is detected...
        </div>
      ) : (
        <div className="relative pl-5">
          {/* Vertical line */}
          <div className="absolute left-2 top-2 bottom-2 w-px bg-gray-200" />

          <div className="space-y-3">
            {displayEvents.map((ev, i) => (
              <motion.div
                key={`${ev.phase}-${i}`}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.06 }}
                className="relative flex items-start gap-3"
              >
                {/* Dot */}
                <div className={`absolute -left-3 w-2.5 h-2.5 rounded-full border-2 border-white mt-1 ${
                  ev.status === 'done'   ? 'bg-green-400'  :
                  ev.status === 'failed' ? 'bg-red-400'    :
                  ev.status === 'active' ? 'bg-yellow-400 animate-pulse' :
                  'bg-gray-300'
                }`} />

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm">{PHASE_ICON[ev.phase] ?? '▸'}</span>
                    <span className="text-xs font-semibold text-gray-700 capitalize">
                      {ev.phase.replace(/_/g, ' ')}
                    </span>
                    <span className="text-xs text-gray-300 font-mono ml-auto flex-shrink-0">
                      {new Date(ev.ts).toLocaleTimeString([], { hour12: false })}
                    </span>
                  </div>
                  {ev.detail && (
                    <p className="text-xs text-gray-400 mt-0.5 pl-6">{ev.detail}</p>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      )}

      {/* Health check mini-bar */}
      {health && (
        <div className="mt-4 pt-4 border-t border-rca-border">
          <div className="flex items-center justify-between text-xs text-gray-500 mb-2">
            <span>Health checks ({health.totalChecks} polls)</span>
            <span className={health.healed ? 'text-green-600 font-medium' : 'text-yellow-600'}>
              {health.passCount}/{health.totalChecks} passed
            </span>
          </div>
          <div className="flex gap-1">
            {health.checks.slice(-20).map((c, i) => (
              <div
                key={i}
                title={`#${c.attempt} HTTP ${c.status}`}
                className={`flex-1 h-3 rounded-sm ${c.ok ? 'bg-green-300' : 'bg-red-300'}`}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
