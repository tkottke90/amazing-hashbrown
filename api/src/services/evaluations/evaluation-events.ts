import type {
  BatchStopReason,
  RunStatus,
  TrialErrorKind,
  TrialResult,
} from '@tkottke90/evaluations';

// Progress events a Batch emits. Always persisted first, then emitted, so a
// client that reconnects can rebuild state from the store alone (spec 6).
export type EvaluationEvent =
  | {
      type: 'run_started';
      batchId: string;
      runId: string;
      evaluationId: string;
      position: number;
      total: number;
      /** ISO time this Run began work. */
      startedAt: string;
    }
  | { type: 'batch_started'; batchId: string; startedAt: string }
  | {
      type: 'trial_finished';
      batchId: string;
      runId: string;
      scenarioId: string;
      trialNumber: number;
      result: TrialResult;
      errorKind?: TrialErrorKind;
    }
  | {
      type: 'trial_started';
      batchId: string;
      runId: string;
      scenarioId: string;
      trialNumber: number;
      /** ISO time the call began; the UI counts elapsed time from it. */
      startedAt: string;
      /** The call is cancelled this long after it starts. */
      timeoutMs: number;
    }
  | { type: 'warming_up'; batchId: string; model: string }
  | { type: 'waiting'; batchId: string; runId: string; waiting: boolean }
  | { type: 'run_finished'; batchId: string; runId: string; status: RunStatus; endedAt: string }
  | {
      type: 'batch_finished';
      batchId: string;
      stopReason: BatchStopReason | null;
      endedAt: string;
    };

export type EvaluationListener = (event: EvaluationEvent) => void;

export class EvaluationEvents {
  private readonly listeners = new Map<string, Set<EvaluationListener>>();

  subscribe(batchId: string, listener: EvaluationListener): () => void {
    const set = this.listeners.get(batchId) ?? new Set<EvaluationListener>();
    set.add(listener);
    this.listeners.set(batchId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(batchId);
    };
  }

  // A listener that throws (a closed SSE socket, say) must not stop the Batch
  // or the other listeners.
  emit(event: EvaluationEvent): void {
    for (const listener of [...(this.listeners.get(event.batchId) ?? [])]) {
      try {
        listener(event);
      } catch {
        /* a dead listener never affects the Batch */
      }
    }
  }
}
