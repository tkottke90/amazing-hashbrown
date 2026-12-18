// Response shapes of the Evaluations API (docs/App-Docs/Evaluations-API.md).
// Mirrored by hand from lib/evaluations because the UI does not depend on that
// package; test/fixtures/evaluations.ts holds API-shaped samples that keep the
// two honest.

export type CapabilityId = 'calls_tools' | 'chains_tools' | 'follows_instructions' | 'writes_well';
export type Verdict = 'works_well' | 'unreliable' | 'doesnt_work';
export type CapabilityVerdict = Verdict | 'not_assessed';
export type Recommendation = 'full_agent' | 'sub_agent' | 'not_recommended';
export type TrialResult = 'passed' | 'failed' | 'errored' | 'unscored';
export type TrialErrorKind = 'timed_out' | 'provider_error' | 'other';
export type RunStatus = 'queued' | 'running' | 'complete' | 'stopped' | 'interrupted';
export type NotAssessedReason =
  'missing_run' | 'unscored' | 'no_scored_trials' | 'too_many_errored';

export interface CandidateIdentity {
  provider: string;
  model: string;
  temperature: number | null;
  topP: number | null;
  topK: number | null;
  repeatPenalty: number | null;
  numCtx: number | null;
}

export interface JudgeIdentity {
  provider: string;
  model: string;
}

export interface CapabilityAssessment {
  verdict: CapabilityVerdict;
  /** 0 to 1, or null with no scored Trials. */
  passRate: number | null;
  errored: number;
  trials: number;
  notAssessedReason?: NotAssessedReason;
}

export type CapabilityAssessments = Record<CapabilityId, CapabilityAssessment>;

export interface EvaluationSummary {
  evaluationId: string;
  capability: CapabilityId | null;
  passRate: number | null;
  passed: number;
  failed: number;
  errored: number;
  unscored: number;
  complete: boolean;
}

export type PartialReason = 'stopped' | 'interrupted' | 'running' | 'no_judge';

export interface Report {
  setupKey: string;
  candidateKey: string;
  candidate: CandidateIdentity;
  judge: JudgeIdentity | null;
  skillContentHash: string | null;
  catalogVersion: string;
  trialsPerScenario: number;
  startedAt: string;
  endedAt: string | null;
  /** Work time summed over this Report's Runs. */
  durationMs: number | null;
  durationApproximate: boolean;
  /** Some Run's time is unknown, so durationMs is a minimum. */
  durationIncomplete: boolean;
  evaluations: EvaluationSummary[];
  capabilities: CapabilityAssessments | null;
  fitScore: number | null;
  recommendation: Recommendation | null;
  complete: boolean;
  partialReasons: PartialReason[];
  totalCostUsd: number | null;
  costIncomplete: boolean;
}

export interface LeaderboardRow {
  candidateKey: string;
  candidate: CandidateIdentity;
  state: 'complete' | 'incomplete';
  report: Report;
  olderCatalog: boolean;
}

export type SetupField =
  | 'provider'
  | 'model'
  | 'temperature'
  | 'topP'
  | 'topK'
  | 'repeatPenalty'
  | 'numCtx'
  | 'judge'
  | 'catalogVersion'
  | 'skillContentHash'
  | 'trialsPerScenario';

export interface SetupDifference {
  field: SetupField;
  a: string | number | null;
  b: string | number | null;
}

export interface CapabilityComparison {
  capability: CapabilityId;
  a: CapabilityAssessment;
  b: CapabilityAssessment;
  passRateDeltaPoints: number | null;
  verdictChanged: boolean;
}

export interface Comparison {
  recommendation: { a: Recommendation | null; b: Recommendation | null };
  fitScore: { a: number | null; b: number | null; delta: number | null };
  capabilities: CapabilityComparison[];
  setupDifferences: SetupDifference[];
  directlyComparable: boolean;
}

export type FailureMode = 'no_tool_call' | 'wrong_tool_or_args' | 'prose_question' | 'other';

export interface ScenarioRow {
  evaluationId: string;
  scenarioId: string;
  trials: Array<{
    trialNumber: number;
    result: TrialResult;
    errorKind?: TrialErrorKind;
    latencyMs?: number;
  }>;
}

export interface StoredJudgeCheck {
  provider: string;
  model: string;
  agreed: number;
  total: number;
  warn: boolean;
  disagreed: string[];
  checkedAt: string;
}

export interface RegressionCallout {
  previous: Report;
  findings: Array<{
    capability: CapabilityId;
    from: CapabilityAssessment;
    to: CapabilityAssessment;
    reasons: Array<'verdict_dropped' | 'pass_rate_fell'>;
  }>;
  setupChanges: SetupDifference[];
}

export interface ReportDetail {
  report: Report;
  headline: string;
  levers: Array<{ capability: CapabilityId; failure: FailureMode | null; sentence: string }>;
  scenarios: ScenarioRow[];
  regression: RegressionCallout | null;
  judgeCheck: StoredJudgeCheck | null;
  skillChanged: boolean | null;
}

export interface TrialDetailRow {
  evaluationId: string;
  scenarioId: string;
  trialNumber: number;
  result: TrialResult;
  errorKind?: TrialErrorKind;
  details?: unknown;
}

export type RoleCost =
  | { kind: 'free' }
  | { kind: 'unknown' }
  | { kind: 'priced'; lowUsd: number; highUsd: number; partialPricing: boolean };

export type TotalCost =
  { kind: 'free' } | { kind: 'unknown' } | { kind: 'priced'; lowUsd: number; highUsd: number };

export interface Estimate {
  candidate: { calls: number; cost: RoleCost };
  judge: { calls: number; cost: RoleCost } | null;
  total: TotalCost;
  totalCalls: number;
  duration: { lowMs: number; highMs: number } | null;
  needsConfirmation: boolean;
}

export interface EstimateResponse {
  estimate: Estimate;
  scenarioCount: number;
  judgeScoredCount: number;
  evaluations: Array<{
    evaluationId: string;
    name: string;
    capability: string | null;
    scenarios: number;
  }>;
  selfJudging: boolean;
  judge: JudgeIdentity | null;
  judgeCheck: StoredJudgeCheck | null;
  judgeCheckWarning: boolean;
}

export interface RunProgress {
  runId: string;
  evaluationId: string;
  capability: CapabilityId | null;
  setupKey: string;
  status: RunStatus;
  /** When this Run began work (null while queued). */
  runningAt: string | null;
  /** How long it worked; null while queued, running or interrupted. */
  durationMs: number | null;
  /** From before start times were recorded: may include time spent queued. */
  durationApproximate: boolean;
  /** The Evaluation's own name (its id once the Batch is over). */
  evaluationName: string;
  /** Trials this Run will make; null once the Batch is over. */
  plannedTrials: number | null;
  trials: { passed: number; failed: number; errored: number; unscored: number };
}

export type BatchStopReason = 'user' | 'provider_failures' | 'spend_guard' | 'interrupted';

export interface BatchSnapshot {
  batchId: string;
  createdAt: string;
  endedAt: string | null;
  stopReason: BatchStopReason | null;
  /** When the Batch left the queue (null while queued). */
  runningAt: string | null;
  durationMs: number | null;
  durationApproximate: boolean;
  finished: boolean;
  candidate: { provider: string; model: string } | null;
  judge: { provider: string; model: string } | null;
  /** The model being warmed up right now. */
  warming: string | null;
  /** The call in flight right now. */
  current: CurrentTrial | null;
  runs: RunProgress[];
}

export interface CurrentTrial {
  runId: string;
  evaluationName: string;
  scenarioId: string;
  trialNumber: number;
  /** ISO time this attempt began. */
  startedAt: string;
  /** The attempt is cancelled this long after it starts. */
  timeoutMs: number;
}

export type BatchEvent =
  | {
      type: 'run_started';
      batchId: string;
      runId: string;
      evaluationId: string;
      position: number;
      total: number;
      startedAt: string;
    }
  | { type: 'batch_started'; batchId: string; startedAt: string }
  | {
      type: 'trial_finished';
      batchId: string;
      runId: string;
      scenarioId: string;
      trialNumber: number;
      result: TrialResult;
      errorKind?: TrialErrorKind;
    }
  | {
      type: 'trial_started';
      batchId: string;
      runId: string;
      scenarioId: string;
      trialNumber: number;
      startedAt: string;
      timeoutMs: number;
    }
  | { type: 'warming_up'; batchId: string; model: string }
  | { type: 'waiting'; batchId: string; runId: string; waiting: boolean }
  | { type: 'run_finished'; batchId: string; runId: string; status: RunStatus; endedAt: string }
  | {
      type: 'batch_finished';
      batchId: string;
      stopReason: BatchStopReason | null;
      endedAt: string;
    };

/** One message on the progress stream: the opening snapshot, then events. */
export type BatchStreamMessage = ({ type: 'snapshot' } & BatchSnapshot) | BatchEvent;

export interface ModelSampling {
  temperature: number | null;
  topP: number | null;
  topK: number | null;
  repeatPenalty: number | null;
  numCtx: number | null;
}

/** What a Batch runs: every Built-In Evaluation, or one skill's cases. */
export type BatchScope =
  | { kind: 'builtin' }
  | { kind: 'skill'; skill: string; /** a built-in skill's Custom Evaluation */ custom?: boolean };

export interface BatchRequest {
  scope: BatchScope;
  candidate: { provider: string; model: string } & Partial<ModelSampling>;
  /** Omitted: the server's default Judge. null: no Judge. */
  judge?: JudgeIdentity | null;
  trials?: number;
  confirmed?: boolean;
}

export type CalibrationStep = 'warming_up' | 'tiny' | 'normal' | 'large';

/** One model's measured response times and the limit derived from them. */
export interface Calibration {
  provider: string;
  model: string;
  tinyMs: number;
  normalMs: number;
  largeMs: number;
  largeTokens: number;
  largeTokensEstimated: boolean;
  coldLoadMs: number;
  timeoutMs: number;
  measuredAt: string;
}

export interface CalibrationStatus {
  calibration: Calibration | null;
  /** The call being timed now, when this model is the one being calibrated. */
  running: { step: CalibrationStep; stepStartedAt: string } | null;
  /** Another model is being calibrated, so this one must wait. */
  busyWithOther: boolean;
  failed: { step: CalibrationStep; error: string } | null;
}
