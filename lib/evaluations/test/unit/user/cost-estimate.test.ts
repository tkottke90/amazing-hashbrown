import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import {
  countCalls,
  estimateDuration,
  estimateRole,
  needsConfirmation,
  spendExceeded,
  spendGuardLimit,
  totalCost,
} from '../../../src/user/cost-estimate.js';

const input = { calls: 10, inputTokensPerCall: 1000, outputCeilingPerCall: 1000 };

describe('estimateRole', () => {
  it('is free for a local model with no price [unit]', () => {
    assert.deepEqual(estimateRole({ ...input, pricing: { hosted: false } }).cost, { kind: 'free' });
  });

  it('is unknown for a hosted model with no price [unit]', () => {
    assert.deepEqual(estimateRole({ ...input, pricing: { hosted: true } }).cost, {
      kind: 'unknown',
    });
  });

  it('prices a range from input cost plus a fraction to all of the output ceiling [unit]', () => {
    const cost = estimateRole({
      ...input,
      pricing: { hosted: true, inputPricePerM: 1, outputPricePerM: 10 },
    }).cost;
    assert.equal(cost.kind, 'priced');
    if (cost.kind !== 'priced') return;
    assert.ok(Math.abs(cost.highUsd - (0.01 + 0.1)) < 1e-9);
    assert.ok(cost.lowUsd < cost.highUsd);
    assert.equal(cost.partialPricing, false);
  });

  it('flags partial pricing when only one price is set [unit]', () => {
    const cost = estimateRole({ ...input, pricing: { hosted: true, inputPricePerM: 1 } }).cost;
    assert.equal(cost.kind === 'priced' && cost.partialPricing, true);
  });

  it('keeps the exact call count [unit]', () => {
    assert.equal(estimateRole({ ...input, pricing: { hosted: false } }).calls, 10);
  });
});

describe('countCalls', () => {
  it('multiplies Scenarios by Trials and adds Judge calls only for judged Scenarios [unit]', () => {
    assert.deepEqual(
      countCalls({ scenarios: 7, judgeScoredScenarios: 2, trials: 3, hasJudge: true }),
      {
        candidateCalls: 21,
        judgeCalls: 6,
      },
    );
  });

  it('has no Judge calls without a Judge [unit]', () => {
    assert.equal(
      countCalls({ scenarios: 7, judgeScoredScenarios: 2, trials: 3, hasJudge: false }).judgeCalls,
      0,
    );
  });
});

describe('totalCost and confirmation', () => {
  const priced = (high: number) => ({
    calls: 1,
    cost: { kind: 'priced' as const, lowUsd: 0, highUsd: high, partialPricing: false },
  });

  it('is unknown if any role is unknown [unit]', () => {
    assert.equal(totalCost([priced(1), { calls: 1, cost: { kind: 'unknown' } }]).kind, 'unknown');
  });

  it('is free when every role is free [unit]', () => {
    assert.equal(totalCost([{ calls: 1, cost: { kind: 'free' } }]).kind, 'free');
  });

  it('sums priced roles and ignores free ones [unit]', () => {
    const t = totalCost([priced(1), priced(2), { calls: 1, cost: { kind: 'free' } }]);
    assert.deepEqual(t, { kind: 'priced', lowUsd: 0, highUsd: 3 });
  });

  it('requires confirmation for unknown cost and above the threshold only [unit]', () => {
    assert.equal(needsConfirmation({ kind: 'unknown' }), true);
    assert.equal(needsConfirmation({ kind: 'free' }), false);
    assert.equal(needsConfirmation({ kind: 'priced', lowUsd: 0, highUsd: 1 }), false);
    assert.equal(needsConfirmation({ kind: 'priced', lowUsd: 0, highUsd: 1.01 }), true);
  });
});

describe('spend guard', () => {
  const total = { kind: 'priced' as const, lowUsd: 0, highUsd: 2 };

  it('limits at twice the top of the estimate [unit]', () => {
    assert.equal(spendGuardLimit(total), 4);
  });

  it('has no limit for free or unknown cost [unit]', () => {
    assert.equal(spendGuardLimit({ kind: 'free' }), null);
    assert.equal(spendGuardLimit({ kind: 'unknown' }), null);
  });

  it('trips only above the limit and never without reported usage [unit]', () => {
    assert.equal(spendExceeded(4, total), false);
    assert.equal(spendExceeded(4.01, total), true);
    assert.equal(spendExceeded(undefined, total), false);
  });
});

describe('estimateDuration', () => {
  it('is null with no prior latencies [unit]', () => {
    assert.equal(estimateDuration(10, []), null);
  });

  it('runs from the median to the 90th percentile per call [unit]', () => {
    const d = estimateDuration(10, [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000]);
    assert.deepEqual(d, { lowMs: 60000, highMs: 100000 });
  });
});
