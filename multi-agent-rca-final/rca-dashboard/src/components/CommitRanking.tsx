'use client';
import { motion, AnimatePresence } from 'framer-motion';
import type { CommitResult } from '@/types/rca';

interface Props { commits: CommitResult[] | null; }

function ScoreBar({ value, color }: { value: number; color: string }) {
  return (
    <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
      <motion.div
        initial={{ width: 0 }}
        animate={{ width: `${Math.min(value * 100, 100)}%` }}
        transition={{ duration: 0.7, ease: 'easeOut' }}
        className={`h-full rounded-full ${color}`}
      />
    </div>
  );
}

export function CommitRanking({ commits }: Props) {
  return (
    <div className="rounded-xl border border-rca-border bg-white p-5">
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-gray-900">Commit Confidence Ranking</h2>
        <p className="text-xs text-gray-400 mt-0.5">
          ChromaDB cosine similarity + time-decay weighted score · Layer 3 output
        </p>
      </div>

      {!commits || commits.length === 0 ? (
        <div className="h-40 flex items-center justify-center text-sm text-gray-400">
          Awaiting Layer 3 git retrieval...
        </div>
      ) : (
        <div className="space-y-3">
          <AnimatePresence>
            {commits.map((c, i) => (
              <motion.div
                key={c.sha}
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.08 }}
                className={`rounded-lg border p-3.5 ${
                  i === 0 ? 'border-blue-200 bg-rca-blueLight' : 'border-rca-border bg-gray-50'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${
                      i === 0 ? 'bg-rca-blue text-white' : 'bg-gray-200 text-gray-600'
                    }`}>
                      {c.rank}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <code className="text-xs font-mono bg-white border border-rca-border px-1.5 py-0.5 rounded text-gray-600">
                          {c.sha.slice(0, 8)}
                        </code>
                        {i === 0 && (
                          <span className="text-xs bg-rca-blue text-white px-1.5 py-0.5 rounded font-medium">
                            Top Suspect
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-medium text-gray-800 mt-1 truncate">{c.subject}</p>
                      <p className="text-xs text-gray-400 mt-0.5">
                        {c.author} · {c.date ? new Date(c.date).toLocaleString() : ''}
                      </p>
                    </div>
                  </div>

                  {/* Score column */}
                  <div className="flex-shrink-0 text-right w-24">
                    <div className="text-xs text-gray-400">combined</div>
                    <div className={`text-lg font-bold ${i === 0 ? 'text-rca-blue' : 'text-gray-600'}`}>
                      {(c.combinedScore * 100).toFixed(1)}%
                    </div>
                  </div>
                </div>

                {/* Score bars */}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div>
                    <div className="flex justify-between text-xs text-gray-400 mb-1">
                      <span>Semantic</span>
                      <span>{(c.semanticScore * 100).toFixed(1)}%</span>
                    </div>
                    <ScoreBar value={c.semanticScore} color={i === 0 ? 'bg-rca-blue' : 'bg-gray-300'} />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs text-gray-400 mb-1">
                      <span>Combined</span>
                      <span>{(c.combinedScore * 100).toFixed(1)}%</span>
                    </div>
                    <ScoreBar value={c.combinedScore} color={i === 0 ? 'bg-green-400' : 'bg-gray-300'} />
                  </div>
                </div>

                {/* Diff preview for top commit */}
                {i === 0 && c.diffSnippet && (
                  <details className="mt-3">
                    <summary className="text-xs text-gray-400 cursor-pointer hover:text-gray-600 transition-colors">
                      View diff snippet ▾
                    </summary>
                    <pre className="mt-2 text-xs font-mono text-gray-600 bg-white border border-rca-border rounded p-2 overflow-x-auto max-h-32 overflow-y-auto leading-relaxed">
                      {c.diffSnippet.slice(0, 600)}
                    </pre>
                  </details>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
