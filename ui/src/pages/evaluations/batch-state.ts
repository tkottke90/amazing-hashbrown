import type { BatchSnapshot, BatchStreamMessage, RunProgress } from '@/services/evaluations-types';

// What the Batch page shows, rebuilt from the progress stream. The stream's
// first message is always a full snapshot, so a reconnect needs no replay.
export interface BatchView {
  batch: BatchSnapshot | null;
  /** Runs waiting for provider capacity right now. */
  waiting: Record<string, boolean>;
}

export const emptyBatchView: BatchView = { batch: null, waiting: {} };

function updateRun(
  batch: BatchSnapshot,
  runId: string,
  change: (run: RunProgress) => RunProgress,
): BatchSnapshot {
  return { ...batch, runs: batch.runs.map((r) => (r.runId === runId ? change(r) : r)) };
}

export function applyBatchMessage(view: BatchView, message: BatchStreamMessage): BatchView {
  if (message.type === 'snapshot') {
    const { type: _type, ...snapshot } = message;
    void _type;
    return { batch: snapshot, waiting: {} };
  }
  // Events before the first snapshot cannot be placed anywhere.
  if (!view.batch) return view;
  const batch = view.batch;

  switch (message.type) {
    case 'warming_up':
      return { ...view, batch: { ...batch, warming: message.model } };
    case 'run_started':
      return {
        ...view,
        batch: {
          ...updateRun(batch, message.runId, (r) => ({ ...r, status: 'running' })),
          warming: null,
        },
      };
    case 'trial_started': {
      const run = batch.runs.find((r) => r.runId === message.runId);
      return {
        ...view,
        batch: {
          ...batch,
          warming: null,
          current: {
            runId: message.runId,
            evaluationName: run?.evaluationName ?? message.runId,
            scenarioId: message.scenarioId,
            trialNumber: message.trialNumber,
            startedAt: message.startedAt,
            timeoutMs: message.timeoutMs,
          },
        },
      };
    }
    case 'trial_finished':
      return {
        ...view,
        batch: {
          ...updateRun(batch, message.runId, (r) => ({
            ...r,
            trials: { ...r.trials, [message.result]: r.trials[message.result] + 1 },
          })),
          current: null,
        },
      };
    case 'waiting':
      return { ...view, waiting: { ...view.waiting, [message.runId]: message.waiting } };
    case 'run_finished':
      return {
        batch: {
          ...updateRun(batch, message.runId, (r) => ({ ...r, status: message.status })),
          current: null,
        },
        waiting: { ...view.waiting, [message.runId]: false },
      };
    case 'batch_finished':
      return {
        waiting: {},
        batch: {
          ...batch,
          finished: true,
          stopReason: message.stopReason,
          current: null,
          warming: null,
        },
      };
  }
}

export function batchProgress(batch: BatchSnapshot): { done: number; total: number } {
  const done = batch.runs.filter((r) => !['queued', 'running'].includes(r.status)).length;
  return { done, total: batch.runs.length };
}

// Share of a Run's planned Trials that have finished, 0..1; null when the plan
// is unknown (a Batch that already ended).
export function runProgress(run: RunProgress): number | null {
  if (!run.plannedTrials) return null;
  const t = run.trials;
  return Math.min(1, (t.passed + t.failed + t.errored + t.unscored) / run.plannedTrials);
}

// "5 min" / "90 s": how long a call may take before it is cancelled.
export function formatLimit(ms: number): string {
  return ms % 60000 === 0 ? `${ms / 60000} min` : `${Math.round(ms / 1000)} s`;
}

// "2:05": time elapsed since an ISO timestamp.
export function formatElapsed(startedAt: string, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - new Date(startedAt).getTime()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
