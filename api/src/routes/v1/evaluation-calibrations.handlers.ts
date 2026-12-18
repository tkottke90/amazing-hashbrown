import { z } from 'zod';
import type { Calibration, UserEvaluationsStore } from '@tkottke90/evaluations';
import type { AnyProviderConfig } from '../../config/env.js';
import type {
  CalibrationProgress,
  CalibrationRunner,
  CalibrationStep,
} from '../../services/evaluations/calibration-runner.js';
import { conflict, invalid, notFound, ok, type EvaluationResult } from './evaluations.handlers.js';

export interface CalibrationHandlerDeps {
  store: Pick<UserEvaluationsStore, 'getCalibration' | 'deleteCalibration'>;
  runner: Pick<CalibrationRunner, 'start' | 'stop' | 'running' | 'lastFailure'>;
  providerConfig: (name: string) => AnyProviderConfig | undefined;
}

const StartSchema = z.object({ provider: z.string().min(1), model: z.string().min(1) }).strict();

export interface CalibrationStatus {
  calibration: Calibration | null;
  /** The calibration in flight for this model, or null (another model's does not show). */
  running: CalibrationProgress | null;
  /** Another model is being calibrated; this one must wait. */
  busyWithOther: boolean;
  /** The last attempt on this model that did not finish. */
  failed: { step: CalibrationStep; error: string } | null;
}

// Starts a calibration in the background. It takes minutes, so the answer is
// 202 and the page polls the status.
export function startCalibrationHandler(
  deps: CalibrationHandlerDeps,
  body: unknown,
): EvaluationResult<{ started: true }> {
  const parsed = StartSchema.safeParse(body);
  if (!parsed.success) {
    return invalid(
      'Invalid calibration request',
      parsed.error.flatten().fieldErrors as Record<string, string[]>,
    );
  }
  const { provider, model } = parsed.data;
  if (!deps.providerConfig(provider)) {
    return invalid(`Unknown provider "${provider}"`, { provider: ['Unknown provider'] });
  }
  const started = deps.runner.start(provider, model);
  if (!started.started) {
    return conflict('A calibration is already running', 'calibration_running');
  }
  // The runner records its own failures; nothing may reject unhandled.
  void started.done.catch(() => undefined);
  return ok({ started: true });
}

export function getCalibrationHandler(
  deps: Pick<CalibrationHandlerDeps, 'store' | 'runner'>,
  provider: string | undefined,
  model: string | undefined,
): EvaluationResult<CalibrationStatus> {
  if (!provider || !model) return invalid('provider and model are required');
  const running = deps.runner.running();
  const mine = running?.provider === provider && running.model === model;
  return ok({
    calibration: deps.store.getCalibration(provider, model),
    running: mine ? running : null,
    busyWithOther: running !== null && !mine,
    failed: deps.runner.lastFailure(provider, model),
  });
}

export function stopCalibrationHandler(
  deps: Pick<CalibrationHandlerDeps, 'runner'>,
): EvaluationResult<{ stopped: true }> {
  return deps.runner.stop()
    ? ok({ stopped: true })
    : conflict('No calibration is running', 'calibration_not_running');
}

// Back to the default limit from Settings.
export function deleteCalibrationHandler(
  deps: Pick<CalibrationHandlerDeps, 'store'>,
  provider: string | undefined,
  model: string | undefined,
): EvaluationResult<{ deleted: true }> {
  if (!provider || !model) return invalid('provider and model are required');
  return deps.store.deleteCalibration(provider, model)
    ? ok({ deleted: true })
    : notFound('That model has no calibration');
}
