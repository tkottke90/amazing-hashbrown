import {
  applyBatchMessage,
  batchProgress,
  emptyBatchView,
  formatElapsed,
  formatLimit,
  formatSpan,
  runTimeLabel,
  runProgress,
} from '@/pages/evaluations/batch-state';
import { batch } from './fixtures/evaluations';

const withSnapshot = () => applyBatchMessage(emptyBatchView, { type: 'snapshot', ...batch() });

describe('applyBatchMessage', () => {
  it('replaces everything with a snapshot, so a reconnect needs no replay', () => {
    const stale = applyBatchMessage(withSnapshot(), {
      type: 'trial_finished',
      batchId: 'b1',
      runId: 'r1',
      scenarioId: 's',
      trialNumber: 1,
      result: 'passed',
    });
    const fresh = applyBatchMessage(stale, { type: 'snapshot', ...batch() });
    expect(fresh.batch?.runs[0]?.trials.passed).toBe(0);
  });

  it('ignores events that arrive before any snapshot', () => {
    const out = applyBatchMessage(emptyBatchView, {
      type: 'run_started',
      batchId: 'b1',
      runId: 'r1',
      evaluationId: 'ev-a',
      position: 0,
      total: 2,
    });
    expect(out).toBe(emptyBatchView);
  });

  it('marks a Run running when it starts', () => {
    const out = applyBatchMessage(withSnapshot(), {
      type: 'run_started',
      batchId: 'b1',
      runId: 'r1',
      evaluationId: 'ev-a',
      position: 0,
      total: 2,
    });
    expect(out.batch?.runs.map((r) => r.status)).toEqual(['running', 'queued']);
  });

  it('counts each finished Trial under its result, only on its own Run', () => {
    let view = withSnapshot();
    for (const result of ['passed', 'passed', 'errored'] as const) {
      view = applyBatchMessage(view, {
        type: 'trial_finished',
        batchId: 'b1',
        runId: 'r1',
        scenarioId: 's',
        trialNumber: 1,
        result,
      });
    }
    expect(view.batch?.runs[0]?.trials).toEqual({ passed: 2, failed: 0, errored: 1, unscored: 0 });
    expect(view.batch?.runs[1]?.trials.passed).toBe(0);
  });

  it('ignores a Trial for a Run it does not know', () => {
    const view = withSnapshot();
    const out = applyBatchMessage(view, {
      type: 'trial_finished',
      batchId: 'b1',
      runId: 'ghost',
      scenarioId: 's',
      trialNumber: 1,
      result: 'passed',
    });
    expect(out.batch?.runs.map((r) => r.trials.passed)).toEqual([0, 0]);
  });

  it('tracks waiting for capacity, and clears it when the Run finishes', () => {
    let view = applyBatchMessage(withSnapshot(), {
      type: 'waiting',
      batchId: 'b1',
      runId: 'r1',
      waiting: true,
    });
    expect(view.waiting).toEqual({ r1: true });
    view = applyBatchMessage(view, {
      type: 'run_finished',
      batchId: 'b1',
      runId: 'r1',
      status: 'complete',
    });
    expect(view.waiting.r1).toBe(false);
    expect(view.batch?.runs[0]?.status).toBe('complete');
  });

  it('finishes the Batch with its stop reason', () => {
    const out = applyBatchMessage(withSnapshot(), {
      type: 'batch_finished',
      batchId: 'b1',
      stopReason: 'user',
    });
    expect(out.batch).toMatchObject({ finished: true, stopReason: 'user' });
  });
});

describe('batchProgress', () => {
  it('counts Runs that are no longer queued or running', () => {
    const b = batch();
    b.runs[0]!.status = 'complete';
    expect(batchProgress(b)).toEqual({ done: 1, total: 2 });
  });
});

describe('live progress messages', () => {
  it('records the call in flight on trial_started and clears it on trial_finished', () => {
    const started = applyBatchMessage(withSnapshot(), {
      type: 'trial_started',
      batchId: 'b1',
      runId: 'r1',
      scenarioId: 'tc-001',
      trialNumber: 1,
      startedAt: '2026-12-17T10:00:00Z',
      timeoutMs: 300000,
    });
    expect(started.batch?.current).toMatchObject({
      evaluationName: 'Calls tools (core)',
      scenarioId: 'tc-001',
      timeoutMs: 300000,
    });
    const finished = applyBatchMessage(started, {
      type: 'trial_finished',
      batchId: 'b1',
      runId: 'r1',
      scenarioId: 'tc-001',
      trialNumber: 1,
      result: 'passed',
    });
    expect(finished.batch?.current).toBeNull();
  });

  it('shows the warming-up model until the first call starts', () => {
    const warming = applyBatchMessage(withSnapshot(), {
      type: 'warming_up',
      batchId: 'b1',
      model: 'qwen',
    });
    expect(warming.batch?.warming).toBe('qwen');
    const started = applyBatchMessage(warming, {
      type: 'trial_started',
      batchId: 'b1',
      runId: 'r1',
      scenarioId: 's',
      trialNumber: 1,
      startedAt: '2026-12-17T10:00:00Z',
      timeoutMs: 1000,
    });
    expect(started.batch?.warming).toBeNull();
  });
});

describe('runProgress, formatLimit and formatElapsed', () => {
  it('reports finished tries as a share of the plan, or null when the plan is unknown', () => {
    const run = batch().runs[0]!;
    expect(runProgress({ ...run, trials: { passed: 1, failed: 0, errored: 1, unscored: 0 } })).toBe(
      0.5,
    );
    expect(runProgress({ ...run, plannedTrials: null })).toBeNull();
  });

  it('formats limits and elapsed time for people', () => {
    expect(formatLimit(300000)).toBe('5 min');
    expect(formatLimit(90000)).toBe('90 s');
    expect(formatElapsed('2026-12-17T10:00:00Z', Date.parse('2026-12-17T10:01:05Z'))).toBe('1:05');
  });
});

describe('formatSpan and runTimeLabel', () => {
  it('formats spans for a person, dropping seconds once they are noise', () => {
    expect(formatSpan(35_000)).toBe('35 s');
    expect(formatSpan(252_000)).toBe('4 min 12 s');
    expect(formatSpan(42 * 60_000 + 30_000)).toBe('42 min');
    expect(formatSpan(3_720_000)).toBe('1 h 02 min');
  });

  it('qualifies a report time that is only approximately or minimally known', () => {
    const base = { durationMs: 600_000, durationApproximate: false, durationIncomplete: false };
    expect(runTimeLabel(base)).toBe('10 min of run time');
    expect(runTimeLabel({ ...base, durationApproximate: true })).toBe('About 10 min of run time');
    expect(runTimeLabel({ ...base, durationIncomplete: true })).toBe('At least 10 min of run time');
    expect(runTimeLabel({ ...base, durationMs: null })).toBeNull();
  });
});
