import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { CandidateIdentity, JudgeIdentity } from '@tkottke90/evaluations';
import type { AnyProviderConfig } from '../../config/env.js';
import {
  createProviderFromConfig,
  resolveEffectiveSampling,
  resolveProviderConfig,
} from '../provider-factory.js';

// The five sampling values a Candidate identity carries. null means "send
// nothing, let the server decide" (spec 5), so every default the provider or
// model entry would otherwise contribute has to be cleared first.
type Sampling = Pick<
  CandidateIdentity,
  'temperature' | 'topP' | 'topK' | 'repeatPenalty' | 'numCtx'
>;

const SAMPLING_KEYS = ['temperature', 'topP', 'topK', 'repeatPenalty', 'numCtx', 'seed'] as const;

function withoutSampling<T extends object>(entry: T): T {
  const copy = { ...entry } as Record<string, unknown>;
  for (const key of SAMPLING_KEYS) delete copy[key];
  return copy as T;
}

// Pure: the provider config a Run sends. Config-file sampling is stripped from
// the provider and every model entry, then exactly the chosen values are put
// back, so what was sent is what the Setup Key says was sent.
export function samplingOverride(
  base: AnyProviderConfig,
  sampling: Sampling,
  seed: number | undefined,
): AnyProviderConfig {
  const cleaned = withoutSampling(base) as AnyProviderConfig;
  const models = base.models?.map(withoutSampling);
  const chosen: Record<string, number> = {};
  for (const key of ['temperature', 'topP', 'topK', 'repeatPenalty', 'numCtx'] as const) {
    const value = sampling[key];
    if (value !== null && value !== undefined) chosen[key] = value;
  }
  // Anthropic's API has no seed parameter.
  if (seed !== undefined && base.type !== 'anthropic') chosen.seed = seed;
  return { ...cleaned, ...(models ? { models } : {}), ...chosen } as AnyProviderConfig;
}

// The sampling a model uses in normal chat: what the Evaluations UI fills in for
// "use this model's own settings" (spec 5). A Candidate sends exactly these, so
// the Run measures the model as the user actually runs it.
export function ownSamplingFor(config: AnyProviderConfig, modelId: string): Sampling {
  const s = resolveEffectiveSampling(config, modelId);
  return {
    temperature: s.temperature ?? null,
    topP: s.topP ?? null,
    topK: s.topK ?? null,
    repeatPenalty: s.repeatPenalty ?? null,
    numCtx: s.numCtx ?? null,
  };
}

export interface ModelFactory {
  resolveProvider(name: string): AnyProviderConfig;
  create(config: AnyProviderConfig, model: string): BaseChatModel;
}

export const defaultModelFactory: ModelFactory = {
  resolveProvider: resolveProviderConfig,
  create: createProviderFromConfig,
};

// One Trial's Candidate model. The seed varies per Trial (base + trial index)
// so repeated Trials sample rather than repeat.
export function buildCandidateModel(
  identity: CandidateIdentity,
  seed: number,
  factory: ModelFactory = defaultModelFactory,
): BaseChatModel {
  const config = samplingOverride(factory.resolveProvider(identity.provider), identity, seed);
  return factory.create(config, identity.model);
}

// The Judge is always pinned: temperature 0, fixed seed, nothing else sent.
export const JUDGE_SEED = 42;

export function buildJudgeModel(
  identity: JudgeIdentity,
  factory: ModelFactory = defaultModelFactory,
): BaseChatModel {
  const nothing: Sampling = {
    temperature: 0,
    topP: null,
    topK: null,
    repeatPenalty: null,
    numCtx: null,
  };
  const config = samplingOverride(factory.resolveProvider(identity.provider), nothing, JUDGE_SEED);
  return factory.create(config, identity.model);
}
