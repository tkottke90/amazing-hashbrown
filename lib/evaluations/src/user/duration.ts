import type { RunStatus } from './report.js';

export interface DurationInput {
  /** When work actually began, after any wait in the queue. Null on rows from before it was recorded. */
  runningAt?: string | null;
  /** When the row was queued. The fallback start for rows with no runningAt. */
  startedAt: string;
  endedAt: string | null;
  status: RunStatus | 'complete' | 'stopped' | 'interrupted';
  /** Trials stored. A row with no runningAt and none never started (stopped while queued). */
  trialCount?: number;
}

export interface Duration {
  /** Null while unfinished, and for an interrupted row (its end is the restart, not the work). */
  ms: number | null;
  /** True when it fell back to the queued time, so it may include time spent waiting. */
  approximate: boolean;
}

// How long one Batch or Run worked. Queue wait is excluded whenever runningAt is known.
export function runDuration(input: DurationInput): Duration {
  if (input.endedAt === null || input.status === 'interrupted' || input.status === 'queued') {
    return { ms: null, approximate: false };
  }
  if (!input.runningAt && input.trialCount === 0) return { ms: null, approximate: false };
  const start = input.runningAt ?? input.startedAt;
  const ms = Date.parse(input.endedAt) - Date.parse(start);
  if (Number.isNaN(ms)) return { ms: null, approximate: false };
  return { ms: Math.max(0, ms), approximate: !input.runningAt };
}
