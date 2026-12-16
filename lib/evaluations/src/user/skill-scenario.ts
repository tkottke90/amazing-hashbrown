import { HumanMessage } from '@langchain/core/messages';
import type { BaseChatModel, BindToolsInput } from '@langchain/core/language_models/chat_models';
import { runDeterministic } from '../executors/deterministic.js';
import { runRubricJudge } from '../executors/rubric-judge.js';
import type { InvokedToolCall } from '../executors/tool-call.js';
import {
  invokeToolCallModel,
  resolveGatedSkillState,
  resolveGatedTools,
  withSystemPrompt,
  type SkillExpansionMiddlewareLike,
  type SkillGatedToolsMiddlewareLike,
} from '../runner.js';
import { extractUsage, type TokenUsage } from '../usage.js';

// Structurally identical to EvalCheck in @tkottke90/skills-manager. Redeclared
// here (not imported) because this package has no dependency on skills-manager
// and shouldn't gain one just for a five-member union; the API converts a
// skill's stored checks straight into this shape.
export type SkillCheck =
  | { kind: 'contains'; text: string }
  | { kind: 'not_contains'; text: string }
  | { kind: 'calls_tool'; tool: string; arg?: { name: string; contains: string } }
  | { kind: 'not_calls_tool'; tool: string }
  | { kind: 'matches'; pattern: string };

export interface SkillScenarioCase {
  /** What the user says; the skill is invoked in front of it as `/<skill> `. */
  prompt: string;
  /** Shown to the Judge as what a good answer looks like; never a Check itself. */
  expectedOutput: string;
  /** Statements: plain sentences the Judge answers yes or no to. */
  statements: string[];
  /** Typed Checks scored in code, with no Judge. */
  checks: SkillCheck[];
}

export interface SkillScenarioConfig {
  skillName: string;
  model: BaseChatModel;
  modelId: string;
  /** Required to score Statements; without it they are reported as not scored. */
  judgeModel?: BaseChatModel;
  judgeModelId?: string;
  tools: BindToolsInput[];
  systemPrompt?: string;
  skillExpansionMiddleware: SkillExpansionMiddlewareLike;
  skillGatedToolsMiddleware: SkillGatedToolsMiddlewareLike;
}

export interface SkillCheckResult {
  /** The Check as the user wrote it: a sentence for a Statement, else a short description. */
  label: string;
  kind: 'statement' | SkillCheck['kind'];
  /** null when the Check could not be scored (a Statement with no Judge). */
  passed: boolean | null;
  reason?: string;
}

export interface SkillScenarioResult {
  /** True only when every Check passed. False if any failed or could not be scored. */
  passed: boolean;
  /** False when at least one Check could not be scored; callers treat the
   * Scenario as Not assessed rather than as a failure. */
  scored: boolean;
  response: string;
  toolCalls: InvokedToolCall[];
  checks: SkillCheckResult[];
  latencyMs: number;
  /** Judge-side bias flag, true when the Judge is the model under test. */
  biasRisk: boolean;
  usage?: TokenUsage;
}

function argText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function scoreCheck(
  check: SkillCheck,
  response: string,
  toolCalls: InvokedToolCall[],
): SkillCheckResult {
  switch (check.kind) {
    case 'contains': {
      const { passed } = runDeterministic({ match: 'contains', expected: check.text }, response);
      return { kind: check.kind, label: `Contains "${check.text}"`, passed };
    }
    case 'not_contains': {
      const { passed } = runDeterministic({ match: 'contains', expected: check.text }, response);
      return { kind: check.kind, label: `Doesn't contain "${check.text}"`, passed: !passed };
    }
    case 'matches': {
      const { passed } = runDeterministic({ match: 'regex', expected: check.pattern }, response);
      return { kind: check.kind, label: `Matches ${check.pattern}`, passed };
    }
    case 'calls_tool': {
      const calls = toolCalls.filter((c) => c.name === check.tool);
      if (calls.length === 0) {
        return {
          kind: check.kind,
          label: `Calls ${check.tool}`,
          passed: false,
          reason: `${check.tool} was not called`,
        };
      }
      if (!check.arg) return { kind: check.kind, label: `Calls ${check.tool}`, passed: true };
      const { name, contains } = check.arg;
      const matched = calls.some((c) => argText(c.args[name] ?? '').includes(contains));
      return {
        kind: check.kind,
        label: `Calls ${check.tool} with ${name} containing "${contains}"`,
        passed: matched,
        ...(matched
          ? {}
          : { reason: `no ${check.tool} call had ${name} containing "${contains}"` }),
      };
    }
    case 'not_calls_tool': {
      const called = toolCalls.some((c) => c.name === check.tool);
      return {
        kind: check.kind,
        label: `Doesn't call ${check.tool}`,
        passed: !called,
        ...(called ? { reason: `${check.tool} was called` } : {}),
      };
    }
  }
}

/**
 * Runs one skill case once: the skill is loaded exactly as typing `/<skill>`
 * does (the real expansion and gated-tools middleware, injected), the model
 * answers in a single turn with tools offered but never executed, and every
 * Check is scored. Statements go to the Judge as one Rubric; the typed Checks
 * are scored in code and need no Judge. The Scenario passes only when every
 * Check passes.
 */
export async function runSkillScenario(
  scenario: SkillScenarioCase,
  config: SkillScenarioConfig,
): Promise<SkillScenarioResult> {
  const { messages, activeSkill } = await resolveGatedSkillState(
    [new HumanMessage(`/${config.skillName} ${scenario.prompt}`)],
    config.skillName,
    config.skillExpansionMiddleware,
  );
  const tools = await resolveGatedTools(
    config.tools,
    activeSkill,
    config.skillGatedToolsMiddleware,
  );

  const call = await invokeToolCallModel(
    config.model,
    withSystemPrompt(messages, config.systemPrompt),
    tools,
  );

  const checks: SkillCheckResult[] = scenario.checks.map((check) =>
    scoreCheck(check, call.content, call.toolCalls),
  );

  let biasRisk = false;
  if (scenario.statements.length > 0) {
    if (config.judgeModel && config.judgeModelId) {
      const rubric = await runRubricJudge(
        {
          input: scenario.prompt,
          rubric: scenario.expectedOutput || 'Judge each criterion on its own merits.',
          criteria: scenario.statements,
        },
        call.content,
        config.modelId,
        config.judgeModel,
        config.judgeModelId,
        call.toolCalls,
      );
      biasRisk = rubric.biasRisk;
      checks.push(
        ...rubric.criteria.map((c): SkillCheckResult => ({
          kind: 'statement',
          label: c.text,
          passed: c.passed,
          reason: c.reason,
        })),
      );
    } else {
      checks.push(
        ...scenario.statements.map((text): SkillCheckResult => ({
          kind: 'statement',
          label: text,
          passed: null,
          reason: 'No Judge was selected, so this Statement was not scored',
        })),
      );
    }
  }

  const scored = checks.every((c) => c.passed !== null);
  return {
    passed: checks.every((c) => c.passed === true),
    scored,
    response: call.content,
    toolCalls: call.toolCalls,
    checks,
    latencyMs: call.latencyMs,
    biasRisk,
    usage: extractUsage(call.response),
  };
}
