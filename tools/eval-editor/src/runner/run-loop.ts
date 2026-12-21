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
  /**
   * How many times to try again when a trial errors (a dropped request, a timeout, a thrown
   * exception). An error says nothing about the model, so it should not decide a verdict. A
   * trial that fails the check is never retried. Default 2.
   */
  retries?: number;
}

const ERROR_CATEGORY = 'model-error';

const isError = (outcome: TrialOutcome): boolean =>
  !outcome.passed && outcome.failureCategory === ERROR_CATEGORY;

async function attempt(
  execute: RunTrialsOptions['execute'],
  scenario: AdaptedScenario,
): Promise<TrialOutcome> {
  try {
    return await execute(scenario);
  } catch (error) {
    return {
      passed: false,
      failureCategory: ERROR_CATEGORY,
      transcript: error instanceof Error ? error.message : String(error),
    };
  }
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
    let outcome = await attempt(options.execute, scenario);
    for (let retry = 0; retry < (options.retries ?? 2) && isError(outcome); retry++) {
      if (signal?.aborted) break;
      outcome = await attempt(options.execute, scenario);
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
