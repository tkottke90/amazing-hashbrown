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
    case 'run_started':
      return {
        ...view,
        batch: updateRun(batch, message.runId, (r) => ({ ...r, status: 'running' })),
      };
    case 'trial_finished':
      return {
        ...view,
        batch: updateRun(batch, message.runId, (r) => ({
          ...r,
          trials: { ...r.trials, [message.result]: r.trials[message.result] + 1 },
        })),
      };
    case 'waiting':
      return { ...view, waiting: { ...view.waiting, [message.runId]: message.waiting } };
    case 'run_finished':
      return {
        batch: updateRun(batch, message.runId, (r) => ({ ...r, status: message.status })),
        waiting: { ...view.waiting, [message.runId]: false },
      };
    case 'batch_finished':
      return {
        waiting: {},
        batch: { ...batch, finished: true, stopReason: message.stopReason },
      };
  }
}

export function batchProgress(batch: BatchSnapshot): { done: number; total: number } {
  const done = batch.runs.filter((r) => !['queued', 'running'].includes(r.status)).length;
  return { done, total: batch.runs.length };
}
