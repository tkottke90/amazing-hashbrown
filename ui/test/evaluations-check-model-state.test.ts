import {
  buildBatchRequest,
  clampTrials,
  samplingFor,
  sameModel,
  type CheckInput,
} from '@/pages/evaluations/check-model-state';

const base: CheckInput = {
  provider: 'local',
  model: 'qwen3',
  judge: 'default',
  trials: 3,
  preset: 'own',
  ownSampling: { temperature: 0.6, topP: 0.9, topK: 40, repeatPenalty: null, numCtx: 8192 },
  custom: {},
};

describe('buildBatchRequest', () => {
  it("sends the model's own settings when that preset is chosen", () => {
    expect(buildBatchRequest(base).candidate).toEqual({
      provider: 'local',
      model: 'qwen3',
      temperature: 0.6,
      topP: 0.9,
      topK: 40,
      repeatPenalty: null,
      numCtx: 8192,
    });
  });

  it('sends temperature 0 and nothing else for the Reproducible preset', () => {
    expect(samplingFor({ ...base, preset: 'reproducible' })).toEqual({
      temperature: 0,
      topP: null,
      topK: null,
      repeatPenalty: null,
      numCtx: null,
    });
  });

  it('sends only the custom values, leaving the rest unset', () => {
    expect(samplingFor({ ...base, preset: 'custom', custom: { topK: 10 } })).toEqual({
      temperature: null,
      topP: null,
      topK: 10,
      repeatPenalty: null,
      numCtx: null,
    });
  });

  it('sends nothing when the model has no known settings', () => {
    expect(samplingFor({ ...base, ownSampling: undefined }).temperature).toBeNull();
  });

  it('omits the Judge for the server default, but sends an explicit null for no Judge', () => {
    expect('judge' in buildBatchRequest(base)).toBe(false);
    expect(buildBatchRequest({ ...base, judge: null }).judge).toBeNull();
    expect(buildBatchRequest({ ...base, judge: { provider: 'c', model: 'j' } }).judge).toEqual({
      provider: 'c',
      model: 'j',
    });
  });

  it('adds confirmed only when asked', () => {
    expect(buildBatchRequest(base).confirmed).toBeUndefined();
    expect(buildBatchRequest(base, true).confirmed).toBe(true);
  });

  it('always asks for the built-in scope', () => {
    expect(buildBatchRequest(base).scope).toEqual({ kind: 'builtin' });
  });
});

describe('clampTrials', () => {
  it('keeps tries between 1 and 10 and falls back to 3 for nonsense', () => {
    expect(clampTrials(0)).toBe(1);
    expect(clampTrials(99)).toBe(10);
    expect(clampTrials(4.4)).toBe(4);
    expect(clampTrials(Number.NaN)).toBe(3);
  });
});

describe('sameModel', () => {
  it('matches provider and model, and never null', () => {
    expect(sameModel({ provider: 'a', model: 'm' }, { provider: 'a', model: 'm' })).toBe(true);
    expect(sameModel({ provider: 'a', model: 'm' }, { provider: 'b', model: 'm' })).toBe(false);
    expect(sameModel(null, null)).toBe(false);
  });
});
