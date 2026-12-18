import { runDuration } from './duration.js';
import {
  CAPABILITY_IDS,
  REGRESSION_POINTS,
  type CapabilityId,
  type Recommendation,
} from './catalog-values.js';
import { candidateKey, type CandidateIdentity, type JudgeIdentity } from './setup-key.js';
import {
  assessCapability,
  fitScore,
  recommend,
  verdictRank,
  type CapabilityAssessment,
  type CapabilityAssessments,
  type EvaluationTally,
} from './verdict.js';

export type TrialResult = 'passed' | 'failed' | 'errored' | 'unscored';
// Why a Trial errored; kept apart from "failed" so a Report can say "timed out".
export type TrialErrorKind = 'timed_out' | 'provider_error' | 'other';
export type RunStatus = 'queued' | 'running' | 'complete' | 'stopped' | 'interrupted';

export interface TrialRecord {
  scenarioId: string;
  trialNumber: number;
  result: TrialResult;
  errorKind?: TrialErrorKind;
  latencyMs?: number;
  costUsd?: number;
}

// One stored Evaluation Run with its Trials, as read back from storage.
export interface RunRecord {
  runId: string;
  evaluationId: string;
  /** The Capability a Built-In Evaluation serves; null for a Custom Evaluation. */
  capability: CapabilityId | null;
  candidate: CandidateIdentity;
  judge: JudgeIdentity | null;
  setupKey: string;
  skillContentHash: string | null;
  catalogVersion: string;
  trialsPerScenario: number;
  status: RunStatus;
  startedAt: string;
  /** When work began, after queue wait. Absent on rows from before it was recorded. */
  runningAt?: string | null;
  endedAt: string | null;
  trials: TrialRecord[];
}

// Which Built-In Evaluations serve which Capability, from the current catalog.
export type CapabilityCatalog = Record<CapabilityId, readonly string[]>;

export interface EvaluationSummary {
  evaluationId: string;
  capability: CapabilityId | null;
  /** Pass Rate 0 to 1, or null with no scored Trials. An Evaluation never gets a Verdict. */
  passRate: number | null;
  passed: number;
  failed: number;
  errored: number;
  unscored: number;
  /** True when at least one Run of it finished complete. */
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
  /** Active run time summed over this Report's Runs (not the calendar span between checks). */
  durationMs: number | null;
  /** Some Run fell back to its queued time, so the total may include waiting. */
  durationApproximate: boolean;
  /** Some Run's time is unknown (interrupted), so the total is a minimum. */
  durationIncomplete: boolean;
  evaluations: EvaluationSummary[];
  /** Empty for a Custom Evaluation's Report: Verdicts live only on Capabilities. */
  capabilities: CapabilityAssessments | null;
  fitScore: number | null;
  recommendation: Recommendation | null;
  /** Every Capability assessed. Only a complete Report can head the Leaderboard. */
  complete: boolean;
  partialReasons: PartialReason[];
  totalCostUsd: number | null;
  /** True when some Trial reported no cost, so totalCostUsd understates. */
  costIncomplete: boolean;
}

// Spec 8: Runs form one Report only with the same Setup Key. Only a Run that
// finished complete counts toward a Verdict; partial Runs mark the Report
// partial instead of silently shaping its numbers.
export function deriveReport(runs: readonly RunRecord[], catalog: CapabilityCatalog): Report {
  const first = runs[0];
  if (!first) throw new Error('deriveReport needs at least one Run');
  if (runs.some((r) => r.setupKey !== first.setupKey)) {
    throw new Error('deriveReport got Runs with different Setup Keys; they cannot pool');
  }

  const evaluations = summariseEvaluations(runs);
  const isBuiltIn = runs.some((r) => r.capability !== null);
  const capabilities = isBuiltIn ? assessCapabilities(evaluations, catalog) : null;
  const trials = runs.flatMap((r) => r.trials);
  const costs = trials.map((t) => t.costUsd);
  const reasons = partialReasons(runs, trials);

  return {
    setupKey: first.setupKey,
    candidateKey: candidateKey(first.candidate),
    candidate: first.candidate,
    judge: first.judge,
    skillContentHash: first.skillContentHash,
    catalogVersion: first.catalogVersion,
    trialsPerScenario: first.trialsPerScenario,
    startedAt: runs.map((r) => r.startedAt).sort()[0] ?? first.startedAt,
    endedAt: latestEnd(runs),
    ...reportDuration(runs),
    evaluations,
    capabilities,
    fitScore: capabilities ? fitScore(capabilities) : null,
    recommendation: capabilities ? recommend(capabilities) : null,
    complete:
      capabilities !== null &&
      CAPABILITY_IDS.every((id) => capabilities[id].verdict !== 'not_assessed'),
    partialReasons: reasons,
    totalCostUsd: costs.some((c) => c !== undefined)
      ? costs.reduce<number>((t, c) => t + (c ?? 0), 0)
      : null,
    costIncomplete: costs.some((c) => c === undefined),
  };
}

function summariseEvaluations(runs: readonly RunRecord[]): EvaluationSummary[] {
  const byEvaluation = new Map<string, RunRecord[]>();
  for (const run of runs) {
    byEvaluation.set(run.evaluationId, [...(byEvaluation.get(run.evaluationId) ?? []), run]);
  }
  return [...byEvaluation.entries()].map(([evaluationId, group]) => {
    const complete = group.filter((r) => r.status === 'complete');
    const tally = tallyTrials(
      evaluationId,
      complete.flatMap((r) => r.trials),
    );
    const scored = tally.passed + tally.failed;
    return {
      ...tally,
      capability: group[0]?.capability ?? null,
      passRate: scored > 0 ? tally.passed / scored : null,
      complete: complete.length > 0,
    };
  });
}

function tallyTrials(evaluationId: string, trials: readonly TrialRecord[]): EvaluationTally {
  const count = (result: TrialResult): number => trials.filter((t) => t.result === result).length;
  return {
    evaluationId,
    passed: count('passed'),
    failed: count('failed'),
    errored: count('errored'),
    unscored: count('unscored'),
  };
}

function assessCapabilities(
  evaluations: readonly EvaluationSummary[],
  catalog: CapabilityCatalog,
): CapabilityAssessments {
  const tallies = evaluations.filter((e) => e.complete);
  return Object.fromEntries(
    CAPABILITY_IDS.map((id) => [
      id,
      assessCapability({ expectedEvaluationIds: catalog[id], tallies }),
    ]),
  ) as CapabilityAssessments;
}

function partialReasons(
  runs: readonly RunRecord[],
  trials: readonly TrialRecord[],
): PartialReason[] {
  const reasons = new Set<PartialReason>();
  for (const run of runs) {
    if (run.status === 'stopped') reasons.add('stopped');
    if (run.status === 'interrupted') reasons.add('interrupted');
    if (run.status === 'running' || run.status === 'queued') reasons.add('running');
  }
  if (runs[0]?.judge === null && trials.some((t) => t.result === 'unscored'))
    reasons.add('no_judge');
  return [...reasons];
}

function reportDuration(
  runs: readonly RunRecord[],
): Pick<Report, 'durationMs' | 'durationApproximate' | 'durationIncomplete'> {
  const each = runs.map((r) => runDuration({ ...r, trialCount: r.trials.length }));
  const known = each.filter((d) => d.ms !== null);
  return {
    durationMs: known.length > 0 ? known.reduce((t, d) => t + (d.ms ?? 0), 0) : null,
    durationApproximate: known.some((d) => d.approximate),
    durationIncomplete: known.length < each.length,
  };
}

function latestEnd(runs: readonly RunRecord[]): string | null {
  const ends = runs.map((r) => r.endedAt).filter((e): e is string => e !== null);
  return ends.length > 0 ? (ends.sort().at(-1) ?? null) : null;
}

// Group stored Runs by Setup Key, ready for deriveReport.
export function groupRunsBySetupKey(runs: readonly RunRecord[]): RunRecord[][] {
  const groups = new Map<string, RunRecord[]>();
  for (const run of runs) groups.set(run.setupKey, [...(groups.get(run.setupKey) ?? []), run]);
  return [...groups.values()];
}

export interface LeaderboardRow {
  candidateKey: string;
  candidate: CandidateIdentity;
  /** complete: has a complete Report. incomplete: only partial Reports so far. */
  state: 'complete' | 'incomplete';
  /** The latest complete Report, else the latest partial one. */
  report: Report;
  /** True when this row's Report was made against an older catalog. */
  olderCatalog: boolean;
}

function newest(reports: readonly Report[]): Report | undefined {
  return [...reports].sort((a, b) =>
    (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt),
  )[0];
}

// Spec 8: one row per Candidate showing its latest complete Report; partial
// Reports never replace a complete one. Only Built-In Reports qualify (a Custom
// Evaluation's Report has no Capabilities). Current-catalog rows sort first.
export function buildLeaderboard(
  reports: readonly Report[],
  currentCatalogVersion: string,
): LeaderboardRow[] {
  const builtIn = reports.filter((r) => r.capabilities !== null);
  const byCandidate = new Map<string, Report[]>();
  for (const report of builtIn) {
    byCandidate.set(report.candidateKey, [...(byCandidate.get(report.candidateKey) ?? []), report]);
  }
  const rows: LeaderboardRow[] = [];
  for (const [key, group] of byCandidate) {
    const complete = newest(group.filter((r) => r.complete));
    const report = complete ?? newest(group);
    if (!report) continue;
    rows.push({
      candidateKey: key,
      candidate: report.candidate,
      state: complete ? 'complete' : 'incomplete',
      report,
      olderCatalog: report.catalogVersion !== currentCatalogVersion,
    });
  }
  return rows.sort(
    (a, b) =>
      Number(a.olderCatalog) - Number(b.olderCatalog) ||
      Number(b.state === 'complete') - Number(a.state === 'complete') ||
      (b.report.fitScore ?? -1) - (a.report.fitScore ?? -1) ||
      a.candidateKey.localeCompare(b.candidateKey),
  );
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

const judgeLabel = (j: JudgeIdentity | null): string | null =>
  j ? `${j.provider}/${j.model}` : null;

// What differs between two Reports' setups, in a fixed order.
export function setupDifferences(a: Report, b: Report): SetupDifference[] {
  const fields: Array<[SetupField, string | number | null, string | number | null]> = [
    ['provider', a.candidate.provider, b.candidate.provider],
    ['model', a.candidate.model, b.candidate.model],
    ['temperature', a.candidate.temperature, b.candidate.temperature],
    ['topP', a.candidate.topP, b.candidate.topP],
    ['topK', a.candidate.topK, b.candidate.topK],
    ['repeatPenalty', a.candidate.repeatPenalty, b.candidate.repeatPenalty],
    ['numCtx', a.candidate.numCtx, b.candidate.numCtx],
    ['judge', judgeLabel(a.judge), judgeLabel(b.judge)],
    ['catalogVersion', a.catalogVersion, b.catalogVersion],
    ['skillContentHash', a.skillContentHash, b.skillContentHash],
    ['trialsPerScenario', a.trialsPerScenario, b.trialsPerScenario],
  ];
  return fields.filter(([, x, y]) => x !== y).map(([field, x, y]) => ({ field, a: x, b: y }));
}

export interface RegressionFinding {
  capability: CapabilityId;
  from: CapabilityAssessment;
  to: CapabilityAssessment;
  reasons: Array<'verdict_dropped' | 'pass_rate_fell'>;
}

export interface RegressionCallout {
  previous: Report;
  findings: RegressionFinding[];
  /** What changed in the setup between the two Reports. */
  setupChanges: SetupDifference[];
}

// Spec 8: the newest complete Report against the previous complete Report of
// the same Candidate with the same Judge and Catalog Version. Flags a
// Capability whose Verdict dropped a band or whose Pass Rate fell by more than
// REGRESSION_POINTS. Null when there is no qualifying earlier Report or nothing
// regressed.
export function regressionCallout(
  latest: Report,
  allReports: readonly Report[],
): RegressionCallout | null {
  if (!latest.complete || !latest.capabilities) return null;
  const sameJudge = (r: Report): boolean => judgeLabel(r.judge) === judgeLabel(latest.judge);
  const previous = newest(
    allReports.filter(
      (r) =>
        r.setupKey !== latest.setupKey &&
        r.complete &&
        r.candidateKey === latest.candidateKey &&
        r.catalogVersion === latest.catalogVersion &&
        sameJudge(r) &&
        (r.endedAt ?? r.startedAt) < (latest.endedAt ?? latest.startedAt),
    ),
  );
  if (!previous?.capabilities) return null;

  const findings: RegressionFinding[] = [];
  for (const capability of CAPABILITY_IDS) {
    const from = previous.capabilities[capability];
    const to = latest.capabilities[capability];
    const reasons: RegressionFinding['reasons'] = [];
    if (from.verdict !== 'not_assessed' && to.verdict !== 'not_assessed') {
      if (verdictRank(to.verdict) < verdictRank(from.verdict)) reasons.push('verdict_dropped');
    }
    if (from.passRate !== null && to.passRate !== null) {
      if ((from.passRate - to.passRate) * 100 > REGRESSION_POINTS) reasons.push('pass_rate_fell');
    }
    if (reasons.length > 0) findings.push({ capability, from, to, reasons });
  }
  if (findings.length === 0) return null;
  return { previous, findings, setupChanges: setupDifferences(previous, latest) };
}

export interface CapabilityComparison {
  capability: CapabilityId;
  a: CapabilityAssessment;
  b: CapabilityAssessment;
  /** b minus a, in percentage points; null if either has no Pass Rate. */
  passRateDeltaPoints: number | null;
  verdictChanged: boolean;
}

export interface Comparison {
  recommendation: { a: Recommendation | null; b: Recommendation | null };
  fitScore: { a: number | null; b: number | null; delta: number | null };
  capabilities: CapabilityComparison[];
  setupDifferences: SetupDifference[];
  /** False when the Judge or Catalog Version differs: still shown, with a warning. */
  directlyComparable: boolean;
}

// Spec 8: Compare takes any two Reports. It always opens; a differing Judge or
// Catalog Version only sets directlyComparable to false.
export function compareReports(a: Report, b: Report): Comparison {
  const capabilities: CapabilityComparison[] =
    a.capabilities && b.capabilities
      ? CAPABILITY_IDS.map((capability) => {
          const left = (a.capabilities as CapabilityAssessments)[capability];
          const right = (b.capabilities as CapabilityAssessments)[capability];
          return {
            capability,
            a: left,
            b: right,
            passRateDeltaPoints:
              left.passRate !== null && right.passRate !== null
                ? (right.passRate - left.passRate) * 100
                : null,
            verdictChanged: left.verdict !== right.verdict,
          };
        })
      : [];
  return {
    recommendation: { a: a.recommendation, b: b.recommendation },
    fitScore: {
      a: a.fitScore,
      b: b.fitScore,
      delta: a.fitScore !== null && b.fitScore !== null ? b.fitScore - a.fitScore : null,
    },
    capabilities,
    setupDifferences: setupDifferences(a, b),
    directlyComparable:
      judgeLabel(a.judge) === judgeLabel(b.judge) && a.catalogVersion === b.catalogVersion,
  };
}
