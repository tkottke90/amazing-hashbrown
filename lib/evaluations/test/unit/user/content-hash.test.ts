import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import {
  canonicalJson,
  evaluationContentHash,
  skillContentHash,
} from '../../../src/user/content-hash.js';

describe('content hashes', () => {
  it('serialises equal objects identically regardless of key order [unit]', () => {
    assert.equal(
      canonicalJson({ b: 1, a: { d: 2, c: 3 } }),
      canonicalJson({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });

  it('drops undefined members so an omitted field equals an undefined one [unit]', () => {
    assert.equal(canonicalJson({ a: 1, b: undefined }), canonicalJson({ a: 1 }));
  });

  it('keeps array order significant [unit]', () => {
    assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
  });

  it('gives the same Evaluation hash when Scenarios are reordered [unit]', () => {
    assert.equal(
      evaluationContentHash([{ id: 'a' }, { id: 'b' }]),
      evaluationContentHash([{ id: 'b' }, { id: 'a' }]),
    );
  });

  it('changes the Evaluation hash when a Scenario is edited [unit]', () => {
    assert.notEqual(
      evaluationContentHash([{ id: 'a', p: 'x' }]),
      evaluationContentHash([{ id: 'a', p: 'y' }]),
    );
  });

  it('ignores gated tool order and duplicates in the Skill hash [unit]', () => {
    const a = skillContentHash({ expandedSkillText: 't', gatedToolNames: ['x', 'y', 'x'] });
    const b = skillContentHash({ expandedSkillText: 't', gatedToolNames: ['y', 'x'] });
    assert.equal(a, b);
  });

  it('changes the Skill hash when the expanded text changes [unit]', () => {
    const a = skillContentHash({ expandedSkillText: 't1', gatedToolNames: [] });
    const b = skillContentHash({ expandedSkillText: 't2', gatedToolNames: [] });
    assert.notEqual(a, b);
  });
});
