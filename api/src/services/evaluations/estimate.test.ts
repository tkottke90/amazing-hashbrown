import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { AnyProviderConfig } from '../../config/env.js';
import { buildEstimate, costOf, pricingFor } from './estimate.js';

const free = { hosted: false };
const base = {
  scenarios: 7,
  judgeScoredScenarios: 2,
  trials: 3,
  priorLatenciesMs: [],
  thresholdUsd: 1,
};

describe('pricingFor', () => {
  const cfg = {
    name: 'p',
    type: 'openai',
    baseUrl: 'https://api.example.com',
    models: [{ id: 'm', inputPricePerM: 3, outputPricePerM: 15 }, { id: 'bare' }],
  } as unknown as AnyProviderConfig;

  it('reads the model entry prices and marks a public provider hosted [unit]', () => {
    expect(pricingFor(cfg, 'm')).to.deep.equal({
      hosted: true,
      inputPricePerM: 3,
      outputPricePerM: 15,
    });
  });

  it('leaves prices null for a model with none configured, so cost reads unknown [unit]', () => {
    expect(pricingFor(cfg, 'bare')).to.deep.equal({
      hosted: true,
      inputPricePerM: null,
      outputPricePerM: null,
    });
    expect(pricingFor(cfg, 'unlisted').inputPricePerM).to.equal(null);
  });
});

describe('costOf', () => {
  it('prices reported usage per million tokens [unit]', () => {
    expect(
      costOf(
        { inputTokens: 1_000_000, outputTokens: 500_000 },
        { hosted: true, inputPricePerM: 2, outputPricePerM: 10 },
      ),
    ).to.equal(7);
  });

  it('is undefined with no usage or no price, never zero [unit]', () => {
    expect(costOf(undefined, { hosted: true, inputPricePerM: 2 })).to.equal(undefined);
    expect(costOf({ inputTokens: 5, outputTokens: 5 }, { hosted: true })).to.equal(undefined);
  });
});

describe('buildEstimate', () => {
  it('is free and needs no confirmation for local models [unit]', () => {
    const e = buildEstimate({ ...base, candidatePricing: free, judgePricing: free });
    expect(e.total.kind).to.equal('free');
    expect(e.needsConfirmation).to.equal(false);
    expect(e.totalCalls).to.equal(21 + 6);
  });

  it('is unknown and needs confirmation for a hosted provider with no price [unit]', () => {
    const e = buildEstimate({ ...base, candidatePricing: { hosted: true }, judgePricing: null });
    expect(e.total.kind).to.equal('unknown');
    expect(e.needsConfirmation).to.equal(true);
  });

  it('has no Judge calls and no Judge role without a Judge [unit]', () => {
    const e = buildEstimate({ ...base, candidatePricing: free, judgePricing: null });
    expect(e.judge).to.equal(null);
    expect(e.totalCalls).to.equal(21);
  });

  it('prices a range and asks for confirmation only above the threshold [unit]', () => {
    const pricey = { hosted: true, inputPricePerM: 100, outputPricePerM: 100 };
    expect(
      buildEstimate({ ...base, candidatePricing: pricey, judgePricing: null }).needsConfirmation,
    ).to.equal(true);
    const cheap = { hosted: true, inputPricePerM: 0.01, outputPricePerM: 0.01 };
    expect(
      buildEstimate({ ...base, candidatePricing: cheap, judgePricing: null }).needsConfirmation,
    ).to.equal(false);
  });

  it('gives a duration only when the Candidate has prior latencies [unit]', () => {
    expect(
      buildEstimate({ ...base, candidatePricing: free, judgePricing: null }).duration,
    ).to.equal(null);
    const e = buildEstimate({
      ...base,
      candidatePricing: free,
      judgePricing: null,
      priorLatenciesMs: [1000, 2000, 3000],
    });
    expect(e.duration?.lowMs).to.be.greaterThan(0);
  });
});
