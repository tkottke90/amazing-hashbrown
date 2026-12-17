import { applyBatchMessage, batchProgress, emptyBatchView } from '@/pages/evaluations/batch-state';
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
