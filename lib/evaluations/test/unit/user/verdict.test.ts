import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { CAPABILITY_IDS, type CapabilityId } from '../../../src/user/catalog-values.js';
import {
  assessCapability,
  fitScore,
  recommend,
  verdictForPassRate,
  type CapabilityAssessment,
  type CapabilityAssessments,
  type EvaluationTally,
} from '../../../src/user/verdict.js';

const tally = (o: Partial<EvaluationTally> & { evaluationId: string }): EvaluationTally => ({
  passed: 0,
  failed: 0,
  errored: 0,
  unscored: 0,
  ...o,
});

const assessed = (
  verdict: CapabilityAssessment['verdict'],
  passRate: number | null,
): CapabilityAssessment => ({
  verdict,
  passRate,
  errored: 0,
  trials: 10,
});

function all(v: Partial<Record<CapabilityId, CapabilityAssessment>>): CapabilityAssessments {
  return Object.fromEntries(
    CAPABILITY_IDS.map((id) => [id, v[id] ?? assessed('works_well', 1)]),
  ) as CapabilityAssessments;
}

describe('verdictForPassRate', () => {
  it('puts 90% in Works well and 89% in Unreliable [unit]', () => {
    assert.equal(verdictForPassRate(0.9), 'works_well');
    assert.equal(verdictForPassRate(0.89), 'unreliable');
  });

  it('puts 50% in Unreliable and just below in Doesnt work [unit]', () => {
    assert.equal(verdictForPassRate(0.5), 'unreliable');
    assert.equal(verdictForPassRate(0.49), 'doesnt_work');
  });
});

describe('assessCapability', () => {
  it('pools Trials across Evaluations into one Pass Rate [unit]', () => {
    const a = assessCapability({
      expectedEvaluationIds: ['e1', 'e2'],
      tallies: [
        tally({ evaluationId: 'e1', passed: 9, failed: 1 }),
        tally({ evaluationId: 'e2', passed: 5, failed: 5 }),
      ],
    });
    assert.equal(a.passRate, 0.7);
    assert.equal(a.verdict, 'unreliable');
  });

  it('is Not assessed when an expected Evaluation has no Run [unit]', () => {
    const a = assessCapability({
      expectedEvaluationIds: ['e1', 'e2'],
      tallies: [tally({ evaluationId: 'e1', passed: 10 })],
    });
    assert.equal(a.verdict, 'not_assessed');
    assert.equal(a.notAssessedReason, 'missing_run');
  });

  it('is Not assessed when any Trial went unscored [unit]', () => {
    const a = assessCapability({
      expectedEvaluationIds: ['e1'],
      tallies: [tally({ evaluationId: 'e1', passed: 9, unscored: 1 })],
    });
    assert.equal(a.notAssessedReason, 'unscored');
  });

  it('is Not assessed when every Trial errored [unit]', () => {
    const a = assessCapability({
      expectedEvaluationIds: ['e1'],
      tallies: [tally({ evaluationId: 'e1', errored: 5 })],
    });
    assert.equal(a.notAssessedReason, 'no_scored_trials');
  });

  it('is Not assessed above 20% errored but assessed at exactly 20% [unit]', () => {
    const over = assessCapability({
      expectedEvaluationIds: ['e1'],
      tallies: [tally({ evaluationId: 'e1', passed: 7, errored: 3 })],
    });
    assert.equal(over.notAssessedReason, 'too_many_errored');
    const at = assessCapability({
      expectedEvaluationIds: ['e1'],
      tallies: [tally({ evaluationId: 'e1', passed: 8, errored: 2 })],
    });
    assert.equal(at.verdict, 'works_well');
  });

  it('excludes errored Trials from the Pass Rate [unit]', () => {
    const a = assessCapability({
      expectedEvaluationIds: ['e1'],
      tallies: [tally({ evaluationId: 'e1', passed: 9, failed: 0, errored: 1 })],
    });
    assert.equal(a.passRate, 1);
  });
});

describe('fitScore', () => {
  it('is 100 when every Capability passes everything [unit]', () => {
    assert.equal(Math.round(fitScore(all({}))!), 100);
  });

  it('is null when any Capability is Not assessed [unit]', () => {
    assert.equal(fitScore(all({ writes_well: assessed('not_assessed', null) })), null);
  });

  it('weights Capabilities by the given weights [unit]', () => {
    const weights = { calls_tools: 1, chains_tools: 0, follows_instructions: 0, writes_well: 0 };
    const score = fitScore(all({ calls_tools: assessed('unreliable', 0.6) }), weights);
    assert.equal(Math.round(score!), 60);
  });
});

describe('recommend', () => {
  it('is null when any Capability is Not assessed [unit]', () => {
    assert.equal(recommend(all({ chains_tools: assessed('not_assessed', null) })), null);
  });

  it('recommends a Full Agent when every floor is met [unit]', () => {
    assert.equal(recommend(all({})), 'full_agent');
  });

  it('downgrades to Sub-Agent when only the Full Agent floors fail [unit]', () => {
    assert.equal(recommend(all({ chains_tools: assessed('unreliable', 0.6) })), 'sub_agent');
  });

  it('is Not recommended when a Sub-Agent floor fails [unit]', () => {
    assert.equal(recommend(all({ calls_tools: assessed('doesnt_work', 0.1) })), 'not_recommended');
  });

  it('never gives Full Agent to a candidate that fails a Sub-Agent floor [unit]', () => {
    const floors = { fullAgent: {}, subAgent: { calls_tools: 'works_well' as const } };
    assert.equal(
      recommend(all({ calls_tools: assessed('unreliable', 0.6) }), floors),
      'not_recommended',
    );
  });
});
