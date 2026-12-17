import {
  CONFIRMATION_THRESHOLD_USD,
  LOW_OUTPUT_FRACTION,
  SPEND_GUARD_MULTIPLIER,
} from './catalog-values.js';

// Prices as configured in provider settings (dollars per million tokens).
// A model is paid when either price is configured (spec 7).
export interface ModelPricing {
  /** Local providers are free; a hosted provider with no price is "cost unknown". */
  hosted: boolean;
  inputPricePerM?: number | null;
  outputPricePerM?: number | null;
}

export type RoleCost =
  | { kind: 'free' }
  | { kind: 'unknown' }
  | { kind: 'priced'; lowUsd: number; highUsd: number; partialPricing: boolean };

export interface RoleEstimate {
  /** Exact number of model requests. */
  calls: number;
  cost: RoleCost;
}

export interface RoleEstimateInput {
  calls: number;
  /** Prompt length per call, in tokens. */
  inputTokensPerCall: number;
  /** The most the model is allowed to write per call, in tokens. */
  outputCeilingPerCall: number;
  pricing: ModelPricing;
}

function isPaid(pricing: ModelPricing): boolean {
  return pricing.inputPricePerM != null || pricing.outputPricePerM != null;
}

export function estimateRole(input: RoleEstimateInput): RoleEstimate {
  const { pricing, calls } = input;
  if (!pricing.hosted && !isPaid(pricing)) return { calls, cost: { kind: 'free' } };
  if (!isPaid(pricing)) return { calls, cost: { kind: 'unknown' } };

  const inPrice = pricing.inputPricePerM ?? 0;
  const outPrice = pricing.outputPricePerM ?? 0;
  const inputCost = ((input.inputTokensPerCall * inPrice) / 1_000_000) * calls;
  const outputAt = (fraction: number): number =>
    ((input.outputCeilingPerCall * fraction * outPrice) / 1_000_000) * calls;
  return {
    calls,
    cost: {
      kind: 'priced',
      lowUsd: inputCost + outputAt(LOW_OUTPUT_FRACTION),
      highUsd: inputCost + outputAt(1),
      partialPricing: pricing.inputPricePerM == null || pricing.outputPricePerM == null,
    },
  };
}

export interface CallCounts {
  candidateCalls: number;
  judgeCalls: number;
}

// Exact call counts (spec 7): Scenarios x Trials for the Candidate, plus Judge
// calls for judge-scored Scenarios. With no Judge there are no Judge calls.
export function countCalls(input: {
  scenarios: number;
  judgeScoredScenarios: number;
  trials: number;
  hasJudge: boolean;
}): CallCounts {
  return {
    candidateCalls: input.scenarios * input.trials,
    judgeCalls: input.hasJudge ? input.judgeScoredScenarios * input.trials : 0,
  };
}

export type TotalCost =
  { kind: 'free' } | { kind: 'unknown' } | { kind: 'priced'; lowUsd: number; highUsd: number };

// "Cost unknown" in either role makes the total unknown: a partial sum would
// understate what a user is about to spend.
export function totalCost(roles: readonly RoleEstimate[]): TotalCost {
  const costs = roles.map((r) => r.cost);
  if (costs.some((c) => c.kind === 'unknown')) return { kind: 'unknown' };
  const priced = costs.filter(
    (c): c is Extract<RoleCost, { kind: 'priced' }> => c.kind === 'priced',
  );
  if (priced.length === 0) return { kind: 'free' };
  return {
    kind: 'priced',
    lowUsd: priced.reduce((t, c) => t + c.lowUsd, 0),
    highUsd: priced.reduce((t, c) => t + c.highUsd, 0),
  };
}

// Spec 7: at or below the threshold a Batch starts in one click. Above it, or
// when cost is unknown on a hosted provider, a second click is required. The
// server enforces this, so it lives here as a pure rule both sides can share.
export function needsConfirmation(
  total: TotalCost,
  thresholdUsd: number = CONFIRMATION_THRESHOLD_USD,
): boolean {
  if (total.kind === 'unknown') return true;
  if (total.kind === 'free') return false;
  return total.highUsd > thresholdUsd;
}

// The Batch stops itself once spend exceeds twice the top of its estimate.
// Returns null when there is nothing to guard (free, unknown, or no usage
// reported): the Run is never blocked for lack of numbers.
export function spendGuardLimit(total: TotalCost): number | null {
  if (total.kind !== 'priced') return null;
  return total.highUsd * SPEND_GUARD_MULTIPLIER;
}

export function spendExceeded(actualUsd: number | undefined, total: TotalCost): boolean {
  const limit = spendGuardLimit(total);
  if (limit === null || actualUsd === undefined) return false;
  return actualUsd > limit;
}

export interface DurationEstimate {
  lowMs: number;
  highMs: number;
}

// Rough duration from the Candidate's own prior latencies (median to 90th
// percentile per call). null when no prior latency is known: guessing would be
// worse than saying nothing.
export function estimateDuration(
  totalCalls: number,
  priorLatenciesMs: readonly number[],
): DurationEstimate | null {
  if (priorLatenciesMs.length === 0) return null;
  const sorted = [...priorLatenciesMs].sort((a, b) => a - b);
  const at = (q: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return { lowMs: at(0.5) * totalCalls, highMs: at(0.9) * totalCalls };
}
