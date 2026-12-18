import type { TokenUsage, TrialErrorKind, TrialResult } from '@tkottke90/evaluations';

// What one attempt at a Scenario produced. passed null means it could not be
// scored (a Statement with no Judge).
export interface TrialExecution {
  passed: boolean | null;
  usage?: TokenUsage;
  details?: unknown;
}

export interface TrialOutcome {
  result: TrialResult;
  errorKind?: TrialErrorKind;
  latencyMs: number;
  usage?: TokenUsage;
  details?: unknown;
  /** The Batch was stopped while this Trial ran; nothing should be stored. */
  aborted?: boolean;
  errorMessage?: string;
}

export interface RunTrialInput {
  execute: (signal: AbortSignal) => Promise<TrialExecution>;
  timeoutMs: number;
  /** Fires when the user stops the Batch. */
  signal: AbortSignal;
  /** Attempts before a Trial errors (spec 6a: one retry). */
  attempts?: number;
  now?: () => number;
  /** Where the limit came from, so the timeout message can say how to change it. */
  limitSource?: 'calibrated' | 'settings';
}

function formatLimit(ms: number): string {
  return ms % 60000 === 0 ? `${ms / 60000} min` : `${Math.round(ms / 1000)} s`;
}

class TimedOut extends Error {}

// The Scenario itself cannot run (e.g. a skill case points at a missing or
// binary file). That is not the provider's fault, so it is not retried and
// does not count toward the consecutive-provider-failure stop.
export class ScenarioInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScenarioInvalid';
  }
}

// AbortSignal.any is not in this project's Node typings, so combine by hand.
function combineSignals(...signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const s of signals) {
    if (s.aborted) {
      controller.abort(s.reason);
      break;
    }
    s.addEventListener('abort', () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}

function abortable<T>(work: Promise<T>, signal: AbortSignal, reason: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(reason());
    const onAbort = (): void => reject(reason());
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

// One Trial: the attempt gets timeoutMs, a timeout or a thrown error is
// retried once, and a second failure is recorded as errored rather than
// failed (a Trial that errored says nothing about the model's quality).
export async function runTrial(input: RunTrialInput): Promise<TrialOutcome> {
  const now = input.now ?? Date.now;
  const attempts = input.attempts ?? 2;
  let last: TrialOutcome | undefined;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (input.signal.aborted) return { result: 'errored', latencyMs: 0, aborted: true };
    const started = now();
    const combined = combineSignals(input.signal, AbortSignal.timeout(input.timeoutMs));
    try {
      const done = await abortable(input.execute(combined), combined, () =>
        input.signal.aborted ? new Error('stopped') : new TimedOut(),
      );
      return {
        result: done.passed === null ? 'unscored' : done.passed ? 'passed' : 'failed',
        latencyMs: now() - started,
        ...(done.usage ? { usage: done.usage } : {}),
        ...(done.details !== undefined ? { details: done.details } : {}),
      };
    } catch (err) {
      if (input.signal.aborted) {
        return { result: 'errored', latencyMs: now() - started, aborted: true };
      }
      if (err instanceof ScenarioInvalid) {
        return {
          result: 'errored',
          errorKind: 'other',
          latencyMs: now() - started,
          errorMessage: err.message,
        };
      }
      last = {
        result: 'errored',
        errorKind: err instanceof TimedOut ? 'timed_out' : 'provider_error',
        latencyMs: now() - started,
        errorMessage:
          err instanceof TimedOut
            ? `No answer within ${formatLimit(input.timeoutMs)} ${
                input.limitSource === 'calibrated'
                  ? "(this model's calibrated limit; calibrate again on the Evaluations page)"
                  : '(the time limit, set in Settings > Evaluations; or calibrate this model on the Evaluations page)'
              }`
            : String(err),
      };
    }
  }
  return last ?? { result: 'errored', errorKind: 'other', latencyMs: 0 };
}
