'use client';
import { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { LogEntry, IncidentPhase } from '@/types/rca';

interface Props {
  logs:  LogEntry[];
  phase: IncidentPhase;
}

function LogLine({ entry }: { entry: LogEntry }) {
  if (entry.type === 'REQUEST') {
    const isErr = entry.isError;
    return (
      <div className={`flex items-center gap-2 py-0.5 ${isErr ? 'text-red-400' : 'text-green-400'}`}>
        <span className="text-gray-500 flex-shrink-0 w-20 text-right font-mono">
          {entry.timestamp ? new Date(entry.timestamp).toLocaleTimeString([], { hour12: false }) : ''}
        </span>
        <span className="text-gray-400 flex-shrink-0 w-8">{entry.method || 'GET'}</span>
        <span className="text-gray-300 flex-shrink-0 w-20 truncate">{entry.path || '/api/data'}</span>
        <span className={`font-bold flex-shrink-0 w-8 ${isErr ? 'text-red-400' : 'text-green-400'}`}>
          {entry.statusCode}
        </span>
        {entry.latencyMs !== undefined && (
          <span className="text-gray-500 text-xs">{entry.latencyMs}ms</span>
        )}
      </div>
    );
  }

  return (
    <div className="py-0.5 text-gray-400">
      <span className="text-gray-600">{entry.raw?.slice(0, 120)}</span>
    </div>
  );
}

export function LiveLogFeed({ logs, phase }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs]);

  const errCount = logs.filter(l => l.isError).length;
  const okCount  = logs.filter(l => !l.isError && l.type === 'REQUEST').length;

  return (
    <div className="rounded-xl border border-rca-border bg-gray-900 p-0 overflow-hidden flex flex-col" style={{ minHeight: 300 }}>
      {/* Terminal header bar */}
      <div className="flex items-center gap-1.5 px-4 py-2.5 bg-gray-800 border-b border-gray-700">
        <span className="w-3 h-3 rounded-full bg-red-400 opacity-80" />
        <span className="w-3 h-3 rounded-full bg-yellow-400 opacity-80" />
        <span className="w-3 h-3 rounded-full bg-green-400 opacity-80" />
        <span className="ml-3 text-xs text-gray-400 font-mono">rca.log — live</span>
        <div className="ml-auto flex items-center gap-3 text-xs font-mono">
          <span className="text-green-400">{okCount} OK</span>
          <span className="text-red-400">{errCount} ERR</span>
          {phase === 'incident_active' && (
            <span className="text-red-400 animate-pulse">● LIVE</span>
          )}
        </div>
      </div>

      {/* Log body */}
      <div
        ref={scrollRef}
        className="log-terminal flex-1 overflow-y-auto px-4 py-3 text-gray-300"
        style={{ maxHeight: 260 }}
      >
        {logs.length === 0 ? (
          <div className="text-gray-600 text-sm py-4 text-center">
            Waiting for traffic... start Layer 1 + 2 stack
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {logs.slice(-60).map((entry, i) => (
              <motion.div
                key={`${entry.timestamp}-${i}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.15 }}
              >
                <LogLine entry={entry} />
              </motion.div>
            ))}
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}
