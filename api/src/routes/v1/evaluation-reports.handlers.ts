import {
  CAPABILITY_IDS,
  buildLeaderboard,
  capabilityCatalog,
  classifyFailure,
  compareReports,
  deriveReport,
  dominantFailure,
  groupRunsBySetupKey,
  headlineSentence,
  judgeKey,
  JUDGE_CHECK_WARN_BELOW,
  leverSentence,
  passConsistency,
  regressionCallout,
  DeleteBlockedError,
  type BuiltInCatalog,
  type CapabilityCatalog,
  type CapabilityId,
  type Comparison,
  type FailureMode,
  type LeaderboardRow,
  type RegressionCallout,
  type Report,
  type RunRecord,
  type StoredJudgeCheck,
  type TrialRecord,
  type UserEvaluationsStore,
} from '@tkottke90/evaluations';
import { stringify } from 'yaml';
import { failureEvidenceFrom } from '../../services/evaluations/failure-evidence.js';
import { conflict, invalid, notFound, ok, type EvaluationResult } from './evaluations.handlers.js';

export interface ReportHandlerDeps {
  store: Pick<
    UserEvaluationsStore,
    'findRuns' | 'findTrialDetails' | 'getJudgeCheck' | 'deleteBySetupKey' | 'deleteByCandidateKey'
  >;
  getCatalog: () => BuiltInCatalog | null;
  /** The Skill Content Hash the skill would have if run now; null if it is gone. */
  currentSkillContentHash: (skillName: string) => Promise<string | null>;
}

const EMPTY_CATALOG: CapabilityCatalog = {
  calls_tools: [],
  chains_tools: [],
  follows_instructions: [],
  writes_well: [],
};

function catalogOf(deps: ReportHandlerDeps): { catalog: CapabilityCatalog; version: string } {
  const loaded = deps.getCatalog();
  return loaded
    ? { catalog: capabilityCatalog(loaded), version: loaded.version }
    : { catalog: EMPTY_CATALOG, version: '' };
}

// Every Report there is: Runs pool by Setup Key (spec 8).
function allReports(deps: ReportHandlerDeps): { reports: Report[]; version: string } {
  const { catalog, version } = catalogOf(deps);
  const reports = groupRunsBySetupKey(deps.store.findRuns()).map((runs) =>
    deriveReport(runs, catalog),
  );
  return { reports, version };
}

const newestFirst = (a: Report, b: Report): number => b.startedAt.localeCompare(a.startedAt);

export function leaderboardHandler(deps: ReportHandlerDeps): EvaluationResult<LeaderboardRow[]> {
  const { reports, version } = allReports(deps);
  return ok(buildLeaderboard(reports, version));
}

export function listReportsHandler(deps: ReportHandlerDeps): EvaluationResult<Report[]> {
  return ok(allReports(deps).reports.sort(newestFirst));
}

export interface ScenarioRow {
  evaluationId: string;
  scenarioId: string;
  trials: Array<Pick<TrialRecord, 'trialNumber' | 'result' | 'errorKind' | 'latencyMs'>>;
}

export interface ReportDetail {
  report: Report;
  headline: string;
  /** One line per Capability that is not Works well, with a suggested lever. */
  levers: Array<{ capability: CapabilityId; failure: FailureMode | null; sentence: string }>;
  scenarios: ScenarioRow[];
  regression: RegressionCallout | null;
  judgeCheck: StoredJudgeCheck | null;
  /** The skill's text or tools changed since this Report ran; null when not a skill Report. */
  skillChanged: boolean | null;
}

function scenarioRows(runs: readonly RunRecord[]): ScenarioRow[] {
  const rows: ScenarioRow[] = [];
  for (const run of runs) {
    const byScenario = new Map<string, TrialRecord[]>();
    for (const t of run.trials) {
      byScenario.set(t.scenarioId, [...(byScenario.get(t.scenarioId) ?? []), t]);
    }
    for (const [scenarioId, trials] of byScenario) {
      rows.push({
        evaluationId: run.evaluationId,
        scenarioId,
        trials: trials.map((t) => ({
          trialNumber: t.trialNumber,
          result: t.result,
          ...(t.errorKind ? { errorKind: t.errorKind } : {}),
          ...(t.latencyMs !== undefined ? { latencyMs: t.latencyMs } : {}),
        })),
      });
    }
  }
  return rows;
}

// Why the failed Trials of one Capability failed, from what they stored.
function leversFor(
  deps: ReportHandlerDeps,
  report: Report,
  runs: readonly RunRecord[],
): ReportDetail['levers'] {
  if (!report.capabilities) return [];
  const levers: ReportDetail['levers'] = [];
  for (const capability of CAPABILITY_IDS) {
    const assessment = report.capabilities[capability];
    if (assessment.verdict === 'not_assessed' || assessment.verdict === 'works_well') continue;

    const modes: FailureMode[] = [];
    for (const run of runs.filter((r) => r.capability === capability)) {
      for (const trial of deps.store.findTrialDetails(run.runId)) {
        if (trial.result === 'failed')
          modes.push(classifyFailure(failureEvidenceFrom(trial.details)));
      }
    }
    const scored = assessment.trials - assessment.errored;
    const passed = assessment.passRate === null ? 0 : Math.round(assessment.passRate * scored);
    const dominant = dominantFailure(modes);
    levers.push({
      capability,
      failure: dominant,
      sentence: leverSentence({
        capability,
        dominant,
        consistency: passConsistency(passed, scored),
      }),
    });
  }
  return levers;
}

function skillNameOf(runs: readonly RunRecord[]): string | null {
  const id = runs.find((r) => r.evaluationId.startsWith('skill:'))?.evaluationId;
  // "skill:<name>" or "skill:<name>:custom"
  return id ? (id.split(':')[1] ?? null) : null;
}

export async function getReportHandler(
  deps: ReportHandlerDeps,
  setupKey: string,
): Promise<EvaluationResult<ReportDetail>> {
  const runs = deps.store.findRuns({ setupKey });
  if (runs.length === 0) return notFound(`Report "${setupKey}" was not found`);

  const { catalog } = catalogOf(deps);
  const report = deriveReport(runs, catalog);
  const { reports } = allReports(deps);

  const skill = report.skillContentHash !== null ? skillNameOf(runs) : null;
  const current = skill ? await deps.currentSkillContentHash(skill) : null;

  return ok({
    report,
    headline: headlineSentence(report),
    levers: leversFor(deps, report, runs),
    scenarios: scenarioRows(runs),
    regression: regressionCallout(report, reports),
    judgeCheck: report.judge
      ? deps.store.getJudgeCheck(judgeKey(report.judge), JUDGE_CHECK_WARN_BELOW)
      : null,
    skillChanged: skill && current ? current !== report.skillContentHash : null,
  });
}

export interface TrialDetailRow {
  evaluationId: string;
  scenarioId: string;
  trialNumber: number;
  result: TrialRecord['result'];
  errorKind?: TrialRecord['errorKind'];
  /** What the Trial stored: the response, tool calls, Judge reasons. Shape varies by Scenario. */
  details?: unknown;
}

// The drill-down below a Scenario: what each Trial actually said and how it was
// judged. Kept apart from the Report so opening a Report stays light.
export function getTrialDetailsHandler(
  deps: Pick<ReportHandlerDeps, 'store'>,
  setupKey: string,
  scenarioId: string | undefined,
): EvaluationResult<TrialDetailRow[]> {
  if (!scenarioId) return invalid('scenario is required');
  const runs = deps.store.findRuns({ setupKey });
  if (runs.length === 0) return notFound(`Report "${setupKey}" was not found`);
  const rows: TrialDetailRow[] = [];
  for (const run of runs) {
    for (const trial of deps.store.findTrialDetails(run.runId)) {
      if (trial.scenarioId !== scenarioId) continue;
      rows.push({
        evaluationId: run.evaluationId,
        scenarioId: trial.scenarioId,
        trialNumber: trial.trialNumber,
        result: trial.result,
        ...(trial.errorKind ? { errorKind: trial.errorKind } : {}),
        ...(trial.details !== undefined ? { details: trial.details } : {}),
      });
    }
  }
  return ok(rows);
}

export const EXPORT_FORMAT = 'amazing-hashbrown-evaluation-report';
export const EXPORT_FORMAT_VERSION = 1;

export interface ReportExport {
  filename: string;
  yaml: string;
}

// Model names carry slashes and colons ("library/qwen:7b"); keep file names tame.
function exportFilename(model: string, exportedAt: Date): string {
  const safe = model
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return `evaluation-${safe || 'report'}-${exportedAt.toISOString().slice(0, 10)}.yaml`;
}

/**
 * The whole Report as one shareable YAML document: the same data the Report page
 * shows, plus what every Trial stored (responses, tool calls, Judge reasons).
 * Nothing is redacted, so the file can hold private content.
 */
export async function exportReportHandler(
  deps: ReportHandlerDeps,
  setupKey: string,
  now: () => Date = () => new Date(),
): Promise<EvaluationResult<ReportExport>> {
  const detail = await getReportHandler(deps, setupKey);
  if (!detail.ok) return detail;

  // Key on the Evaluation too: two Evaluations can share a scenario id.
  const stored = new Map<string, unknown>();
  for (const run of deps.store.findRuns({ setupKey })) {
    for (const trial of deps.store.findTrialDetails(run.runId)) {
      if (trial.details === undefined) continue;
      stored.set(
        `${run.evaluationId}\u0000${trial.scenarioId}\u0000${trial.trialNumber}`,
        trial.details,
      );
    }
  }

  const scenarios = detail.data.scenarios.map((row) => ({
    ...row,
    trials: row.trials.map((t) => {
      const details = stored.get(
        `${row.evaluationId}\u0000${row.scenarioId}\u0000${t.trialNumber}`,
      );
      return details !== undefined ? { ...t, details } : t;
    }),
  }));

  const exportedAt = now();
  const document = {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: exportedAt.toISOString(),
    catalogVersion: detail.data.report.catalogVersion,
    ...detail.data,
    scenarios,
  };

  const header =
    "# Evaluation report export. Includes the model's responses and tool calls; check it for private content before sharing.\n";
  return ok({
    filename: exportFilename(detail.data.report.candidate.model, exportedAt),
    yaml: header + stringify(document),
  });
}

export function compareHandler(
  deps: ReportHandlerDeps,
  a: string | undefined,
  b: string | undefined,
): EvaluationResult<Comparison> {
  if (!a || !b) return notFound('Compare needs two Reports: a and b', 'missing_report');
  const { catalog } = catalogOf(deps);
  const reports = [a, b].map((key) => {
    const runs = deps.store.findRuns({ setupKey: key });
    return runs.length > 0 ? deriveReport(runs, catalog) : null;
  });
  const [left, right] = reports;
  if (!left) return notFound(`Report "${a}" was not found`);
  if (!right) return notFound(`Report "${b}" was not found`);
  return ok(compareReports(left, right));
}

// Both deletes are blocked while any matching Run is active (spec 8, 10).
function deleting(remove: () => number, what: string): EvaluationResult<{ deleted: number }> {
  try {
    const deleted = remove();
    return deleted === 0 ? notFound(`${what} was not found`) : ok({ deleted });
  } catch (err) {
    if (err instanceof DeleteBlockedError) {
      return conflict(`${what} has a Run in progress; stop it first`, 'run_in_progress');
    }
    throw err;
  }
}

export function deleteReportHandler(
  deps: Pick<ReportHandlerDeps, 'store'>,
  setupKey: string,
): EvaluationResult<{ deleted: number }> {
  return deleting(() => deps.store.deleteBySetupKey(setupKey), `Report "${setupKey}"`);
}

export function deleteCandidateHandler(
  deps: Pick<ReportHandlerDeps, 'store'>,
  key: string,
): EvaluationResult<{ deleted: number }> {
  return deleting(() => deps.store.deleteByCandidateKey(key), `Candidate "${key}"`);
}
