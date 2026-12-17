import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import {
  candidateKey,
  judgeKey,
  setupKey,
  type CandidateIdentity,
} from '../../../src/user/setup-key.js';

const candidate: CandidateIdentity = {
  provider: 'ollama',
  model: 'm',
  temperature: 0,
  topP: null,
  topK: null,
  repeatPenalty: null,
  numCtx: 4096,
};
const base = {
  candidate,
  judge: { provider: 'anthropic', model: 'j' },
  evaluationContentHash: 'e',
};

describe('setupKey', () => {
  it('is stable for equal input [unit]', () => {
    assert.equal(setupKey(base), setupKey({ ...base }));
  });

  it('treats an omitted sampling value the same as null [unit]', () => {
    const omitted = { ...candidate, topP: undefined } as unknown as CandidateIdentity;
    assert.equal(setupKey({ ...base, candidate: omitted }), setupKey(base));
  });

  it('differs when a sampling value differs [unit]', () => {
    assert.notEqual(
      setupKey({ ...base, candidate: { ...candidate, temperature: 1 } }),
      setupKey(base),
    );
  });

  it('differs when the Judge differs or is absent [unit]', () => {
    assert.notEqual(
      setupKey({ ...base, judge: { provider: 'anthropic', model: 'k' } }),
      setupKey(base),
    );
    assert.notEqual(setupKey({ ...base, judge: null }), setupKey(base));
  });

  it('differs when the Evaluation or Skill hash differs [unit]', () => {
    assert.notEqual(setupKey({ ...base, evaluationContentHash: 'f' }), setupKey(base));
    assert.notEqual(setupKey({ ...base, skillContentHash: 's' }), setupKey(base));
  });

  it('treats a missing Skill hash as null [unit]', () => {
    assert.equal(setupKey({ ...base, skillContentHash: null }), setupKey(base));
  });
});

describe('candidateKey', () => {
  it('ignores the Judge and content hashes so a Leaderboard row spans setups [unit]', () => {
    assert.equal(candidateKey(candidate), candidateKey({ ...candidate }));
  });

  it('differs when the model differs [unit]', () => {
    assert.notEqual(candidateKey({ ...candidate, model: 'other' }), candidateKey(candidate));
  });
});

describe('judgeKey', () => {
  it('identifies a Judge by provider and model [unit]', () => {
    assert.equal(judgeKey({ provider: 'a', model: 'b' }), judgeKey({ provider: 'a', model: 'b' }));
    assert.notEqual(
      judgeKey({ provider: 'a', model: 'b' }),
      judgeKey({ provider: 'a', model: 'c' }),
    );
  });
});
