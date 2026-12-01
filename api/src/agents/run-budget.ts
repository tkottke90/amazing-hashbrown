import { env } from '../config/env.js';
import { AUTO_CONTINUE_CAP } from './recursion-guard.middleware.js';

// Upper bound on graph supersteps one LLM call can cost: the model node, the
// tool node, and one node per `beforeModel` middleware hook. Measured at
// roughly 4.5-7.7 on the real task stack; 10 leaves margin for added
// middleware. See ADR-0080.
export const BACKSTOP_SUPERSTEPS_PER_CALL = 10;

export type RunBudgetKind = 'standard' | 'subAgent';

export interface RunBudget {
  // The Run Budget: LLM calls the Loop Guard allows (what it counts).
  llmCalls: number;
  // Fraction of the budget at which the Loop Guard checks in.
  warnThreshold: number;
  // LangGraph's own limit, in supersteps: a Backstop that only a broken Loop
  // Guard should ever reach. Hand this to the framework, never `llmCalls`.
  backstop: number;
}

type AgentRunConfig = {
  recursionLimit?: number;
  recursionWarnThreshold?: number;
  subAgentRecursionLimit?: number;
};

// Single source for the numbers every agent pairs with the Recursion Guard.
// Before this existed each call site passed the same `recursionLimit` to both
// the guard (counted in LLM calls) and LangGraph (counted in supersteps),
// which cut the real budget to roughly a fifth. See ADR-0080 and
// docs/superpowers/specs/2026-12-01-run-budget-design.md.
export function resolveRunBudget(
  kind: RunBudgetKind = 'standard',
  agentConfig: AgentRunConfig | undefined = env.agent,
): RunBudget {
  const llmCalls =
    kind === 'subAgent'
      ? (agentConfig?.subAgentRecursionLimit ?? 25)
      : (agentConfig?.recursionLimit ?? 100);
  const warnThreshold = agentConfig?.recursionWarnThreshold ?? 0.75;

  // The longest stretch a Run can go without anyone looking: every Auto-Continue
  // plus the Check-In that finally escalates. The Backstop must outlast it.
  const checkInInterval = Math.max(1, Math.floor(llmCalls * warnThreshold));
  const longestUnattendedCalls = Math.max(llmCalls, checkInInterval * (AUTO_CONTINUE_CAP + 1));

  return {
    llmCalls,
    warnThreshold,
    backstop: longestUnattendedCalls * BACKSTOP_SUPERSTEPS_PER_CALL,
  };
}
