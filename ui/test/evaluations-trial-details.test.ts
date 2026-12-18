import { readTrialDetails } from '@/pages/evaluations/trial-details';

describe('readTrialDetails', () => {
  it('reads the response and per-check verdicts from a skill trial', () => {
    const out = readTrialDetails({
      response: 'Here you go',
      checks: [
        { label: 'Says hello', passed: true },
        { label: 'No jargon', passed: false, reason: 'used "monad"' },
      ],
    });
    expect(out.response).toBe('Here you go');
    expect(out.checks).toEqual([
      { text: 'Says hello', passed: true },
      { text: 'No jargon', passed: false, reason: 'used "monad"' },
    ]);
  });

  it("reads the Judge's criteria whether on the trial or under responseJudge", () => {
    const criteria = [{ text: 'Polite', passed: true, reason: 'ok' }];
    expect(readTrialDetails({ criteria }).checks).toHaveLength(1);
    expect(readTrialDetails({ responseJudge: { criteria } }).checks).toHaveLength(1);
  });

  it('reads the reason a try errored', () => {
    const out = readTrialDetails({ error: 'No answer within 5 min (the time limit)' });
    expect(out.error).toBe('No answer within 5 min (the time limit)');
  });

  it('falls back to the raw JSON for a shape it does not know', () => {
    const out = readTrialDetails({ type: 'tool-call', expectedTool: 'x' });
    expect(out.response).toBeNull();
    expect(out.raw).toContain('expectedTool');
  });

  it('never throws on odd input', () => {
    for (const odd of [undefined, null, 'x', 4, [], { checks: 'no' }, { checks: [null, 1, {}] }]) {
      expect(() => readTrialDetails(odd)).not.toThrow();
    }
    expect(readTrialDetails(undefined).raw).toBe('');
  });
});
