'use client';
import { motion } from 'framer-motion';
import type { IncidentPhase, AnomalyPayload } from '@/types/rca';

interface Props {
  phase:   IncidentPhase;
  anomaly: AnomalyPayload | null;
}

interface Node {
  id:     string;
  label:  string;
  sub:    string;
  x:      number;
  y:      number;
  status: 'healthy' | 'impacted' | 'degraded' | 'unknown';
}

interface Edge {
  from: string;
  to:   string;
  impacted?: boolean;
}

const NODES: Node[] = [
  { id: 'traffic',  label: 'Traffic Generator', sub: ':3001/gen',     x: 50,  y: 60,  status: 'healthy' },
  { id: 'app',      label: 'Production Service',          sub: ':3001 Express', x: 200, y: 60,  status: 'healthy' },
  { id: 'route',    label: 'routes/data.js',     sub: 'GET /api/data', x: 360, y: 30,  status: 'healthy' },
  { id: 'util',     label: 'dataGenerator',      sub: 'utils layer',   x: 360, y: 90,  status: 'healthy' },
  { id: 'log',      label: 'rca.log',           sub: 'fs stream',     x: 200, y: 150, status: 'healthy' },
  { id: 'agent',    label: 'Log Agent',          sub: ':3002 socket',  x: 360, y: 150, status: 'healthy' },
  { id: 'rca34',     label: 'RCA Layer 3-4',     sub: 'Python agents', x: 510, y: 90,  status: 'healthy' },
  { id: 'action',   label: 'Action Agent',       sub: ':3003 L5',      x: 510, y: 150, status: 'healthy' },
];

const EDGES: Edge[] = [
  { from: 'traffic', to: 'app' },
  { from: 'app',     to: 'route' },
  { from: 'app',     to: 'util' },
  { from: 'app',     to: 'log' },
  { from: 'log',     to: 'agent' },
  { from: 'route',   to: 'rca34' },
  { from: 'agent',   to: 'rca34' },
  { from: 'rca34',    to: 'action' },
];

const STATUS_COLORS: Record<string, string> = {
  healthy:  '#4ADE80',
  impacted: '#F87171',
  degraded: '#FBBF24',
  unknown:  '#D1D5DB',
};

export function DependencyGraph({ phase, anomaly }: Props) {
  // Dynamically mark which nodes are impacted based on phase
  const impactedIds = new Set<string>();
  if (phase !== 'monitoring' && phase !== 'healed') {
    impactedIds.add('app');
    impactedIds.add('route');
    impactedIds.add('traffic');
  }

  const nodes = NODES.map(n => ({
    ...n,
    status: impactedIds.has(n.id) ? ('impacted' as const) : n.status,
  }));

  return (
    <div className="rounded-xl border border-rca-border bg-white p-5 h-full">
      <div className="mb-3">
        <h2 className="text-sm font-semibold text-gray-900">Dependency Impact Graph</h2>
        <p className="text-xs text-gray-400 mt-0.5">Service dependency map · affected nodes highlighted</p>
      </div>

      <svg
        viewBox="0 -10 580 200"
        className="w-full"
        style={{ maxHeight: 180 }}
      >
        {/* Edges */}
        {EDGES.map((e, i) => {
          const from = nodes.find(n => n.id === e.from)!;
          const to   = nodes.find(n => n.id === e.to)!;
          if (!from || !to) return null;
          const isImpacted = impactedIds.has(e.from) && impactedIds.has(e.to);

          return (
            <motion.line
              key={i}
              x1={from.x + 40} y1={from.y + 14}
              x2={to.x}        y2={to.y + 14}
              stroke={isImpacted ? '#FCA5A5' : '#E5E7EB'}
              strokeWidth={isImpacted ? 2 : 1.5}
              strokeDasharray={isImpacted ? '4 3' : undefined}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: i * 0.05 }}
            />
          );
        })}

        {/* Nodes */}
        {nodes.map((n, i) => {
          const color   = STATUS_COLORS[n.status];
          const isError = n.status === 'impacted';

          return (
            <motion.g
              key={n.id}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: i * 0.06 }}
            >
              <rect
                x={n.x}     y={n.y}
                width={80}  height={28}
                rx={6}
                fill={isError ? '#FEF2F2' : '#F9FAFB'}
                stroke={isError ? '#FCA5A5' : '#E5E7EB'}
                strokeWidth={1.5}
              />
              {/* Status dot */}
              <circle cx={n.x + 8} cy={n.y + 14} r={4} fill={color} />
              <text x={n.x + 16} y={n.y + 11} fontSize={9} fill="#374151" fontWeight="600">
                {n.label.slice(0, 13)}
              </text>
              <text x={n.x + 16} y={n.y + 22} fontSize={8} fill="#9CA3AF">
                {n.sub.slice(0, 14)}
              </text>
            </motion.g>
          );
        })}
      </svg>

      {/* Legend */}
      <div className="flex items-center gap-4 mt-2 text-xs text-gray-400">
        {Object.entries(STATUS_COLORS).map(([k, v]) => (
          <span key={k} className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full inline-block" style={{ background: v }} />
            {k}
          </span>
        ))}
      </div>
    </div>
  );
}
