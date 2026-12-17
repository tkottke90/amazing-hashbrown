import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  runScenario as libRunScenario,
  runSkillScenario as libRunSkillScenario,
  type RunConfig,
  type RunScenarioResult,
  type Scenario,
  type SkillScenarioCase,
  type SkillScenarioConfig,
  type SkillScenarioResult,
  type Suite,
} from '@tkottke90/evaluations';
import type { ScenarioExecutor } from './evaluation-orchestrator.js';
import { ScenarioInvalid } from './trial-runner.js';

// What a PlannedScenario's opaque `spec` holds: a Built-In Scenario with the
// Suite it belongs to (for the harness system prompt), or one skill case.
export type ScenarioSpec =
  | { kind: 'builtin'; scenario: Scenario; suite: Suite }
  | { kind: 'skill'; skillName: string; scenario: SkillScenarioCase }
  // A skill case that cannot run (a missing or unreadable file): it is stored as
  // an errored Trial with this message instead of being silently dropped.
  | { kind: 'invalid'; message: string };

// The parts of RunConfig / SkillScenarioConfig that do not depend on which
// Candidate is being run: the tool set, system prompt and skill middleware.
export interface ExecutorEnvironment {
  builtin: (
    suite: Suite,
  ) => Omit<
    RunConfig,
    'model' | 'modelId' | 'judgeModel' | 'judgeModelId' | 'suiteId' | 'suitePaths' | 'resultPath'
  >;
  skill: (
    skillName: string,
  ) => Omit<SkillScenarioConfig, 'skillName' | 'model' | 'modelId' | 'judgeModel' | 'judgeModelId'>;
}

export interface ExecutorDeps {
  runScenario?: (s: Scenario, suite: Suite, config: RunConfig) => Promise<RunScenarioResult>;
  runSkillScenario?: (
    s: SkillScenarioCase,
    config: SkillScenarioConfig,
  ) => Promise<SkillScenarioResult>;
}

// A skill result is "scored" only when every Check could be graded. If one could
// not (a Statement with no Judge) but another already failed, the Scenario has
// failed regardless; if nothing failed it is unscored rather than passed.
export function skillPassed(result: SkillScenarioResult): boolean | null {
  if (result.scored) return result.passed;
  return result.checks.some((c) => c.passed === false) ? false : null;
}

export function createScenarioExecutor(
  environment: ExecutorEnvironment,
  deps: ExecutorDeps = {},
): ScenarioExecutor {
  const runScenario = deps.runScenario ?? libRunScenario;
  const runSkillScenario = deps.runSkillScenario ?? libRunSkillScenario;

  return async (planned, context) => {
    const spec = planned.spec as ScenarioSpec;
    if (spec.kind === 'invalid') throw new ScenarioInvalid(spec.message);
    const candidate: BaseChatModel = context.candidate;
    // Scenarios that need no Judge never touch it; the Candidate stands in
    // because RunConfig requires a model there.
    const judge = context.judge ?? candidate;

    if (spec.kind === 'builtin') {
      const out = await runScenario(spec.scenario, spec.suite, {
        ...environment.builtin(spec.suite),
        suiteId: spec.suite.suite.id,
        // RunConfig also serves runEval, which loads suites and writes result
        // files; runScenario does neither, so these are never read.
        suitePaths: { bundledPath: '' },
        resultPath: '',
        model: candidate,
        modelId: 'candidate',
        judgeModel: judge,
        judgeModelId: context.judge ? 'judge' : 'candidate',
      });
      return {
        passed: out.result.passed,
        ...(out.usage ? { usage: out.usage } : {}),
        details: out.result.details,
      };
    }

    const result = await runSkillScenario(spec.scenario, {
      ...environment.skill(spec.skillName),
      skillName: spec.skillName,
      model: candidate,
      modelId: 'candidate',
      ...(context.judge ? { judgeModel: context.judge, judgeModelId: 'judge' } : {}),
    });
    return {
      passed: skillPassed(result),
      ...(result.usage ? { usage: result.usage } : {}),
      details: { response: result.response, checks: result.checks, toolCalls: result.toolCalls },
    };
  };
}
