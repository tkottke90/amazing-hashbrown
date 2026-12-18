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
    case 'batch_started':
      return { ...view, batch: { ...batch, runningAt: message.startedAt } };
    case 'run_started':
      return {
        ...view,
        batch: {
          ...updateRun(batch, message.runId, (r) => ({
            ...r,
            status: 'running',
            runningAt: message.startedAt,
          })),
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
          ...updateRun(batch, message.runId, (r) => ({
            ...r,
            status: message.status,
            durationMs: spanBetween(r.runningAt, message.endedAt),
          })),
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
          durationMs: spanBetween(batch.runningAt, message.endedAt),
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

// Milliseconds between two ISO times; null when the start is unknown.
export function spanBetween(from: string | null, to: string): number | null {
  if (!from) return null;
  return Math.max(0, Date.parse(to) - Date.parse(from));
}

// "35 s", "4 min 12 s", "1 h 02 min": a span for a person. Seconds are dropped
// past ten minutes, where they are noise.
export function formatSpan(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  if (m >= 10) return `${m} min`;
  if (m > 0) return `${m} min ${s} s`;
  return `${s} s`;
}

export interface WorkTimeInput {
  status: string;
  runningAt: string | null;
  durationMs: number | null;
  durationApproximate: boolean;
}

// What to say about how long a Batch or Run has taken: ticking while it works,
// the final time once it has ended, nothing when the time is unknowable.
export function workTimeText(item: WorkTimeInput, nowMs: number): string | null {
  if (item.status === 'queued') return null;
  if (item.durationMs !== null) {
    const span = formatSpan(item.durationMs);
    const label = item.status === 'stopped' ? `Ran for ${span}` : `Took ${span}`;
    return item.durationApproximate ? `${label} (about)` : label;
  }
  if (item.status === 'interrupted' || !item.runningAt) return null;
  return `Running for ${formatSpan(nowMs - Date.parse(item.runningAt))}`;
}

// "42 min of run time": a Report's total work time, as a minimum or an
// approximation when some of it is not known exactly.
export function runTimeLabel(report: {
  durationMs: number | null;
  durationApproximate: boolean;
  durationIncomplete: boolean;
}): string | null {
  if (report.durationMs === null) return null;
  const prefix = report.durationIncomplete
    ? 'At least '
    : report.durationApproximate
      ? 'About '
      : '';
  const span = formatSpan(report.durationMs);
  return `${prefix}${prefix ? span.charAt(0).toLowerCase() + span.slice(1) : span} of run time`;
}
