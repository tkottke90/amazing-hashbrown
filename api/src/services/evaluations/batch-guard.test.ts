import { describe, it } from 'mocha';
import { expect } from 'chai';
import {
  guardDecision,
  initialGuardState,
  nextGuardState,
  type GuardState,
} from './batch-guard.js';

const providerError = { result: 'errored', errorKind: 'provider_error' } as const;
const timeout = { result: 'errored', errorKind: 'timed_out' } as const;
const free = { kind: 'free' } as const;

function feed(trials: Array<Parameters<typeof nextGuardState>[1]>): GuardState {
  return trials.reduce(nextGuardState, initialGuardState);
}

describe('batch guard', () => {
  it('stops after three provider failures in a row, timeouts included [unit]', () => {
    const s = feed([providerError, timeout, providerError]);
    expect(guardDecision(s, free)).to.equal('provider_failures');
  });

  it('does not stop at two in a row [unit]', () => {
    expect(guardDecision(feed([providerError, providerError]), free)).to.equal(null);
  });

  it('resets the run of failures on any success or ordinary failure [unit]', () => {
    expect(
      guardDecision(
        feed([providerError, providerError, { result: 'failed' }, providerError]),
        free,
      ),
    ).to.equal(null);
    expect(
      guardDecision(
        feed([providerError, providerError, { result: 'passed' }, providerError]),
        free,
      ),
    ).to.equal(null);
  });

  it('does not count an errored Trial of unknown kind as a provider failure [unit]', () => {
    const s = feed([
      { result: 'errored', errorKind: 'other' },
      { result: 'errored', errorKind: 'other' },
      { result: 'errored', errorKind: 'other' },
    ]);
    expect(guardDecision(s, free)).to.equal(null);
  });

  it('stops for spend only above twice the top of the estimate [unit]', () => {
    const est = { kind: 'priced', lowUsd: 0, highUsd: 1 } as const;
    expect(guardDecision(feed([{ result: 'passed', costUsd: 2 }]), est)).to.equal(null);
    expect(
      guardDecision(
        feed([
          { result: 'passed', costUsd: 2 },
          { result: 'passed', costUsd: 0.01 },
        ]),
        est,
      ),
    ).to.equal('spend_guard');
  });

  it('never stops for spend when no provider reported usage [unit]', () => {
    const est = { kind: 'priced', lowUsd: 0, highUsd: 1 } as const;
    const s = feed([{ result: 'passed' }, { result: 'passed' }]);
    expect(s.spendUsd).to.equal(undefined);
    expect(guardDecision(s, est)).to.equal(null);
  });

  it('never stops for spend when the estimate is unknown or free [unit]', () => {
    const s = feed([{ result: 'passed', costUsd: 1000 }]);
    expect(guardDecision(s, { kind: 'unknown' })).to.equal(null);
    expect(guardDecision(s, free)).to.equal(null);
  });
});
