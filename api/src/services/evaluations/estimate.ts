import {
  countCalls,
  estimateDuration,
  estimateRole,
  needsConfirmation,
  totalCost,
  type DurationEstimate,
  type ModelPricing,
  type RoleEstimate,
  type TokenUsage,
  type TotalCost,
} from '@tkottke90/evaluations';
import type { AnyProviderConfig } from '../../config/env.js';
import { isLocalProvider } from './timeouts.js';

// PLACEHOLDERS (spec 13): a typical prompt is the harness system prompt plus
// bound tool schemas plus the Scenario; the output ceiling is what a reply may
// take. Both only set the width of the labelled range, never an exact figure.
export const INPUT_TOKENS_PER_CALL = 6000;
export const OUTPUT_CEILING_PER_CALL = 2048;

// Prices as configured on the model entry (dollars per million tokens). A
// hosted provider with neither price is "cost unknown", not free (spec 7).
export function pricingFor(config: AnyProviderConfig, modelId: string): ModelPricing {
  const entry = config.models?.find((m) => m.id === modelId);
  return {
    hosted: !isLocalProvider(config),
    inputPricePerM: entry?.inputPricePerM ?? null,
    outputPricePerM: entry?.outputPricePerM ?? null,
  };
}

// Actual dollars for one model's reported usage, or undefined when the provider
// reported none or no price is configured (so a missing figure never reads as 0).
export function costOf(usage: TokenUsage | undefined, pricing: ModelPricing): number | undefined {
  if (!usage) return undefined;
  if (pricing.inputPricePerM == null && pricing.outputPricePerM == null) return undefined;
  return (
    (usage.inputTokens * (pricing.inputPricePerM ?? 0) +
      usage.outputTokens * (pricing.outputPricePerM ?? 0)) /
    1_000_000
  );
}

export interface EstimateInput {
  scenarios: number;
  judgeScoredScenarios: number;
  trials: number;
  candidatePricing: ModelPricing;
  /** null when the Run has no Judge. */
  judgePricing: ModelPricing | null;
  /** The Candidate's past call latencies; empty when never run before. */
  priorLatenciesMs: readonly number[];
  thresholdUsd: number;
}

export interface Estimate {
  candidate: RoleEstimate;
  judge: RoleEstimate | null;
  total: TotalCost;
  totalCalls: number;
  duration: DurationEstimate | null;
  needsConfirmation: boolean;
}

export function buildEstimate(input: EstimateInput): Estimate {
  const counts = countCalls({
    scenarios: input.scenarios,
    judgeScoredScenarios: input.judgeScoredScenarios,
    trials: input.trials,
    hasJudge: input.judgePricing !== null,
  });
  const common = {
    inputTokensPerCall: INPUT_TOKENS_PER_CALL,
    outputCeilingPerCall: OUTPUT_CEILING_PER_CALL,
  };
  const candidate = estimateRole({
    ...common,
    calls: counts.candidateCalls,
    pricing: input.candidatePricing,
  });
  const judge = input.judgePricing
    ? estimateRole({ ...common, calls: counts.judgeCalls, pricing: input.judgePricing })
    : null;
  const total = totalCost(judge ? [candidate, judge] : [candidate]);
  const totalCalls = counts.candidateCalls + counts.judgeCalls;
  return {
    candidate,
    judge,
    total,
    totalCalls,
    duration: estimateDuration(totalCalls, input.priorLatenciesMs),
    needsConfirmation: needsConfirmation(total, input.thresholdUsd),
  };
}
