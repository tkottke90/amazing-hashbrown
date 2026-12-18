import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { Calibration } from '@tkottke90/evaluations';
import type { AnyProviderConfig } from '../../config/env.js';
import type { CalibrationProgress } from '../../services/evaluations/calibration-runner.js';
import {
  deleteCalibrationHandler,
  getCalibrationHandler,
  startCalibrationHandler,
  stopCalibrationHandler,
  type CalibrationHandlerDeps,
} from './evaluation-calibrations.handlers.js';

const stored: Calibration = {
  provider: 'lemonade',
  model: 'qwen',
  tinyMs: 1,
  normalMs: 2,
  largeMs: 3,
  largeTokens: 4,
  largeTokensEstimated: false,
  coldLoadMs: 5,
  timeoutMs: 60_000,
  measuredAt: 'x',
};

function deps(over: {
  running?: CalibrationProgress | null;
  canStart?: boolean;
  deleted?: boolean;
  calibration?: Calibration | null;
  stopped?: boolean;
}): { deps: CalibrationHandlerDeps; started: string[] } {
  const started: string[] = [];
  return {
    started,
    deps: {
      store: {
        getCalibration: () => over.calibration ?? null,
        deleteCalibration: () => over.deleted ?? false,
      },
      runner: {
        start: (p, m) => {
          if (over.canStart === false) return { started: false };
          started.push(`${p}/${m}`);
          return {
            started: true,
            done: Promise.resolve({ ok: false, stopped: true, step: 'tiny', error: '' }),
          };
        },
        stop: () => over.stopped ?? true,
        running: () => over.running ?? null,
        lastFailure: () => null,
      },
      providerConfig: (name) => (name === 'lemonade' ? ({} as AnyProviderConfig) : undefined),
    },
  };
}

describe('calibration handlers', () => {
  it('starts a calibration for a known provider [unit]', () => {
    const d = deps({});
    expect(startCalibrationHandler(d.deps, { provider: 'lemonade', model: 'qwen' })).to.deep.equal({
      ok: true,
      data: { started: true },
    });
    expect(d.started).to.deep.equal(['lemonade/qwen']);
  });

  it('rejects an unknown provider and a malformed body before calling any model [unit]', () => {
    const d = deps({});
    expect(startCalibrationHandler(d.deps, { provider: 'nope', model: 'm' })).to.deep.include({
      ok: false,
      status: 400,
    });
    expect(startCalibrationHandler(d.deps, { provider: 'lemonade' })).to.deep.include({
      ok: false,
      status: 400,
    });
    expect(d.started).to.have.length(0);
  });

  it('answers 409 when a calibration is already running [unit]', () => {
    const d = deps({ canStart: false });
    expect(
      startCalibrationHandler(d.deps, { provider: 'lemonade', model: 'qwen' }),
    ).to.deep.include({
      status: 409,
      code: 'calibration_running',
    });
  });

  it('reports the stored result and whether this model is the one running [unit]', () => {
    const progress: CalibrationProgress = {
      provider: 'lemonade',
      model: 'qwen',
      step: 'normal',
      stepStartedAt: 'now',
    };
    const mine = getCalibrationHandler(
      deps({ running: progress, calibration: stored }).deps,
      'lemonade',
      'qwen',
    );
    expect(mine.ok && mine.data.running?.step).to.equal('normal');
    expect(mine.ok && mine.data.calibration?.timeoutMs).to.equal(60_000);

    const other = getCalibrationHandler(deps({ running: progress }).deps, 'lemonade', 'other');
    expect(other.ok && other.data.running, 'another model is not shown as running here').to.equal(
      null,
    );
    expect(other.ok && other.data.busyWithOther).to.equal(true);
  });

  it('needs provider and model to look one up [unit]', () => {
    expect(getCalibrationHandler(deps({}).deps, undefined, 'm')).to.deep.include({ status: 400 });
  });

  it('stops a running calibration and 409s when none is running [unit]', () => {
    expect(stopCalibrationHandler(deps({}).deps)).to.deep.equal({
      ok: true,
      data: { stopped: true },
    });
    expect(stopCalibrationHandler(deps({ stopped: false }).deps)).to.deep.include({
      status: 409,
      code: 'calibration_not_running',
    });
  });

  it('deletes a stored calibration and 404s when there is none [unit]', () => {
    expect(
      deleteCalibrationHandler(deps({ deleted: true }).deps, 'lemonade', 'qwen'),
    ).to.deep.equal({
      ok: true,
      data: { deleted: true },
    });
    expect(deleteCalibrationHandler(deps({}).deps, 'lemonade', 'qwen')).to.deep.include({
      status: 404,
    });
  });
});
