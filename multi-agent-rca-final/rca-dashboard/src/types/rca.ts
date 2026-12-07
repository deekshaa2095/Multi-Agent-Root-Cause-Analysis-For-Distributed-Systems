// RCA — Shared TypeScript types

export type IncidentPhase =
  | 'monitoring'
  | 'incident_active'
  | 'analyzing'
  | 'consensus'
  | 'validating'
  | 'simulating'
  | 'rolling_back'
  | 'verifying'
  | 'healed'
  | 'hold';

export interface LogEntry {
  type:       'REQUEST' | 'SYSTEM' | 'RAW';
  timestamp:  string;
  level?:     string;
  method?:    string;
  path?:      string;
  statusCode?: number;
  latencyMs?:  number;
  isError:    boolean;
  raw:        string;
}

export interface AnomalyPayload {
  type:              'ANOMALY_DETECTED';
  sessionId:         string;
  timestamp:         string;
  endpoint:          string;
  errorCode:         number;
  consecutiveErrors: number;
  logSnippet:        string;
  stats:             Record<string, number>;
  agentVersion?:     string;
}

export interface CommitResult {
  rank:           number;
  sha:            string;
  subject:        string;
  author:         string;
  date:           string;
  semanticScore:  number;
  combinedScore:  number;
  diffSnippet:    string;
}

export interface ConsensusLocks {
  temporal: boolean;
  semantic: boolean;
  llm:      boolean;
}

export interface VerdictPayload {
  verdict:       'ROLLBACK' | 'HOLD';
  rootCause:     string;
  commitSHA:     string;
  commitMessage: string;
  commitDate:    string;
  confidence:    number;
  reasoning:     string;
  locks:         ConsensusLocks;
  anomalyTimestamp: string;
  endpoint:      string;
  rcaCompletedAt: string;
}

export interface ValidationResult {
  approved:    boolean;
  confidence:  number;
  sha:         string;
  reason:      string;
  issues:      string[];
  ts:          string;
}

export interface SimResult {
  clean:        boolean;
  sha:          string;
  filesChanged: number;
  diffSummary:  string;
  reason:       string;
  ts:           string;
}

export interface RollbackResult {
  success:    boolean;
  sha:        string;
  revertSha?: string;
  stdout?:    string;
  error?:     string;
  ts:         string;
}

export interface HealthCheck {
  attempt:  number;
  status:   number;
  ok:       boolean;
  error?:   string;
  ts:       string;
}

export interface HealthResult {
  healed:      boolean;
  passCount:   number;
  failCount:   number;
  totalChecks: number;
  checks:      HealthCheck[];
  ts:          string;
}

export interface RCAMetrics {
  mttr:                    number | null;
  detectionLatency:        number | null;
  rcaTime:                 number | null;
  rollbackTime:            number | null;
  serviceRestorationTime:  number | null;
  incidentResolutionTime:  number | null;
  rcaAccuracy:             number | null;
  rollbackSuccessRate:     number | null;
  recoverySuccessRate:     number | null;
  falsePositiveRate:       number | null;
  engineerInterventionRate: number | null;
  recoveryConfidenceScore: number | null;
  rollbackLoops:           number;
  verdict:                 string | null;
  success:                 boolean | null;
}

export interface TimelineEvent {
  ts:     string;
  phase:  string;
  detail: string;
  status: 'active' | 'done' | 'failed';
}

export interface RCAReport {
  incidentId:     string;
  generatedAt:    string;
  verdict:        string;
  rootCause:      string;
  commitSHA:      string;
  commitMessage:  string;
  confidence:     number;
  reasoning:      string;
  revertCommit?:  string;
  healthVerified: boolean;
  timeline:       TimelineEvent[];
  metrics:        RCAMetrics;
  locks:          ConsensusLocks;
  anomaly:        Partial<AnomalyPayload> | null;
  gitContext:     Partial<CommitResult>[];
  summary:        string;
}

export interface RCAState {
  phase:          IncidentPhase;
  incidentId:     string;
  anomaly:        AnomalyPayload | null;
  gitContext:     CommitResult[] | null;
  verdict:        VerdictPayload | null;
  validation:     ValidationResult | null;
  rollbackSim:    SimResult | null;
  rollbackResult: RollbackResult | null;
  healthResult:   HealthResult | null;
  metrics:        RCAMetrics | null;
  report:         RCAReport | null;
  timeline:       TimelineEvent[];
  recentLogs:     LogEntry[];
  connected:      boolean;
  lastUpdate:     string | null;
}

export type RCAAction =
  | { type: 'SYNC';          payload: Partial<RCAState> }
  | { type: 'LOG';           payload: LogEntry }
  | { type: 'STATUS';        payload: { phase: IncidentPhase; detail: string; timeline: TimelineEvent[] } }
  | { type: 'ANOMALY';       payload: AnomalyPayload }
  | { type: 'LAYER3_READY';  payload: { commits: CommitResult[] } }
  | { type: 'LAYER4_READY';  payload: VerdictPayload }
  | { type: 'VALIDATION';    payload: ValidationResult }
  | { type: 'SIM_DONE';      payload: SimResult }
  | { type: 'ROLLBACK_DONE'; payload: RollbackResult }
  | { type: 'HEALTH_CHECK';  payload: HealthCheck }
  | { type: 'HEALED';        payload: HealthResult }
  | { type: 'HOLD';          payload: { reason: string } }
  | { type: 'METRICS';       payload: RCAMetrics }
  | { type: 'REPORT';        payload: RCAReport }
  | { type: 'CONNECTED';     payload: boolean };
