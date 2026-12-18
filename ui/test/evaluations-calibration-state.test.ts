import {
  describeCalibration,
  formatCallTime,
  formatTokens,
  stepProgress,
} from '@/pages/evaluations/calibration-state';

describe('calibration state helpers', () => {
  it('numbers the three timed steps and calls warm-up untimed', () => {
    expect(stepProgress('warming_up')).toBe('Loading the model (not timed)');
    expect(stepProgress('tiny')).toBe('Step 1 of 3: tiny prompt');
    expect(stepProgress('large')).toBe('Step 3 of 3: large conversation');
  });

  it('formats call times for a person', () => {
    expect(formatCallTime(2000)).toBe('2 s');
    expect(formatCallTime(130_000)).toBe('2:10 min');
  });

  it('marks an estimated token count so it is not mistaken for the real one', () => {
    expect(formatTokens(31_000, false)).toBe('31k tokens');
    expect(formatTokens(31_000, true)).toBe('about 31k tokens');
    expect(formatTokens(800, false)).toBe('800 tokens');
  });

  it('summarises the three timings', () => {
    expect(
      describeCalibration({
        provider: 'p',
        model: 'm',
        tinyMs: 2000,
        normalMs: 41_000,
        largeMs: 130_000,
        largeTokens: 31_000,
        largeTokensEstimated: false,
        coldLoadMs: 1,
        timeoutMs: 1,
        measuredAt: 'x',
      }),
    ).toBe('tiny 2 s, normal 41 s, large (31k tokens) 2:10 min');
  });
});
