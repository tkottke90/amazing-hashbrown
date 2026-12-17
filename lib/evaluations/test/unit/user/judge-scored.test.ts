import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { isJudgeScored } from '../../../src/user/judge-scored.js';
import type { Scenario } from '../../../src/schemas.js';

const s = (o: Record<string, unknown>): Scenario =>
  ({ id: 'x', name: 'n', purpose: 'p', ...o }) as Scenario;

describe('isJudgeScored', () => {
  it('is true for an llm-judge Scenario [unit]', () => {
    assert.equal(isJudgeScored(s({ type: 'llm-judge', input: 'i', rubric: 'r' })), true);
  });

  it('is true for a tool Scenario that scores its reply text [unit]', () => {
    assert.equal(
      isJudgeScored(s({ type: 'tool-call', input: 'i', tool: 't', responseRubric: 'r' })),
      true,
    );
  });

  it('is false for a tool Scenario with no response rubric [unit]', () => {
    assert.equal(isJudgeScored(s({ type: 'tool-call', input: 'i', tool: 't' })), false);
  });

  it('is false for deterministic Scenarios [unit]', () => {
    assert.equal(
      isJudgeScored(s({ type: 'deterministic', input: 'i', match: 'contains', expected: 'x' })),
      false,
    );
  });
});
