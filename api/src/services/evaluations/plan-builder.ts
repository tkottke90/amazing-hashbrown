import {
  SuiteSchema,
  evalsJsonToScenarios,
  evaluationContentHash,
  isJudgeScored,
  skillContentHash,
  type BuiltInCatalog,
  type CandidateIdentity,
  type JudgeIdentity,
  type ModelPricing,
  type StoredEvalCase,
  type FileResolver,
  type Suite,
} from '@tkottke90/evaluations';
import { buildEstimate, type Estimate } from './estimate.js';
import type { BatchPlan, PlannedEvaluation, PlannedScenario } from './evaluation-orchestrator.js';
import type { ScenarioSpec } from './scenario-executor.js';

// What the user asked to run, already validated: the Candidate, the Judge (or
// none) and how many Trials per Scenario.
export interface PlanRequest {
  candidate: CandidateIdentity;
  judge: JudgeIdentity | null;
  trials: number;
  baseSeed?: number;
}

// What the estimate needs from configuration and past Runs.
export interface PlanPricing {
  candidate: ModelPricing;
  judge: ModelPricing | null;
  priorLatenciesMs: readonly number[];
  thresholdUsd: number;
}

export interface BuiltPlan {
  plan: BatchPlan;
  estimate: Estimate;
  scenarioCount: number;
  judgeScoredCount: number;
  /** The Judge is the model under test, so it marks its own work (spec 6). */
  selfJudging: boolean;
}

export const DEFAULT_BASE_SEED = 42;

function isSelfJudging(request: PlanRequest): boolean {
  return (
    request.judge !== null &&
    request.judge.provider === request.candidate.provider &&
    request.judge.model === request.candidate.model
  );
}

// Everything every Evaluation of the Batch shares is assembled here once, so
// Runs of one Batch carry one Evaluation Content Hash and pool into one Report.
function finish(input: {
  request: PlanRequest;
  pricing: PlanPricing;
  catalogVersion: string;
  evaluations: PlannedEvaluation[];
  hashInput: unknown[];
  skillHash: string | null;
}): BuiltPlan {
  const { request, pricing, evaluations } = input;
  const all = evaluations.flatMap((e) => e.scenarios);
  const judgeScoredCount = all.filter((s) => s.judgeScored).length;
  const estimate = buildEstimate({
    scenarios: all.length,
    judgeScoredScenarios: judgeScoredCount,
    trials: request.trials,
    candidatePricing: pricing.candidate,
    judgePricing: request.judge ? pricing.judge : null,
    priorLatenciesMs: pricing.priorLatenciesMs,
    thresholdUsd: pricing.thresholdUsd,
  });
  return {
    plan: {
      candidate: request.candidate,
      judge: request.judge,
      trialsPerScenario: request.trials,
      baseSeed: request.baseSeed ?? DEFAULT_BASE_SEED,
      catalogVersion: input.catalogVersion,
      evaluationContentHash: evaluationContentHash(input.hashInput),
      skillContentHash: input.skillHash,
      evaluations,
      estimate: estimate.total,
      candidatePricing: pricing.candidate,
      judgePricing: request.judge ? pricing.judge : null,
    },
    estimate,
    scenarioCount: all.length,
    judgeScoredCount,
    selfJudging: isSelfJudging(request),
  };
}

// A Built-In Evaluation's Scenarios run under the harness prompt of a Suite
// shaped like the dev ones; synthesising it through SuiteSchema applies the
// same defaults a YAML suite would get.
function suiteFor(evaluation: BuiltInCatalog['evaluations'][number]): Suite {
  return SuiteSchema.parse({
    suite: { id: evaluation.id, name: evaluation.name, purpose: evaluation.purpose },
    scenarios: evaluation.scenarios,
  });
}

export function buildBuiltInPlan(
  catalog: BuiltInCatalog,
  request: PlanRequest,
  pricing: PlanPricing,
): BuiltPlan {
  const evaluations: PlannedEvaluation[] = catalog.evaluations.map((evaluation) => {
    const suite = suiteFor(evaluation);
    return {
      evaluationId: evaluation.id,
      name: evaluation.name,
      capability: evaluation.capability,
      scenarios: evaluation.scenarios.map((scenario): PlannedScenario => ({
        scenarioId: scenario.id,
        judgeScored: isJudgeScored(scenario),
        spec: { kind: 'builtin', scenario, suite } satisfies ScenarioSpec,
      })),
    };
  });
  return finish({
    request,
    pricing,
    catalogVersion: catalog.version,
    evaluations,
    hashInput: catalog.evaluations.flatMap((e) => e.scenarios),
    skillHash: null,
  });
}

// Everything about one skill the plan needs, already read from disk and the
// database. Reading is I/O and belongs to the caller (skill-plan-input.ts).
export interface SkillPlanInput {
  skillName: string;
  /** The Evaluation's display name, e.g. "my-skill" or "my-skill (custom)". */
  evaluationName: string;
  evaluationId: string;
  expandedSkillText: string;
  gatedToolNames: readonly string[];
  cases: readonly StoredEvalCase[];
  resolveFile: FileResolver;
  catalogVersion: string;
}

export function buildSkillPlan(
  input: SkillPlanInput,
  request: PlanRequest,
  pricing: PlanPricing,
): BuiltPlan {
  const converted = evalsJsonToScenarios(input.cases, input.resolveFile);
  const seen = new Map<string, number>();
  const scenarios: PlannedScenario[] = [];
  const hashInput: unknown[] = [];

  for (const c of converted) {
    // Two cases sharing an id would merge in the Report matrix, so number repeats.
    const n = (seen.get(c.id) ?? 0) + 1;
    seen.set(c.id, n);
    const scenarioId = n === 1 ? c.id : `${c.id}#${n}`;

    if (c.ok) {
      scenarios.push({
        scenarioId,
        judgeScored: c.scenario.statements.length > 0,
        spec: {
          kind: 'skill',
          skillName: input.skillName,
          scenario: c.scenario,
        } satisfies ScenarioSpec,
      });
      hashInput.push({ id: scenarioId, scenario: c.scenario });
    } else {
      // A case that cannot run still gets its row, as an errored Trial.
      scenarios.push({
        scenarioId,
        judgeScored: false,
        spec: { kind: 'invalid', message: c.error } satisfies ScenarioSpec,
      });
      hashInput.push({ id: scenarioId, invalid: c.error });
    }
  }

  return finish({
    request,
    pricing,
    catalogVersion: input.catalogVersion,
    evaluations: [
      {
        evaluationId: input.evaluationId,
        name: input.evaluationName,
        capability: null,
        scenarios,
      },
    ],
    hashInput,
    skillHash: skillContentHash({
      expandedSkillText: input.expandedSkillText,
      gatedToolNames: input.gatedToolNames,
    }),
  });
}
