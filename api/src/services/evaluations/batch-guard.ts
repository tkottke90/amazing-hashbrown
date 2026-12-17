import {
  spendExceeded,
  type BatchStopReason,
  type TotalCost,
  type TrialRecord,
} from '@tkottke90/evaluations';

// Spec 6a: three provider failures in a row stop the Batch.
export const MAX_CONSECUTIVE_PROVIDER_FAILURES = 3;

export interface GuardState {
  consecutiveProviderFailures: number;
  /** Sum of the costs providers reported. undefined until one is reported. */
  spendUsd: number | undefined;
}

export const initialGuardState: GuardState = {
  consecutiveProviderFailures: 0,
  spendUsd: undefined,
};

type GuardInput = Pick<TrialRecord, 'result' | 'errorKind' | 'costUsd'>;

// A timeout or a provider error is a provider failure; a Scenario that merely
// failed its Checks is not, and any non-failure resets the run of failures.
export function nextGuardState(state: GuardState, trial: GuardInput): GuardState {
  const failed =
    trial.result === 'errored' &&
    (trial.errorKind === 'timed_out' || trial.errorKind === 'provider_error');
  return {
    consecutiveProviderFailures: failed ? state.consecutiveProviderFailures + 1 : 0,
    spendUsd: trial.costUsd === undefined ? state.spendUsd : (state.spendUsd ?? 0) + trial.costUsd,
  };
}

// null means keep going. A provider that reports no usage never trips the
// spend guard: a Run is never blocked for lack of numbers (spec 7).
export function guardDecision(state: GuardState, estimate: TotalCost): BatchStopReason | null {
  if (state.consecutiveProviderFailures >= MAX_CONSECUTIVE_PROVIDER_FAILURES) {
    return 'provider_failures';
  }
  if (spendExceeded(state.spendUsd, estimate)) return 'spend_guard';
  return null;
}
