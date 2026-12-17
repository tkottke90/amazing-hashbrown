import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { JUDGE_CHECK_CASES, scoreJudgeCheck } from '../../../src/user/judge-check.js';

const correct = JUDGE_CHECK_CASES.map((c) => ({ caseId: c.id, passed: c.expected }));

describe('JUDGE_CHECK_CASES', () => {
  it('has six cases, three that must pass and three that must fail [unit]', () => {
    assert.equal(JUDGE_CHECK_CASES.length, 6);
    assert.equal(JUDGE_CHECK_CASES.filter((c) => c.expected).length, 3);
  });

  it('gives a Judge that always says pass only half the answers [unit]', () => {
    const r = scoreJudgeCheck(JUDGE_CHECK_CASES.map((c) => ({ caseId: c.id, passed: true })));
    assert.equal(r.agreed, 3);
  });
});

describe('scoreJudgeCheck', () => {
  it('counts full agreement without a warning [unit]', () => {
    assert.deepEqual(scoreJudgeCheck(correct), { agreed: 6, total: 6, warn: false, disagreed: [] });
  });

  it('does not warn at 5 of 6 but warns at 4 of 6 [unit]', () => {
    const wrong = (n: number) => correct.map((v, i) => (i < n ? { ...v, passed: !v.passed } : v));
    assert.equal(scoreJudgeCheck(wrong(1)).warn, false);
    assert.equal(scoreJudgeCheck(wrong(2)).warn, true);
  });

  it('names the cases the Judge got wrong [unit]', () => {
    const verdicts = correct.map((v, i) => (i === 0 ? { ...v, passed: !v.passed } : v));
    assert.deepEqual(scoreJudgeCheck(verdicts).disagreed, [JUDGE_CHECK_CASES[0]!.id]);
  });

  it('counts a missing or null verdict as disagreement [unit]', () => {
    const verdicts = correct.slice(1).concat([{ caseId: correct[0]!.caseId, passed: null }]);
    const r = scoreJudgeCheck(verdicts);
    assert.equal(r.agreed, 5);
    assert.deepEqual(r.disagreed, [correct[0]!.caseId]);
    assert.equal(scoreJudgeCheck([]).agreed, 0);
  });
});
