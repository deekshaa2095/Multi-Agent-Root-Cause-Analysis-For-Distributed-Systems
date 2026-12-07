'use client';
import { useMemo } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine } from 'recharts';
import type { LogEntry } from '@/types/rca';

interface Props { logs: LogEntry[]; }

export function ErrorFrequencyChart({ logs }: Props) {
  const data = useMemo(() => {
    const requests = logs.filter(l => l.type === 'REQUEST' && l.statusCode);
    if (requests.length === 0) return [];

    // Bucket into groups of 5 requests
    const bucketSize = 5;
    const buckets: { label: string; ok: number; error: number; latency: number }[] = [];

    for (let i = 0; i < requests.length; i += bucketSize) {
      const chunk = requests.slice(i, i + bucketSize);
      const ok    = chunk.filter(r => !r.isError).length;
      const err   = chunk.filter(r => r.isError).length;
      const avgLat = chunk.reduce((s, r) => s + (r.latencyMs || 0), 0) / chunk.length;
      buckets.push({
        label:   `T+${i}`,
        ok,
        error:   err,
        latency: Math.round(avgLat),
      });
    }
    return buckets;
  }, [logs]);

  const hasErrors = data.some(d => d.error > 0);

  return (
    <div className="rounded-xl border border-rca-border bg-white p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-sm font-semibold text-gray-900">Error Frequency Trend</h2>
          <p className="text-xs text-gray-400 mt-0.5">HTTP 200 vs 500 over request window</p>
        </div>
        <div className="flex items-center gap-4 text-xs text-gray-500">
          <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 bg-green-400 inline-block rounded" />200 OK</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 bg-red-400 inline-block rounded" />500 ERR</span>
        </div>
      </div>

      {data.length === 0 ? (
        <div className="h-48 flex items-center justify-center text-sm text-gray-400">
          Waiting for traffic data...
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: '#9CA3AF' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fontSize: 11, fill: '#9CA3AF' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              contentStyle={{
                background: '#fff',
                border: '1px solid #E5E7EB',
                borderRadius: 8,
                fontSize: 12,
                boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
              }}
            />
            {hasErrors && (
              <ReferenceLine
                x={data.find(d => d.error > 0)?.label}
                stroke="#FCA5A5"
                strokeDasharray="4 4"
                label={{ value: 'Poison injected', position: 'insideTopRight', fontSize: 11, fill: '#DC2626' }}
              />
            )}
            <Line type="monotone" dataKey="ok"    stroke="#4ADE80" strokeWidth={2} dot={false} name="200 OK"  />
            <Line type="monotone" dataKey="error" stroke="#F87171" strokeWidth={2} dot={false} name="500 ERR" />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
