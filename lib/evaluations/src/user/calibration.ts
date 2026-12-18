import {
  CALIBRATION_CONTEXT_SHARE,
  CALIBRATION_LARGE_FACTOR,
  CALIBRATION_LARGE_TOKENS,
  CALIBRATION_MAX_MS,
  CALIBRATION_MIN_MS,
  CALIBRATION_NORMAL_FACTOR,
  CALIBRATION_ROUND_MS,
} from './catalog-values.js';

// One measured model: how long each of three calls took, and the limit derived
// from them. Trials use `timeoutMs` for this provider and model.
export interface Calibration {
  provider: string;
  model: string;
  tinyMs: number;
  normalMs: number;
  largeMs: number;
  /** Prompt tokens the large call really carried (the provider's count, else an estimate). */
  largeTokens: number;
  /** True when largeTokens is our own estimate, not the provider's count. */
  largeTokensEstimated: boolean;
  /** The warm-up call, which includes loading the model. Not used for the limit. */
  coldLoadMs: number;
  timeoutMs: number;
  measuredAt: string;
}

export interface CalibrationTimings {
  normalMs: number;
  largeMs: number;
}

// max(normal x 4, large x 1.5), rounded up to 30 s, clamped to 1..30 min.
export function deriveTimeoutMs(t: CalibrationTimings): number {
  const raw = Math.max(
    t.normalMs * CALIBRATION_NORMAL_FACTOR,
    t.largeMs * CALIBRATION_LARGE_FACTOR,
  );
  const rounded = Math.ceil(raw / CALIBRATION_ROUND_MS) * CALIBRATION_ROUND_MS;
  return Math.min(CALIBRATION_MAX_MS, Math.max(CALIBRATION_MIN_MS, rounded));
}

// The large call's prompt size: 40k tokens, or 80% of the context window when
// that is smaller.
export function largeCallTokens(numCtx: number | null | undefined): number {
  if (!numCtx) return CALIBRATION_LARGE_TOKENS;
  return Math.min(CALIBRATION_LARGE_TOKENS, Math.floor(numCtx * CALIBRATION_CONTEXT_SHARE));
}
