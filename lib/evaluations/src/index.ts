// Credential-like text redaction for Eval Export (ADR-0080)
export { redactValue } from './redact.js';
export type { Redaction, RedactionResult } from './redact.js';

// Thread → scenario export (Eval Export, ADR-0080)
export {
  buildExportSource,
  buildExportScenario,
  allowedExportTypes,
  formatSuiteYaml,
  ExportScenarioError,
} from './thread-export.js';
export type {
  ExportSource,
  ExportScenarioType,
  ExportScenarioInput,
  ArgCheck,
} from './thread-export.js';

// Schemas and types
export {
  SuiteSchema,
  ScenarioSchema,
  validateScenarioTurns,
  DeterministicScenarioSchema,
  SemanticScenarioSchema,
  LlmJudgeScenarioSchema,
  StructuredScenarioSchema,
  HumanScenarioSchema,
  ScoringSchema,
  EvalRunSchema,
  ScenarioResultSchema,
  ScenarioResultDetailsSchema,
  JudgeCalibrationSchema,
  JsonOf,
} from './schemas.js';
export type {
  Suite,
  Scenario,
  DeterministicScenario,
  SemanticScenario,
  LlmJudgeScenario,
  StructuredScenario,
  GatedMcpTool,
  HumanScenario,
  Scoring,
  EvalRun,
  ScenarioResult,
  ScenarioResultDetails,
  JudgeCalibration,
} from './schemas.js';

// Store
export { EvaluationsStore, bootEvaluations, getEvaluationsStore } from './store.js';
export type {
  EvalRunFilters,
  HumanResultUpdate,
  JudgeCalibrationInput,
  CalibrationDisagreement,
  CalibrationSummary,
} from './store.js';

// Loader
export { loadSuites, loadSuite } from './loader.js';
export type { SuiteLoaderConfig } from './loader.js';

// Runner
export { runEval, executeScenario, runScenario, getScoredScenarios } from './runner.js';
export type {
  RunConfig,
  RunResult,
  RunScenarioResult,
  SkillExpansionMiddlewareLike,
  SkillGatedToolsMiddlewareLike,
  SkillGatedMcpToolsMiddlewareFactoryLike,
  ToolSyntaxMiddlewareLike,
} from './runner.js';

// Token usage reported by a provider
export { extractUsage } from './usage.js';
export type { TokenUsage } from './usage.js';

// Comparator
export { compareRuns } from './comparator.js';
export type { ComparisonResult, ScenarioComparison } from './comparator.js';

// Determinism probe
export {
  analyzeDeterminism,
  describeError,
  formatProbeReport,
  parseResultPath,
  probeExitCode,
} from './probe.js';
export type {
  DeterminismAnalysis,
  Outcome,
  ProbeEntry,
  ProbeRun,
  ScenarioDeterminism,
} from './probe.js';

// Stream trace (bin/eval-stream-trace.ts)
export {
  formatStreamTrace,
  longestRepeatRun,
  summarizeStreamTrace,
  toTraceChunks,
} from './stream-trace.js';
export type {
  FormatOptions,
  RepeatRun,
  StreamedChunkLike,
  StreamTraceSummary,
  TraceChannel,
  TraceChunk,
} from './stream-trace.js';

// Failure category reporting
export { getFailureCategory } from './failure-category.js';
export type { FailureCategory } from './failure-category.js';

// Baseline regression checks
export {
  loadBaselineFile,
  findBaselineEntry,
  compareToBaseline,
  evaluateBaselineCheck,
  BaselineEntrySchema,
} from './baseline.js';
export type {
  BaselineVerdict,
  BaselineEntry,
  BaselineFile,
  BaselineRunRecord,
  FindBaselineEntryResult,
  CompareToBaselineResult,
  BaselineCheckResult,
} from './baseline.js';

// Serializer
export {
  writeResultYaml,
  readResultYaml,
  writeResultHtml,
  writeComparisonHtml,
  writeReviewManifest,
  readReviewManifest,
} from './serializer.js';
export type { ReviewManifest, ReviewEntry } from './serializer.js';

// Trace → scenario source (bin/eval-from-trace.ts, and the
// GET /api/v1/traces/:traceId/scenario-source endpoint)
export {
  buildScenarioSource,
  buildScenarioDraft,
  formatSuiteYamlBlock,
} from './trace-scenario-source.js';
export type {
  ScenarioSource,
  ScenarioSourceMessage,
  ScenarioTurnSeed,
  ScenarioUserTurnSeed,
  ScenarioToolTurnSeed,
  ScenarioDraftOptions,
} from './trace-scenario-source.js';

// User-facing skill Scenario (typed Checks + Statements)
export { runSkillScenario } from './user/skill-scenario.js';
export type {
  SkillCheck,
  SkillScenarioCase,
  SkillScenarioConfig,
  SkillCheckResult,
  SkillScenarioResult,
} from './user/skill-scenario.js';
export { runRubricJudge } from './executors/rubric-judge.js';
export type {
  RubricJudgeDetails,
  RubricJudgeInput,
  RubricCriterionResult,
} from './executors/rubric-judge.js';

// User-facing evaluations: pure domain units (no I/O)
export * from './user/catalog-values.js';
export * from './user/calibration.js';
export * from './user/content-hash.js';
export * from './user/setup-key.js';
export * from './user/verdict.js';
export * from './user/cost-estimate.js';
export * from './user/evals-json-to-scenarios.js';
export * from './user/judge-check.js';
export * from './user/report.js';
export * from './user/duration.js';
export * from './user/rule-sentence.js';
export * from './user/user-store.js';
export * from './user/catalog-loader.js';
export * from './user/judge-scored.js';
