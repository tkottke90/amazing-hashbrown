import { z } from 'zod';
import {
  candidateKey,
  isJudgeScored,
  judgeKey,
  JUDGE_CHECK_WARN_BELOW,
  type BuiltInCatalog,
  type CandidateIdentity,
  type JudgeIdentity,
  type StoredJudgeCheck,
  type UserEvaluationsStore,
} from '@tkottke90/evaluations';
import type { AnyProviderConfig, EvaluationsConfig } from '../../config/env.js';
import { pricingFor, type Estimate } from '../../services/evaluations/estimate.js';
import { runDuration } from '@tkottke90/evaluations';
import type {
  EvaluationOrchestrator,
  LiveStatus,
  LiveTrial,
} from '../../services/evaluations/evaluation-orchestrator.js';
import {
  buildBuiltInPlan,
  buildSkillPlan,
  type BuiltPlan,
  type PlanPricing,
  type PlanRequest,
} from '../../services/evaluations/plan-builder.js';
import type {
  SkillPlanInputResult,
  SkillPlanScope,
} from '../../services/evaluations/skill-plan-input.js';

// Express-agnostic handlers for starting and watching evaluation Batches
// (spec 10). The route files only map a HandlerResult onto HTTP.

export interface EvaluationFailure {
  ok: false;
  status: 400 | 404 | 409 | 500;
  error: string;
  /** Machine-readable reason a client can branch on. */
  code?: string;
  fieldErrors?: Record<string, string[]>;
  /** Extra response fields, e.g. the estimate sent with confirmation_required. */
  extra?: Record<string, unknown>;
}

export type EvaluationResult<T> = { ok: true; data: T } | EvaluationFailure;

export const ok = <T>(data: T): EvaluationResult<T> => ({ ok: true, data });
export const notFound = (error: string, code?: string): EvaluationFailure => ({
  ok: false,
  status: 404,
  error,
  ...(code ? { code } : {}),
});
export const conflict = (
  error: string,
  code: string,
  extra?: Record<string, unknown>,
): EvaluationFailure => ({ ok: false, status: 409, error, code, ...(extra ? { extra } : {}) });
export const invalid = (
  error: string,
  fieldErrors?: Record<string, string[]>,
): EvaluationFailure => ({
  ok: false,
  status: 400,
  error,
  ...(fieldErrors ? { fieldErrors } : {}),
});

export const MAX_TRIALS = 10;

const Sampling = {
  temperature: z.number().nullish(),
  topP: z.number().nullish(),
  topK: z.number().int().nullish(),
  repeatPenalty: z.number().nullish(),
  numCtx: z.number().int().positive().nullish(),
};

const CandidateSchema = z
  .object({ provider: z.string().min(1), model: z.string().min(1), ...Sampling })
  .strict();

const JudgeSchema = z.object({ provider: z.string().min(1), model: z.string().min(1) }).strict();

const ScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('builtin') }).strict(),
  z
    .object({ kind: z.literal('skill'), skill: z.string().min(1), custom: z.boolean().optional() })
    .strict(),
]);

export const BatchRequestSchema = z
  .object({
    scope: ScopeSchema,
    candidate: CandidateSchema,
    // Omitted: the configured default Judge. Explicit null: no Judge.
    judge: JudgeSchema.nullable().optional(),
    trials: z.number().int().min(1).max(MAX_TRIALS).optional(),
    confirmed: z.boolean().optional(),
  })
  .strict();

export type BatchRequest = z.infer<typeof BatchRequestSchema>;

export interface EvaluationHandlerDeps {
  store: Pick<UserEvaluationsStore, 'findRuns' | 'findLatencies' | 'getBatch' | 'getJudgeCheck'>;
  orchestrator: Pick<
    EvaluationOrchestrator,
    'startBatch' | 'stopBatch' | 'liveStatus' | 'activeBatchId'
  >;
  /** null when the Built-In catalog failed to load. */
  getCatalog: () => BuiltInCatalog | null;
  loadSkill: (scope: SkillPlanScope) => Promise<SkillPlanInputResult>;
  providerConfig: (name: string) => AnyProviderConfig | undefined;
  config: EvaluationsConfig;
}

export interface PreparedBatch {
  built: BuiltPlan;
  request: PlanRequest;
  scope: BatchRequest['scope'];
  confirmed: boolean;
}

function nullable<T>(value: T | null | undefined): T | null {
  return value ?? null;
}

function toCandidate(input: z.infer<typeof CandidateSchema>): CandidateIdentity {
  return {
    provider: input.provider,
    model: input.model,
    temperature: nullable(input.temperature),
    topP: nullable(input.topP),
    topK: nullable(input.topK),
    repeatPenalty: nullable(input.repeatPenalty),
    numCtx: nullable(input.numCtx),
  };
}

// Validates a request and turns it into a plan. No side effects: the estimate
// route and the start route share it, so what was estimated is what runs.
export async function prepareBatch(
  deps: EvaluationHandlerDeps,
  body: unknown,
): Promise<EvaluationResult<PreparedBatch>> {
  const parsed = BatchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return invalid(
      'Invalid evaluation request',
      parsed.error.flatten().fieldErrors as Record<string, string[]>,
    );
  }
  const input = parsed.data;

  const candidate = toCandidate(input.candidate);
  const candidateProvider = deps.providerConfig(candidate.provider);
  if (!candidateProvider) {
    return invalid(`Unknown provider "${candidate.provider}"`, {
      'candidate.provider': ['Unknown provider'],
    });
  }

  const judge: JudgeIdentity | null =
    input.judge === undefined
      ? deps.config.defaultJudge
        ? { provider: deps.config.defaultJudge.provider, model: deps.config.defaultJudge.model }
        : null
      : input.judge;
  const judgeProvider = judge ? deps.providerConfig(judge.provider) : undefined;
  if (judge && !judgeProvider) {
    return invalid(`Unknown provider "${judge.provider}"`, {
      'judge.provider': ['Unknown provider'],
    });
  }

  const request: PlanRequest = {
    candidate,
    judge,
    trials: input.trials ?? deps.config.defaultTrials,
  };
  const pricing: PlanPricing = {
    candidate: pricingFor(candidateProvider, candidate.model),
    judge: judge && judgeProvider ? pricingFor(judgeProvider, judge.model) : null,
    priorLatenciesMs: deps.store.findLatencies(candidateKey(candidate)),
    thresholdUsd: deps.config.confirmationThresholdUsd,
  };

  let built: BuiltPlan;
  if (input.scope.kind === 'builtin') {
    const catalog = deps.getCatalog();
    if (!catalog) {
      return conflict('The Built-In evaluation catalog is not available', 'catalog_unavailable');
    }
    if (catalog.evaluations.length === 0) {
      return conflict('The Built-In evaluation catalog has no Evaluations yet', 'catalog_empty');
    }
    built = buildBuiltInPlan(catalog, request, pricing);
  } else {
    const loaded = await deps.loadSkill({ skill: input.scope.skill, custom: input.scope.custom });
    if (!loaded.ok) {
      return loaded.reason === 'skill_not_found'
        ? notFound(`Skill "${input.scope.skill}" was not found`, 'skill_not_found')
        : conflict(`Skill "${input.scope.skill}" has no eval cases to run`, 'no_cases');
    }
    built = buildSkillPlan(loaded.input, request, pricing);
  }

  return ok({ built, request, scope: input.scope, confirmed: input.confirmed === true });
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
  /** The Judge is the model under test (spec 6 warns, never blocks). */
  selfJudging: boolean;
  judge: JudgeIdentity | null;
  /** The cached Judge Check for the chosen Judge; null if it never ran. */
  judgeCheck: StoredJudgeCheck | null;
  /** judgeCheck is below the agreement threshold. */
  judgeCheckWarning: boolean;
}

function judgeCheckFor(
  deps: EvaluationHandlerDeps,
  judge: JudgeIdentity | null,
): StoredJudgeCheck | null {
  return judge ? deps.store.getJudgeCheck(judgeKey(judge), JUDGE_CHECK_WARN_BELOW) : null;
}

export async function estimateHandler(
  deps: EvaluationHandlerDeps,
  body: unknown,
): Promise<EvaluationResult<EstimateResponse>> {
  const prepared = await prepareBatch(deps, body);
  if (!prepared.ok) return prepared;
  const { built, request } = prepared.data;
  const check = judgeCheckFor(deps, request.judge);
  return ok({
    estimate: built.estimate,
    scenarioCount: built.scenarioCount,
    judgeScoredCount: built.judgeScoredCount,
    evaluations: built.plan.evaluations.map((e) => ({
      evaluationId: e.evaluationId,
      name: e.name,
      capability: e.capability,
      scenarios: e.scenarios.length,
    })),
    selfJudging: built.selfJudging,
    judge: request.judge,
    judgeCheck: check,
    judgeCheckWarning: check?.warn ?? false,
  });
}

export async function startBatchHandler(
  deps: EvaluationHandlerDeps,
  body: unknown,
): Promise<EvaluationResult<{ batchId: string; runIds: string[] }>> {
  const prepared = await prepareBatch(deps, body);
  if (!prepared.ok) return prepared;
  const { built, confirmed } = prepared.data;

  // The server enforces the confirmation, not just the button (spec 7).
  if (built.estimate.needsConfirmation && !confirmed) {
    return conflict('This Batch needs confirmation before it starts', 'confirmation_required', {
      estimate: built.estimate,
    });
  }

  const started = deps.orchestrator.startBatch(built.plan);
  // The orchestrator persists its own failures; nothing may reject unhandled.
  void started.done.catch(() => undefined);
  return ok({ batchId: started.batchId, runIds: started.runIds });
}

function durationFields(input: Parameters<typeof runDuration>[0]) {
  const d = runDuration(input);
  return { durationMs: d.ms, durationApproximate: d.approximate };
}

export interface RunProgress {
  runId: string;
  evaluationId: string;
  capability: string | null;
  setupKey: string;
  status: string;
  /** When this Run began work (null while queued). */
  runningAt: string | null;
  /** How long it worked; null while running, queued or interrupted. */
  durationMs: number | null;
  /** True for a Run from before start times were recorded: may include queue wait. */
  durationApproximate: boolean;
  /** The Evaluation's own name; falls back to its id once the Batch is over. */
  evaluationName: string;
  /** Trials this Run will make; only known while the Batch is live. */
  plannedTrials: number | null;
  trials: { passed: number; failed: number; errored: number; unscored: number };
}

export interface BatchSnapshot {
  batchId: string;
  createdAt: string;
  endedAt: string | null;
  stopReason: string | null;
  /** When the Batch left the queue (null while queued). */
  runningAt: string | null;
  /** Whole-Batch work time; null while running, queued or interrupted. */
  durationMs: number | null;
  durationApproximate: boolean;
  /** Nothing more will happen: the SSE stream ends after sending this. */
  finished: boolean;
  /** Who is being checked and judged; only known while the Batch is live. */
  candidate: { provider: string; model: string } | null;
  judge: { provider: string; model: string } | null;
  /** The model being warmed up right now. */
  warming: string | null;
  /** The call in flight right now. */
  current: LiveTrial | null;
  runs: RunProgress[];
}

// Rebuilds a Batch's state from the store alone. It is the REST answer and the
// first SSE message, so a client that reconnects needs no replay (spec 6).
export function batchSnapshot(
  store: Pick<UserEvaluationsStore, 'getBatch' | 'findRuns'>,
  batchId: string,
  live: LiveStatus | null = null,
): BatchSnapshot | null {
  const batch = store.getBatch(batchId);
  if (!batch) return null;
  const runs = store.findRuns({ batchId }).map((run): RunProgress => {
    const count = (result: string): number => run.trials.filter((t) => t.result === result).length;
    return {
      runId: run.runId,
      evaluationId: run.evaluationId,
      capability: run.capability,
      setupKey: run.setupKey,
      status: run.status,
      runningAt: run.runningAt ?? null,
      ...durationFields({ ...run, trialCount: run.trials.length }),
      evaluationName: live?.runs[run.runId]?.evaluationName ?? run.evaluationId,
      plannedTrials: live?.runs[run.runId]?.plannedTrials ?? null,
      trials: {
        passed: count('passed'),
        failed: count('failed'),
        errored: count('errored'),
        unscored: count('unscored'),
      },
    };
  });
  return {
    batchId: batch.batchId,
    createdAt: batch.createdAt,
    endedAt: batch.endedAt,
    stopReason: batch.stopReason,
    runningAt: batch.runningAt,
    ...durationFields({
      runningAt: batch.runningAt,
      startedAt: batch.createdAt,
      endedAt: batch.endedAt,
      // A Batch that was interrupted has no stop reason other than this.
      status: batch.stopReason === 'interrupted' ? 'interrupted' : 'complete',
    }),
    finished: batch.endedAt !== null,
    candidate: live?.candidate ?? null,
    judge: live?.judge ?? null,
    warming: live?.warming ?? null,
    current: live?.current ?? null,
    runs,
  };
}

// The Batch running or queued right now, or none. Lets any page (the sidebar,
// the Evaluations page) show that something is running without knowing its id.
export function getActiveBatchHandler(
  deps: Pick<EvaluationHandlerDeps, 'store' | 'orchestrator'>,
): EvaluationResult<{ batch: BatchSnapshot | null }> {
  const batchId = deps.orchestrator.activeBatchId();
  if (!batchId) return ok({ batch: null });
  return ok({ batch: batchSnapshot(deps.store, batchId, deps.orchestrator.liveStatus(batchId)) });
}

export function getBatchHandler(
  deps: Pick<EvaluationHandlerDeps, 'store' | 'orchestrator'>,
  batchId: string,
): EvaluationResult<BatchSnapshot> {
  const snapshot = batchSnapshot(deps.store, batchId, deps.orchestrator.liveStatus(batchId));
  return snapshot ? ok(snapshot) : notFound(`Batch "${batchId}" was not found`);
}

export function stopBatchHandler(
  deps: Pick<EvaluationHandlerDeps, 'store' | 'orchestrator'>,
  batchId: string,
): EvaluationResult<{ stopped: true }> {
  if (!deps.store.getBatch(batchId)) return notFound(`Batch "${batchId}" was not found`);
  if (!deps.orchestrator.stopBatch(batchId)) {
    return conflict('This Batch is not running', 'batch_not_active');
  }
  return ok({ stopped: true });
}

export function listEvaluationsHandler(
  deps: Pick<EvaluationHandlerDeps, 'getCatalog'>,
): EvaluationResult<{
  catalogVersion: string | null;
  evaluations: Array<{
    evaluationId: string;
    name: string;
    purpose: string;
    capability: string;
    scenarios: number;
    judgeScored: number;
  }>;
}> {
  const catalog = deps.getCatalog();
  if (!catalog) return ok({ catalogVersion: null, evaluations: [] });
  return ok({
    catalogVersion: catalog.version,
    evaluations: catalog.evaluations.map((e) => ({
      evaluationId: e.id,
      name: e.name,
      purpose: e.purpose,
      capability: e.capability,
      scenarios: e.scenarios.length,
      judgeScored: e.scenarios.filter(isJudgeScored).length,
    })),
  });
}
