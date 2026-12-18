import type { Calibration, CalibrationStep } from '@/services/evaluations-types';

export const STEP_LABELS: Record<CalibrationStep, string> = {
  warming_up: 'Loading the model',
  tiny: 'Tiny prompt',
  normal: 'Normal response',
  large: 'Large conversation',
};

// Warm-up is step 0 of the three timed calls.
const TIMED_STEPS: CalibrationStep[] = ['tiny', 'normal', 'large'];

export function stepProgress(step: CalibrationStep): string {
  if (step === 'warming_up') return 'Loading the model (not timed)';
  return `Step ${TIMED_STEPS.indexOf(step) + 1} of 3: ${STEP_LABELS[step].toLowerCase()}`;
}

// "2 s" / "41 s" / "2:10 min": a call's time for a person.
export function formatCallTime(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`;
}

export function formatTokens(tokens: number, estimated: boolean): string {
  const k = tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens);
  return `${estimated ? 'about ' : ''}${k} tokens`;
}

export function describeCalibration(c: Calibration): string {
  return (
    `tiny ${formatCallTime(c.tinyMs)}, normal ${formatCallTime(c.normalMs)}, ` +
    `large (${formatTokens(c.largeTokens, c.largeTokensEstimated)}) ${formatCallTime(c.largeMs)}`
  );
}

// Poll quickly only while something is running.
export const CALIBRATION_POLL_MS = 2000;
