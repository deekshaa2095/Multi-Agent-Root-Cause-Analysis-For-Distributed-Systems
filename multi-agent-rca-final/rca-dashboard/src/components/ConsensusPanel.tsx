'use client';
import { motion } from 'framer-motion';
import type { VerdictPayload } from '@/types/rca';

interface Props { verdict: VerdictPayload | null; }

interface LockCardProps {
  lockNum: number;
  label:   string;
  desc:    string;
  passed:  boolean | undefined;
  score?:  number;
}

function LockCard({ lockNum, label, desc, passed, score }: LockCardProps) {
  const isReady = passed !== undefined;
  const bg      = !isReady ? 'bg-gray-50 border-gray-200'
                 : passed  ? 'bg-rca-greenLight border-green-200'
                           : 'bg-rca-redLight border-red-200';
  const icon    = !isReady ? '⏳' : passed ? '✅' : '❌';
  const textCol = !isReady ? 'text-gray-500' : passed ? 'text-green-700' : 'text-red-700';

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ delay: lockNum * 0.1 }}
      className={`rounded-xl border ${bg} p-4 flex flex-col gap-2`}
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-gray-400 uppercase tracking-widest">Lock {lockNum}</span>
        <span className="text-xl">{icon}</span>
      </div>
      <div className={`text-sm font-semibold ${textCol}`}>{label}</div>
      <div className="text-xs text-gray-400">{desc}</div>
      {score !== undefined && (
        <div className="mt-1">
          <div className="flex justify-between text-xs text-gray-400 mb-1">
            <span>Score</span><span>{(score * 100).toFixed(1)}%</span>
          </div>
          <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${score * 100}%` }}
              transition={{ duration: 0.8, delay: 0.2 }}
              className={`h-full rounded-full ${score >= 0.8 ? 'bg-green-400' : score >= 0.5 ? 'bg-yellow-400' : 'bg-red-400'}`}
            />
          </div>
        </div>
      )}
      {isReady && (
        <div className={`text-xs font-medium ${textCol}`}>
          {passed ? 'PASSED' : 'FAILED'}
        </div>
      )}
    </motion.div>
  );
}

export function ConsensusPanel({ verdict }: Props) {
  return (
    <div className="rounded-xl border border-rca-border bg-white p-5 h-full">
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-gray-900">Triple-Lock Consensus Engine</h2>
        <p className="text-xs text-gray-400 mt-0.5">LangGraph multi-agent state machine — 3 independent verification passes</p>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <LockCard
          lockNum={1}
          label="Temporal Alignment"
          desc="Commit within ±24h of error timestamp"
          passed={verdict?.locks?.temporal}
        />
        <LockCard
          lockNum={2}
          label="Semantic Similarity"
          desc="ChromaDB cosine score ≥ 0.40"
          passed={verdict?.locks?.semantic}
        />
        <LockCard
          lockNum={3}
          label="LLM Confidence"
          desc="Llama 3 8B score ≥ 0.85"
          passed={verdict?.locks?.llm}
          score={verdict?.confidence}
        />
      </div>

      {verdict && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-4 p-3 rounded-lg bg-gray-50 border border-rca-border"
        >
          <div className="flex items-center justify-between text-sm">
            <span className="text-gray-500">Root Cause Identified</span>
            <span className="font-mono text-xs bg-white border border-rca-border px-2 py-0.5 rounded">
              {verdict.commitSHA?.slice(0, 8)}
            </span>
          </div>
          <p className="text-xs text-gray-600 mt-1.5 leading-relaxed line-clamp-2">
            {verdict.reasoning || 'Awaiting analysis...'}
          </p>
        </motion.div>
      )}
    </div>
  );
}
