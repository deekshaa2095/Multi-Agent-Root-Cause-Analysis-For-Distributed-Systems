'use client';
import { useEffect, useReducer, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import type { RCAState, RCAAction, LogEntry, IncidentPhase } from '@/types/rca';

const AGENT_URL = process.env.NEXT_PUBLIC_AGENT_URL || 'http://localhost:3003';

// ── Initial state ──────────────────────────────────────────────────────────
const initialState: RCAState = {
  phase:          'monitoring',
  incidentId:     '',
  anomaly:        null,
  gitContext:     null,
  verdict:        null,
  validation:     null,
  rollbackSim:    null,
  rollbackResult: null,
  healthResult:   null,
  metrics:        null,
  report:         null,
  timeline:       [],
  recentLogs:     [],
  connected:      false,
  lastUpdate:     null,
};

// ── Reducer ────────────────────────────────────────────────────────────────
function reducer(state: RCAState, action: RCAAction): RCAState {
  const now = new Date().toISOString();
  switch (action.type) {
    case 'SYNC':
      return { ...state, ...action.payload, connected: true, lastUpdate: now };

    case 'CONNECTED':
      return { ...state, connected: action.payload, lastUpdate: now };

    case 'LOG': {
      const logs = [...state.recentLogs, action.payload].slice(-200);
      return { ...state, recentLogs: logs, lastUpdate: now };
    }

    case 'STATUS':
      return {
        ...state,
        phase:     action.payload.phase as IncidentPhase,
        timeline:  action.payload.timeline || state.timeline,
        lastUpdate: now,
      };

    // rca:boot — reset to monitoring (fired on action-agent startup)
    case 'BOOT':
      return { ...initialState, connected: true, lastUpdate: now };

    case 'ANOMALY':
      return {
        ...state,
        phase:     'incident_active',
        anomaly:   action.payload,
        lastUpdate: now,
      };

    case 'LAYER3_READY':
      return {
        ...state,
        phase:      'analyzing',
        gitContext: action.payload.commits,
        lastUpdate: now,
      };

    case 'LAYER4_READY':
      return {
        ...state,
        phase:     'consensus',
        verdict:   action.payload,
        lastUpdate: now,
      };

    case 'VALIDATION':
      return { ...state, phase: 'validating', validation: action.payload, lastUpdate: now };

    case 'SIM_DONE':
      return { ...state, phase: 'simulating', rollbackSim: action.payload, lastUpdate: now };

    case 'ROLLBACK_DONE':
      return { ...state, phase: 'rolling_back', rollbackResult: action.payload, lastUpdate: now };

    case 'HEALTH_CHECK': {
      const existing = state.healthResult;
      const checks = existing ? [...existing.checks, action.payload] : [action.payload];
      return {
        ...state,
        phase: 'verifying',
        healthResult: {
          healed:      false,
          passCount:   checks.filter(c => c.ok).length,
          failCount:   checks.filter(c => !c.ok).length,
          totalChecks: checks.length,
          checks,
          ts:          now,
        },
        lastUpdate: now,
      };
    }

    case 'HEALED':
      return { ...state, phase: 'healed', healthResult: action.payload, lastUpdate: now };

    // rca:recovery — fired by log-agent when 200s resume in log stream
    case 'RECOVERY':
      return { ...state, lastUpdate: now };

    case 'HOLD':
      return { ...state, phase: 'hold', lastUpdate: now };

    case 'METRICS':
      return { ...state, metrics: action.payload,
        report: state.report ? { ...state.report, metrics: action.payload } : state.report,
        lastUpdate: now };

    case 'REPORT':
      return { ...state, report: action.payload, lastUpdate: now };

    default:
      return state;
  }
}

// ── Hook ───────────────────────────────────────────────────────────────────
export function useRCA() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    const socket = io(AGENT_URL, {
      transports:    ['websocket', 'polling'],
      reconnectionDelay: 2000,
      reconnectionAttempts: 999,
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      dispatch({ type: 'CONNECTED', payload: true });
    });

    socket.on('disconnect', () => {
      dispatch({ type: 'CONNECTED', payload: false });
    });

    socket.on('rca:state_sync', (data) => {
      dispatch({ type: 'SYNC', payload: data });
    });

    socket.on('rca:log',          (p) => dispatch({ type: 'LOG',           payload: p }));
    socket.on('rca:status',       (p) => dispatch({ type: 'STATUS',        payload: p }));
    socket.on('rca:anomaly',      (p) => dispatch({ type: 'ANOMALY',       payload: p }));
    socket.on('rca:layer3_ready', (p) => dispatch({ type: 'LAYER3_READY',  payload: p }));
    socket.on('rca:layer4_ready', (p) => dispatch({ type: 'LAYER4_READY',  payload: p }));
    socket.on('rca:validation_done', (p) => dispatch({ type: 'VALIDATION', payload: p }));
    socket.on('rca:sim_done',     (p) => dispatch({ type: 'SIM_DONE',      payload: p }));
    socket.on('rca:rollback_done',(p) => dispatch({ type: 'ROLLBACK_DONE', payload: p }));
    socket.on('rca:health_check', (p) => dispatch({ type: 'HEALTH_CHECK',  payload: p }));
    socket.on('rca:healed',       (p) => dispatch({ type: 'HEALED',        payload: p }));
    socket.on('rca:hold',         (p) => dispatch({ type: 'HOLD',          payload: p }));
    socket.on('rca:boot',         ()  => dispatch({ type: 'BOOT',          payload: null }));
    socket.on('rca:recovery',     (p) => dispatch({ type: 'RECOVERY',      payload: p }));
    socket.on('rca:metrics',      (p) => dispatch({ type: 'METRICS',       payload: p }));
    socket.on('rca:report',       (p) => dispatch({ type: 'REPORT',        payload: p }));

    return () => { socket.disconnect(); };
  }, []);

  return state;
}
