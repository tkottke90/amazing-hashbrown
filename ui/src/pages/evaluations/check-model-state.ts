import type {
  BatchRequest,
  BatchScope,
  JudgeIdentity,
  ModelSampling,
} from '@/services/evaluations-types';

// Spec 5: the Candidate sends exactly the sampling chosen here. "Own" is what the
// model runs with in chat, "Reproducible" is temperature 0 with the rest unset.
export type SamplingPreset = 'own' | 'reproducible' | 'custom';

export const NO_SAMPLING: ModelSampling = {
  temperature: null,
  topP: null,
  topK: null,
  repeatPenalty: null,
  numCtx: null,
};

export interface CheckInput {
  provider: string;
  model: string;
  /** 'default' leaves the Judge to the server; null means no Judge. */
  judge: JudgeIdentity | null | 'default';
  trials: number;
  preset: SamplingPreset;
  /** The model's own settings from Providers. */
  ownSampling: ModelSampling | undefined;
  custom: Partial<ModelSampling>;
  /** Defaults to every Built-In Evaluation. */
  scope?: BatchScope;
}

export const DEFAULT_TRIALS = 3;
export const MIN_TRIALS = 1;
export const MAX_TRIALS = 10;

export function clampTrials(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TRIALS;
  return Math.min(MAX_TRIALS, Math.max(MIN_TRIALS, Math.round(value)));
}

export function samplingFor(input: CheckInput): ModelSampling {
  switch (input.preset) {
    case 'own':
      return input.ownSampling ?? NO_SAMPLING;
    case 'reproducible':
      return { ...NO_SAMPLING, temperature: 0 };
    case 'custom':
      return { ...NO_SAMPLING, ...input.custom };
  }
}

export function buildBatchRequest(input: CheckInput, confirmed = false): BatchRequest {
  return {
    scope: input.scope ?? { kind: 'builtin' },
    candidate: { provider: input.provider, model: input.model, ...samplingFor(input) },
    ...(input.judge === 'default' ? {} : { judge: input.judge }),
    trials: clampTrials(input.trials),
    ...(confirmed ? { confirmed: true } : {}),
  };
}

export function sameModel(
  a: { provider: string; model: string } | null,
  b: { provider: string; model: string } | null,
): boolean {
  return a !== null && b !== null && a.provider === b.provider && a.model === b.model;
}
