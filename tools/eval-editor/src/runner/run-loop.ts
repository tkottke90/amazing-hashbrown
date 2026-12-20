import type { AdaptedScenario } from './adapter.js';

// The order-of-work part of a run, with the model call injected so it is testable without one.
// bin/eval-run.ts supplies `execute` (the library's executeScenario) and prints the events.

export interface TrialOutcome {
  passed: boolean;
  failureCategory?: string;
  transcript?: string;
}

export interface TrialResult extends TrialOutcome {
  evalId: string;
  trial: number;
  startedAt: string;
}

export type RunEvent =
  | { type: 'start'; runId: string; total: number; evals: number }
  | {
      type: 'progress';
      done: number;
      total: number;
      evalId: string;
      trial: number;
      passed: boolean;
    };

export function splitScenarioId(id: string): { evalId: string; trial: number } {
  const at = id.lastIndexOf('#');
  return { evalId: id.slice(0, at), trial: Number(id.slice(at + 1)) };
}

export interface RunTrialsOptions {
  runId: string;
  scenarios: AdaptedScenario[];
  execute: (scenario: AdaptedScenario) => Promise<TrialOutcome>;
  signal?: AbortSignal;
  onEvent?: (event: RunEvent) => void;
}

export async function runTrials(
  options: RunTrialsOptions,
): Promise<{ trials: TrialResult[]; cancelled: boolean }> {
  const { scenarios, signal } = options;
  const emit = options.onEvent ?? (() => undefined);
  const evals = new Set(scenarios.map((s) => splitScenarioId(s.id).evalId)).size;
  emit({ type: 'start', runId: options.runId, total: scenarios.length, evals });

  const trials: TrialResult[] = [];
  for (const scenario of scenarios) {
    // Cancel is honoured between trials: a model call in flight is allowed to finish.
    if (signal?.aborted) return { trials, cancelled: true };
    const { evalId, trial } = splitScenarioId(scenario.id);
    const startedAt = new Date().toISOString();
    let outcome: TrialOutcome;
    try {
      outcome = await options.execute(scenario);
    } catch (error) {
      outcome = {
        passed: false,
        failureCategory: 'model-error',
        transcript: error instanceof Error ? error.message : String(error),
      };
    }
    trials.push({ evalId, trial, startedAt, ...outcome });
    emit({
      type: 'progress',
      done: trials.length,
      total: scenarios.length,
      evalId,
      trial,
      passed: outcome.passed,
    });
  }
  return { trials, cancelled: Boolean(signal?.aborted) && trials.length < scenarios.length };
}
